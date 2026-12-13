import { useEffect, useRef, useState } from 'react';
import { newSession, turn, deptWhere, whereSay, priority, summary, extract, SAY, DEPTS, llmPrompt, mergeLLM, fmtSlot, outbreak, nameSpell, staffLine, askKey, chatMessages, checkLine, needKey, vary, DEPT_HI, setHospital, deptNames } from './engine.js';
import { useQueue, addPatient as addRec, renameOwn, update, rename, callNext, resetQueue, endDay, login, logout, getPin, getSetup, setup, recover, newSetup, saveSettings, saveDepts, addStaff, removeStaff, getLog } from './store.js';
import { toSpeech, pickVoice, sentences, toHindiScript, nameToDeva, isEcho } from './voice.js';
import { toRoman } from './translit.js';
import { sttEnabled, recordAnswer, transcribe } from './stt.js';

/* global __OLLAMA__, __OLLAMA_MODEL__, __TTS__ */
let llmUp = __OLLAMA__; // set at build time when OLLAMA_URL exists; turned off after the first failure

const DEMOS = [
  ['Hinglish fever', ['Mujhe do din se fever hai aur sar mein dard hai', 'Ramesh', '54', 'haan']],
  ['Hindi knee fall', ['Main gir gaya tha, ghutne mein bahut dard hai', 'Mera naam Suresh hai', '62 saal', 'kal se', 'haan ji']],
  ['Child cough', ['Mere 5 saal ke bete ko teen din se khaansi hai', 'Aarav', 'haan']],
  ['Chest pain', ['Seene mein dard aur paseena aa raha hai']],
  ['Mumbled', ['hmm haan']],
  ['Tamil English ear', ['Ear paining for one week, sir', 'Lakshmi', '45', 'yes']],
  ['Hospital question', ['OPD kitne baje tak khula hai?', 'Mujhe teen din se khaansi hai', 'Mera naam Farida hai, umar 40', 'haan']],
  ['No MRI here', ['Kya yahan MRI hota hai?']],
  ['Not in memory', ['Kya yahan dialysis free mein hota hai?']],
  ['Hinglish', ['Mujhe fever hai since Monday aur headache bhi hai', 'Neha', '31', 'yes']],
];

function speakOne(synth, text, lang) {
  return new Promise((res) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = lang === "en" ? "en-IN" : "hi-IN";
    const v = pickVoice(synth.getVoices(), lang);
    if (v) u.voice = v;
    u.rate = 0.92; // a little slower for elderly listeners
    const t = setTimeout(res, 1500 + text.length * 90); // some browsers never fire onend
    u.onend = u.onerror = () => { clearTimeout(t); res(); };
    synth.speak(u);
  });
}
// Kokoro voice (Docker service). Each sentence is fetched while the previous one plays.
const sttReady = sttEnabled().then((v) => { if (sttUp === null) sttUp = v; });
// Local Whisper keeps Hindi audio on this computer, so the greeting must not mention Google
const greeting = async (l) => { await sttReady; return SAY[l].greet; };
let sttUp = null; // server speech-to-text (local Whisper): checked once (null = not checked yet), off after any failure
let ttsUp = __TTS__; // turned off for this page load after a failure; browser voice takes over
let playing = null, speakId = 0;
const fetchTTS = (text, lang) => fetch('/tts', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text, lang }), signal: AbortSignal.timeout(4000) })
  .then((r) => { if (!r.ok) throw new Error(r.status); return r.blob(); });
const playBlob = (blob) => new Promise((res) => {
  const a = new Audio(URL.createObjectURL(blob)); playing = a;
  // route Seva's voice through the barge-in analyser so we know how loud she is (only once audio is allowed to run)
  if (bargeAc?.state === 'running') try { bargeAc.createMediaElementSource(a).connect(outAn); } catch { /* plays normally */ }
  let cap = setTimeout(() => done(), 15000); // never let a stuck clip freeze the conversation
  a.onloadedmetadata = () => { clearTimeout(cap); cap = setTimeout(() => done(), (a.duration || 12) * 1000 + 1500); };
  const done = () => { clearTimeout(cap); URL.revokeObjectURL(a.src); res(); };
  a.onended = a.onerror = a.onpause = done;
  a.play().catch(done);
});
const isSpeaking = () => !!(playing && !playing.paused) || !!window.speechSynthesis?.speaking;
function stopSpeaking() {
  speakId++; window.speechSynthesis?.cancel();
  if (playing) { playing.pause(); playing = null; }
}
async function speak(text, lang) {
  if (!text) return;
  stopSpeaking(); const id = speakId;
  const parts = sentences(toSpeech(text, lang));
  if (ttsUp) {
    try {
      let next = fetchTTS(parts[0], lang);
      for (let i = 0; i < parts.length; i++) {
        const blob = await next;
        if (i + 1 < parts.length) next = fetchTTS(parts[i + 1], lang);
        if (id !== speakId) return; // a newer speak() or the mic took over
        await playBlob(blob);
        if (id !== speakId) return;
      }
      return;
    } catch {
      ttsUp = false; // shortcut: falls back to browser voice for the rest of this page load; reload to retry
    }
  }
  const synth = window.speechSynthesis;
  if (!synth) return;
  for (const s of parts) {
    if (id !== speakId) return;
    await speakOne(synth, s, lang);
    await new Promise((r) => setTimeout(r, 180)); // breath between sentences
  }
}

async function parse(text, asking, stage) {
  const local = extract(text, asking);
  if (!llmUp || !text.trim()) return local;
  // The model only fills gaps. Name, age, duration and yes/no answers the rules already got don't need it (saves seconds);
  // complaint turns always go to it, because that's where it can add an emergency the rules missed.
  if (stage === 'confirm' || stage === 'correct' || (asking === 'name' && local.name) || (asking === 'age' && local.age != null) || (asking === 'duration' && local.duration)) return local;
  try {
    const r = await fetch('/ollama/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(10000),
      body: JSON.stringify({ model: __OLLAMA_MODEL__, stream: true, format: 'json', think: false, keep_alive: '30m', options: { temperature: 0 }, messages: [{ role: 'user', content: llmPrompt(text, asking) }] }),
    });
    if (!r.ok || !r.body) throw new Error(r.status);
    // Streamed reply (one JSON line per chunk); stop reading as soon as the model's JSON object is complete
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = '', out = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const l of lines) if (l.trim()) out += JSON.parse(l).message?.content || '';
      try { const obj = JSON.parse(out); reader.cancel(); return mergeLLM(local, obj, text); } catch { /* not complete yet */ }
    }
    return mergeLLM(local, JSON.parse(out), text);
  } catch {
    llmUp = false; // shortcut: stays on rules for this page load if Ollama is down or slow; reload to retry
    return local;
  }
}

// Seva's plain questions in her own words: the rules chose the question, the local model words it around what the
// patient just said, and checkLine() rejects anything off-task, unsafe or invented. Any problem: the fixed line.
let lastLine = '', turnNo = 0;
async function voiced(lang, say, said, need = null, name = null) {
  const line = await voicedRaw(lang, say, said, need, name), key = askKey(lang, say) || need;
  const out = line === lastLine && key ? vary(lang, key, lastLine, ++turnNo) || line : line; // never the same line twice in a row
  lastLine = out; return out;
}
async function voicedRaw(lang, say, said, need, name) {
  const plain = askKey(lang, say), key = plain || need, reply = !plain; // not a plain question: patient went off the flow, reply then steer back
  if (!llmUp || !key || !said?.trim()) return say;
  try {
    const until = Date.now() + 2500;
    for (const temperature of [0.3, 0.7]) { // a second try when the first line fails the check, inside the same time budget
      const r = await fetch('/ollama/api/chat', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(Math.max(300, until - Date.now())),
        body: JSON.stringify({ model: __OLLAMA_MODEL__, stream: false, think: false, keep_alive: '30m', options: { temperature, num_predict: 50 }, messages: chatMessages(lang, key, said, reply, name) }),
      });
      const ok = r.ok && checkLine((await r.json()).message?.content, lang, key, said + (name ? ` ${name}` : ''), reply);
      if (ok && (!name || ok.toLowerCase().includes(name.toLowerCase().split(' ')[0]))) return ok;
    }
    return say;
  } catch { return say; }
}

// One echo-cancelled mic stream for barge-in, opened once and kept. Returns a function giving the current loudness (RMS).
let levelP = null;
let bargeAc = null, outAn = null; // barge-in: one AudioContext for the mic level and Seva's own output level
const rms = (an, buf) => { an.getFloatTimeDomainData(buf); let sum = 0; for (const x of buf) sum += x * x; return Math.sqrt(sum / buf.length); };
function micLevel() {
  // noise suppression off: it squashes the patient's voice while Seva is talking, which is exactly when we need it
  return (levelP ??= navigator.mediaDevices?.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } })
    .then((stream) => {
      const ac = bargeAc = new AudioContext(), an = ac.createAnalyser(); an.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(an);
      outAn = ac.createAnalyser(); outAn.fftSize = 1024; outAn.connect(ac.destination);
      const buf = new Float32Array(an.fftSize), obuf = new Float32Array(1024);
      return () => { if (ac.state === 'suspended') ac.resume(); return [rms(an, buf), rms(outAn, obuf)]; };
    }).catch(() => null) ?? Promise.resolve(null));
}

// Browsers may block sound until the first tap. A silent clip tells us whether Seva can greet on her own.
const SILENT = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQAAAAA=';
async function canAutoplay() { try { await new Audio(SILENT).play(); return true; } catch { return false; } }
const HAS_SR = typeof window !== 'undefined' && !!(window.SpeechRecognition || window.webkitSpeechRecognition);

function Patient({ full, home }) { // eslint-disable-line react/prop-types
  const [s, setS] = useState(newSession);
  const [live, setLive] = useState('');
  const [log, setLog] = useState([]);
  const logRef = useRef(0); logRef.current = log.length;
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ticket, setTicket] = useState(null);
  const [typed, setTyped] = useState('');
  const [showLog, setShowLog] = useState(false); // voice stage by default; the full chat is one tap away
  const [paused, setPaused] = useState(false);
  const [kbd, setKbd] = useState(false); // typing fallback for patients who can't speak; voice stays the default
  const [nameEdit, setNameEdit] = useState(null); // typed name correction at the read-back
  const [uiLang, setUiLang] = useState('hi'); // tab: hi | en | hinglish
  const rec = useRef(null);
  const chatEnd = useRef(null);
  const listeningRef = useRef(false); // mic() also runs from timers, where the listening state is stale
  const sRef = useRef(s); sRef.current = s;

  const T = UI[log.length ? s.lang : uiLang]; // conversation language once started (demo cases pick their own)
  const micSay = (key) => setLog((l) => [...l, { t: Date.now(), who: 'bina', text: UI[sRef.current.lang].mic[key], lang: sRef.current.lang, raw: true }]);
  const [speaking, setSpeaking] = useState(false);
  const binaSays = async (text, lang) => {
    setLog((l) => [...l, { t: Date.now(), who: 'bina', text, lang }]); setSpeaking(true);
    const w = watchBarge(); await speak(text, lang); w.cancel();
    setSpeaking(false); lastSaid.current = { text, lang, at: Date.now() };
  };
  // Barge-in: while Seva speaks we watch how loud the mic is. Chrome's echo cancellation removes her own voice
  // (it plays from this page), so a quarter second of sound above the room's level means the patient is talking:
  // she stops at once and the normal listener takes over.
  function watchBarge() {
    let t, loud = 0, k = 0, learn = 0; // declared first: cancel() can run even when we return early below
    const w = { barged: false, cancel() { clearInterval(t); } };
    if (!voiceMode.current || listeningRef.current) return w;
    const outs = [], echo = [];
    micLevel().then((level) => {
      if (!level) return;
      t = setInterval(() => {
        const [v, o] = level();
        if (!isSpeaking()) return; // her audio is still loading: nothing to compare against yet
        outs.push(o); if (outs.length > 6) outs.shift();
        const out = Math.max(...outs); // her loudness over the last 0.3 s covers the speaker-to-mic delay
        let bar;
        if (out > 0.001) { // we can hear her output: learn how much of it reaches the mic, then expect that much
          if (learn < 8) { learn++; k = Math.max(k, v / out); return; } // first 0.4 s of her voice
          bar = Math.max(0.015, k * out * 1.6 + 0.008);
        } else { // browser voice (not routable) or a pause: compare with the echo level heard so far
          if (echo.length < 8) { echo.push(v); return; }
          bar = Math.max(0.015, [...echo].sort((a, b) => a - b)[6] * 1.8);
        }
        loud = v > bar ? loud + 1 : 0;
        if (window.__bargeDebug) console.debug('barge mic', v.toFixed(3), 'out', out.toFixed(3), 'bar', bar.toFixed(3), loud);
        if (loud >= 4) { clearInterval(t); w.barged = true; stopSpeaking(); mic(); } // 0.2 s of the patient talking
      }, 50);
    });
    return w;
  }
  const lastSaid = useRef(null);
  // If understanding an answer takes more than 0.7 s, Seva says a short "Ji, achha" so the pause sounds natural
  const fillerN = useRef(0);
  async function thinking(work, lang) {
    let filler = null;
    const t = setTimeout(() => { const f = FILLERS[lang] || FILLERS.hi; filler = speak(f[fillerN.current++ % f.length], lang); }, 700);
    const out = await work; clearTimeout(t);
    if (filler) await filler; // let her finish the two words, never cut them off
    return out;
  }

  // One answer at a time: an answer that arrives while the last one is still being understood waits its turn,
  // so both don't start from the same state (a quick second answer used to wipe out the first).
  const queue = useRef(Promise.resolve());
  const said = useRef([]); // the patient's own words this session, shown to staff with the summary
  const handle = (text) => {
    if (text?.trim()) said.current.push(text.trim());
    setLog((l) => [...l, { t: Date.now(), who: 'you', text: text || '…' }]); // the patient sees their answer at once
    return (queue.current = queue.current.catch(() => {}).then(() => handleNow(text)));
  };

  async function handleNow(text) {
    const cur = sRef.current;
    const asking = cur.stage.startsWith('ask_') ? cur.stage.slice(4) : null;
    const n = turn(cur, text, await thinking(parse(text, asking, cur.stage), cur.lang));
    setS(n); sRef.current = n;
    if (n.event === 'type_name') { voiceMode.current = false; rec.current?.abort?.(); setKbd(true); } // name misheard 3 times: the patient types it
    else if (cur.event === 'type_name' && kbd) { setKbd(false); voiceMode.current = true; } // name typed: back to voice
    const sm = summary(n.f);
    const addPatient = (p) => addRec(p).catch((e) => { console.error('queue server', e); return null; }); // a lost save must not stop Seva
    if (home && ['emergency', 'risk'].includes(n.event)) { await binaSays(HOME[n.lang].sos, n.lang); return; } // at home there is no ward to send them to: 108 first
    if (home && n.stage === 'help') { await binaSays(HOME[n.lang].help, n.lang); return; } // no staff on the other end of a phone
    if (n.event === 'emergency') addPatient({ name: n.f.name || 'Unknown', age: n.f.age, symptoms: text, dept: 'Emergency', urgency: 'red', status: 'emergency', summary: `EMERGENCY flagged by Bina Line. Patient said: "${text}"` });
    if (n.event === 'unsure') addPatient({ name: n.f.name || 'Unknown', age: n.f.age, symptoms: summary(n.f).symptomsEn || 'unclear', dept: 'Needs help', urgency: 'green', status: 'help', summary: `Patient unsure of the complaint or changed it twice. Said so far: ${summary(n.f).symptomsEn || 'nothing clear'}. Last said: "${text}". Bina Line did not guess. Seen in arrival order.` });
    if (n.event === 'risk') addPatient({ name: n.f.name || 'Unknown', age: n.f.age, symptoms: text, dept: 'Needs help', urgency: 'amber', status: 'help', summary: `POSSIBLE EMERGENCY: high-risk words the rules could not place. Patient said: "${text}". Please see this patient now.` });
    if (n.event === 'asked_human') addPatient({ name: n.f.name || 'Unknown', age: n.f.age, symptoms: summary(n.f).symptomsEn || 'not said', dept: 'Needs help', urgency: 'green', status: 'help', summary: `Patient asked to speak to a person: "${text}". Transferred at once. Seen in arrival order.` });
    if (n.event === 'needs_help' || n.event === 'handoff') addPatient({ name: n.f.name || 'Unknown', age: n.f.age, symptoms: sm.symptomsEn || 'unclear', dept: 'Needs help', urgency: n.event === 'handoff' ? 'amber' : 'green', status: 'help', summary: n.event === 'handoff' ? `Patient asked something not in the hospital knowledge base: "${text}". Bina Line did not guess and handed over to staff.` : `Did not describe a complaint after 3 tries, including a list of choices. Last said: "${text}". No priority: seen in arrival order.` });
    if (n.event === 'register') {
      const urgency = priority(n.f, said.current.join(' '));
      const r = await addPatient({ ...(home && { status: 'booked' }), name: n.f.name, age: n.f.age, gender: n.f.gender, doctor: n.f.doctor?.open ? n.f.doctor.name : null, symptoms: staffLine(n.f, said.current.join(' ')), dept: sm.dept, urgency, summary: `${n.f.name}, ${n.f.age}${sm.genderEn ? `, ${sm.genderEn}` : ''}: ${staffLine(n.f, said.current.join(' '))}${n.f.doctor ? ` Asked for Dr ${n.f.doctor.name}${n.f.doctor.open ? '.' : ' (not in today).'}` : n.f.doctorAsked ? ` Asked for Dr ${n.f.doctorAsked} (not on the hospital's list).` : ''}${n.f.gender === '?' ? ' GENDER NOT HEARD: please ask.' : ''} Patient said: "${said.current.join(' · ').slice(0, 500)}". Language: ${n.lang === 'en' ? 'English' : 'Hindi'}. Routed to ${sm.dept}. No emergency signs reported.${n.f.nameUnsure ? ' NAME NOT CONFIRMED: patient said it was misheard twice; please check.' : ''}` });
      if (!r) { await binaSays(n.lang === 'en' ? 'Sorry, I could not save your registration. Please go to the counter; staff will register you.' : 'Maaf kijiye, aapka registration save nahin ho paaya. Kripya counter par jaaiye, staff aapka registration kar denge.', n.lang); return; }
      const t = { id: r.id, name: n.f.name, ahead: r.ahead, token: r.token, dept: r.dept, doctor: r.doctor, where: deptWhere(r.dept), timeHi: fmtSlot(r.eta, Date.now(), 'hi'), timeEn: fmtSlot(r.eta, Date.now(), 'en'), lang: n.lang };
      setTicket(t);
      voiceMode.current = false; // booking done: say goodbye and stop listening
      await binaSays(SAY[n.lang].token(t) + (home ? ' ' + HOME[n.lang].arrive : '') + ' ' + SAY[n.lang].bye, n.lang);
    } else if (n.nameJust) await binaSays(n.say, n.lang); // name read-back stays fixed: a reworded line used to drop "say no if it's wrong"
    else if (n.say) await binaSays(await thinking(voiced(n.lang, n.say, text, ['chat', 'offtopic'].includes(n.event) || n.fails > cur.fails ? needKey(n) : null), n.lang), n.lang);
  }

  async function mic() {
    if (listeningRef.current) { rec.current?.stop(); return; }
    if (sttUp === null) sttUp = await sttEnabled();
    if (sttUp) return micServer();
    micChrome();
  }

  // Server path: record one answer, send it to our voice server, where Whisper transcribes it
  async function micServer() {
    stopSpeaking();
    const cur = sRef.current.lang; // a ref, not uiLang: this runs from callbacks made before a language switch
    const lang = cur === 'en' ? 'en' : sRef.current.stage === 'ask_name' ? 'name' : cur;
    const r = recordAnswer(); rec.current = r;
    setListening(true); listeningRef.current = true; setLive('');
    let text = '', err = null;
    try {
      const audio = await r.promise;
      setListening(false); listeningRef.current = false;
      if (audio) { setLive('…'); text = await transcribe(audio, lang); }
    } catch (e) {
      setListening(false); listeningRef.current = false;
      if (e?.name === 'NotAllowedError') err = 'not-allowed';
      else if (e?.name === 'NotFoundError') err = 'audio-capture';
      else { sttUp = false; setLive(''); return micChrome(); } // voice server unreachable or failed: Chrome's recogniser takes over
    }
    finishListening(text, err);
  }

  function micChrome() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { micSay('browser'); return; }
    stopSpeaking(); // never listen while Bina Line is talking
    const r = new SR(); rec.current = r;
    // Chrome's English recogniser mangles Indian names ("Shrey G. Vastava"); Hindi gets them right
    r.lang = sRef.current.lang === 'en' ? 'en-IN' : 'hi-IN'; // Chrome's hi-IN also catches English words in Hinglish
    r.interimResults = true; r.continuous = false;
    let final = ''; // last heard text, even if Chrome never marked it final
    r.onresult = (e) => { let t = ''; for (const res of e.results) t += res[0].transcript; setLive(sRef.current.lang === 'hi' ? t : toRoman(t)); final = t; };
    let err = null;
    r.onerror = (e) => { err = e.error; };
    r.onend = () => { setListening(false); listeningRef.current = false; finishListening(final, err); };
    setListening(true); listeningRef.current = true; setLive('');
    try { r.start(); } catch { setListening(false); listeningRef.current = false; }
  }

  async function finishListening(final, err) {
    if (final && sRef.current.lang !== 'hi') final = toRoman(final); // Hinglish and English show only Roman letters; recognisers may return Devanagari
    {
      setLive('');
      // mic problems are not the patient's fault: explain and don't count them as a failed try
      if (['not-allowed', 'service-not-allowed', 'audio-capture', 'network'].includes(err)) { voiceMode.current = false; micSay(err); return; }
      if (err === 'aborted') return;
      // silence is not a wrong answer: ask them to tap and speak, don't count a failed try
      // hands-free: quietly listen again twice before asking the patient to tap
      // Seva's own voice from the speakers: ignore it and keep listening
      const ls = lastSaid.current;
      if (final.trim() && ls && Date.now() - ls.at < 6000 && isEcho(final, ls.text, ls.lang)) { listenNext(); return; }
      if (!final.trim()) { // couldn't hear: say so out loud, try twice more, then wait for a tap
        const l = sRef.current.lang;
        if (voiceMode.current && silenceTries.current < 2) { silenceTries.current++; await binaSays(SAY[l].noise, l); listenNext(); return; }
        voiceMode.current = false; await binaSays(SAY[l].deaf, l); return;
      }
      silenceTries.current = 0;
      setBusy(true); await handle(final); setBusy(false);
      listenNext();
    }
  }
  // Hands-free: after Bina Line asks something, start listening on its own
  const voiceMode = useRef(false);
  const listenNext = () => { if (voiceMode.current && !listeningRef.current && !['done', 'emergency', 'help'].includes(sRef.current.stage)) setTimeout(() => { if (!listeningRef.current) mic(); }, 350); }; // speakers and Bluetooth keep playing a moment after the audio ends
  const tapMic = () => { voiceMode.current = true; silenceTries.current = 0; mic(); };
  const silenceTries = useRef(0);

  async function start(l = uiLang) { setPaused(false); getSetup().then((h) => setHospital(h.depts)).catch(() => {}); voiceMode.current = true; silenceTries.current = 0; rec.current?.abort?.(); stopSpeaking(); const f = newSession(l); setS(f); sRef.current = f; setTicket(null); setLog([]); said.current = []; await binaSays(await greeting(l), l); listenNext(); }
  // Stop: no listening, no voice, back to the welcome screen. The next patient taps to start.
  function idle() { setPaused(false); voiceMode.current = false; rec.current?.abort?.(); stopSpeaking(); const f = newSession(uiLang); setS(f); sRef.current = f; setTicket(null); setLog([]); said.current = []; setLive(''); }
  const pickLang = (l) => { setUiLang(l); start(l); }; // a tap on a tab also unlocks sound, so Seva greets in that language

  async function playDemo(lines) {
    voiceMode.current = false; rec.current?.abort?.();
    setBusy(true);
    const f = newSession(uiLang); setS(f); sRef.current = f; setTicket(null); setLog([]); said.current = [];
    await binaSays(await greeting(uiLang), uiLang); // follows the tab, so each language can be tested
    for (const line of lines) {
      for (let i = 1; i <= line.length; i += 3) { setLive(line.slice(0, i)); await new Promise((r) => setTimeout(r, 25)); }
      setLive(''); await handle(line);
      if (['emergency', 'help'].includes(sRef.current.stage)) break;
    }
    setBusy(false);
  }
  useEffect(() => { window.__binaDemo = playDemo; window.__binaScripts = DEMOS; }); // presenter: __binaDemo(__binaScripts[0][1])
  // Voice first: on opening the app Seva greets and starts listening by herself (if the browser allows sound)
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return; started.current = true;
    canAutoplay().then((ok) => { if (ok && !sRef.current.history.length && !logRef.current) start(); });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Kiosk: 30 s after a token, a handover or an emergency screen, clear it (privacy) and wait quietly for the next patient's tap
  const finished = !!ticket || ['help', 'emergency'].includes(s.stage);
  useEffect(() => {
    if (!finished) return undefined;
    const t = setTimeout(() => idle(), 30000);
    return () => clearTimeout(t);
  }, [finished]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const c = chatEnd.current?.parentElement; if (c) c.scrollTop = c.scrollHeight; /* scroll the chat only, never the page */ }, [log, live, ticket, showLog]); // also used by the presenter script (__binaDemo)

  if (s.stage === 'emergency') return (
    <div className="fixed inset-0 z-50 bg-red-600 text-white flex flex-col items-center justify-center p-6 text-center gap-6" role="alert">
      <Alert className="w-24 h-24" />
      <p className="text-4xl font-extrabold leading-tight">{T.emergency[0]}</p>
      <p className="text-3xl font-bold">{home ? HOME_UI[uiLang][0] : T.emergency[1]}</p>
      <p className="text-xl">{home ? HOME_UI[uiLang][1] : T.emergency[2]}</p>
      {home && <a href="tel:108" className="bg-white text-red-700 text-3xl font-black rounded-full px-10 py-5">📞 108</a>}
      <button className="mt-6 bg-white text-red-700 text-2xl font-bold rounded-2xl px-8 py-4" onClick={() => start()}>{T.emergency[3]}</button>
    </div>
  );

  const lang = s.lang;
  const status = listening ? T.listening : busy || speaking ? T.speaking : T.online;
  const send = (e) => { e.preventDefault(); if (!typed.trim()) return; voiceMode.current = false; rec.current?.abort?.(); const t = typed; setTyped(''); if (!log.length) return; handle(t); };
  const hm = (t) => new Date(t).toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' });
  const ended = ticket || s.stage === 'help';
  function saveName(e) {
    e.preventDefault();
    const name = nameSpell(nameEdit.trim().replace(/[^\p{L} .'-]/gu, '')).slice(0, 60); // letters only; it's shown to staff
    setNameEdit(null); if (!name || !ticket) return;
    renameOwn(ticket.id, name).catch((e) => console.error('rename', e)); setTicket({ ...ticket, name });
    setLog((l) => [...l, { t: Date.now(), who: 'you', text: name }]);
  }
  return (
    <div className={`w-full max-w-md md:max-w-4xl lg:max-w-6xl mx-auto flex flex-col ${full ? 'h-dvh' : 'h-[calc(100dvh-60px)]'} ${showLog ? 'bg-[#efeae2]' : 'bg-gradient-to-b from-white via-white to-[#dff3e8]'} md:shadow-xl md:shadow-black/5`}>
      <header className="flex items-center gap-3 px-4 md:px-8 py-3 bg-white/80 backdrop-blur border-b border-stone-100">
        <p className="flex-1 min-w-0 text-xl md:text-2xl font-extrabold tracking-wide text-stone-900 truncate">{uiLang === 'hi' ? 'सेवा' : 'SEVA'}<span className="sr-only" aria-live="polite"> · {status}</span></p>
        <label className="relative">
          <span className="sr-only">Language / भाषा</span>
          <select value={uiLang} onChange={(e) => pickLang(e.target.value)}
            className="appearance-none min-h-[56px] pl-5 pr-10 rounded-full bg-[#e7f6ee] text-[#075E54] text-lg md:text-xl font-bold cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075E54]">
            <option value="hi">हिंदी</option><option value="en">English</option><option value="hinglish">Hinglish</option>
          </select>
          <span className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-[#075E54]" aria-hidden>▾</span>
        </label>
        {log.length > 0 && !ended && !home && (
          <button onClick={() => { voiceMode.current = false; rec.current?.abort?.(); handle('staff'); }} disabled={busy}
            className="shrink-0 min-h-[56px] px-5 rounded-full bg-amber-100 hover:bg-amber-200 text-amber-900 text-lg md:text-xl font-bold cursor-pointer disabled:opacity-60 flex items-center gap-2">
            <Alert className="w-6 h-6" />{T.talkStaff}
          </button>
        )}
        {log.length > 0 && !ended && (
          // presenter pause: Seva stops talking and listening until Continue, the conversation is kept
          <button onClick={() => { if (paused) { setPaused(false); tapMic(); } else { setPaused(true); voiceMode.current = false; rec.current?.abort?.(); stopSpeaking(); } }}
            aria-pressed={paused} className={`shrink-0 min-h-[56px] px-5 rounded-full text-lg md:text-xl font-bold cursor-pointer border-2 ${paused ? 'bg-[#075E54] border-[#075E54] text-white' : 'bg-white border-[#075E54] text-[#075E54]'}`}>
            {paused ? ({ hi: '▶ जारी रखें', en: '▶ Continue', hinglish: '▶ Continue' }[lang] || '▶ Continue') : ({ hi: '⏸ रुकिए', en: '⏸ Pause', hinglish: '⏸ Ruko' }[lang] || '⏸ Pause')}
          </button>
        )}
        {log.length > 0 && !ended && (
          <button onClick={idle} className="shrink-0 min-h-[56px] px-5 rounded-full border-2 border-stone-300 bg-white hover:bg-stone-50 text-stone-800 text-lg md:text-xl font-bold cursor-pointer">{T.end}</button>
        )}
      </header>

      <div className="flex-1 min-h-0 overflow-y-auto px-3 md:px-10 py-4 md:py-6 flex flex-col gap-2 md:gap-3 [&>*]:shrink-0" aria-live="polite">
        {!log.length && (
          <div className="m-auto text-center flex flex-col items-center gap-4">
            <Orb state="idle" onClick={() => start()} />
            <p className="text-2xl md:text-3xl font-bold text-[#075E54]">{T.start}</p>
            <p className="text-lg md:text-xl text-stone-500 max-w-xl">{T.hint}</p>
          </div>
        )}
        {log.length > 0 && !showLog && (() => {
          const state = listening ? 'listening' : speaking ? 'speaking' : busy ? 'thinking' : 'idle';
          return (
            <div className="flex flex-col gap-4 py-2">
              <div className="sticky -top-4 z-10 -mx-3 md:-mx-10 px-3 flex flex-col items-center gap-2 [@media(max-height:820px)]:gap-1 pt-4 pb-3 [@media(max-height:820px)]:pt-2 [@media(max-height:820px)]:pb-2 bg-white/95 backdrop-blur border-b border-stone-100">
                <Orb state={state} small onClick={tapMic} />
                <p className={`text-xl md:text-2xl font-bold ${state === 'listening' ? 'text-red-700' : 'text-[#075E54]'}`} role="status">
                  {state === 'listening' ? T.pill : state === 'speaking' ? T.speaking : state === 'thinking' ? '…' : T.tapToTalk}
                </p>
              </div>
              {log.map((m, i) => (
                <p key={i} className={`msg-in max-w-[85%] md:max-w-[70%] text-[20px] md:text-[24px] leading-snug ${m.who === 'bina' ? 'self-start text-stone-900' : 'self-end rounded-2xl bg-white/80 border border-stone-200 px-4 py-2 text-stone-700'}`}>
                  {m.who === 'bina' && m.lang === 'hi' && !m.raw ? toHindiScript(m.text) : m.text}
                </p>
              ))}
              {live && <p className="self-end max-w-[85%] md:max-w-[70%] rounded-2xl bg-white/60 px-4 py-2 text-[20px] md:text-[24px] italic text-stone-500">{live}…</p>}
            </div>
          );
        })()}
        {showLog && <button onClick={() => setShowLog(false)} className="self-center min-h-[48px] px-5 rounded-full bg-white border text-lg font-bold text-[#075E54] cursor-pointer">← {T.back}</button>}
        {showLog && log.map((m, i) => (
          <div key={i} className={`msg-in max-w-[85%] md:max-w-[60%] rounded-2xl px-3.5 pt-2 pb-1 shadow-sm text-[22px] md:text-[28px] leading-snug ${m.who === 'bina' ? 'self-start bg-white rounded-tl-none' : 'self-end bg-[#d9fdd3] rounded-tr-none'}`}>
            <p className="text-stone-900">{m.who === 'bina' && m.lang === 'hi' && !m.raw ? toHindiScript(m.text) : m.text}</p>
            <div className="flex items-center justify-between gap-2 min-h-[24px]">
              {m.who === 'bina' ? (
                <button onClick={() => speak(m.text, m.lang || lang)} aria-label="Read aloud / dobara suniye"
                  className="-ml-2 w-9 h-9 rounded-full text-[#075E54] hover:bg-green-50 flex items-center justify-center cursor-pointer"><SpeakerIcon className="w-5 h-5" /></button>
              ) : <span />}
              <span className="text-xs text-stone-500">{hm(m.t)}{m.who === 'you' && <Ticks className="inline w-4 h-4 ml-1 text-sky-600" />}</span>
            </div>
          </div>
        ))}
        {s.choices && !busy && (
          <div className="flex flex-wrap gap-2" aria-label="Choices">
            {s.choices.map((c, i) => (
              <button key={c} onClick={() => { voiceMode.current = false; rec.current?.abort?.(); handle(c); }}
                className="min-h-[72px] px-6 rounded-full bg-white/90 border border-stone-200 shadow-sm text-stone-800 text-xl md:text-2xl font-semibold cursor-pointer hover:border-[#25D366] hover:bg-white flex items-center gap-2">{(() => { const P = PICS[i]; return <P className="w-8 h-8 shrink-0 text-[#128C7E]" />; })()}{s.lang === 'hi' ? toHindiScript(c) : c}</button>
            ))}
          </div>
        )}
        {showLog && speaking && !listening && (
          <div className="self-start rounded-lg rounded-tl-none bg-white shadow-sm px-4 py-3 flex items-end gap-1 h-12" role="status" aria-label={T.speaking}>
            {[0, 1, 2, 3, 4].map((k) => <span key={k} className="wave-bar w-1.5 rounded-full bg-[#25D366]" style={{ animationDelay: `${k * 0.12}s` }} />)}
          </div>
        )}
        {showLog && listening && !live && (
          <div className="self-end flex items-center gap-2 rounded-full bg-[#d9fdd3] px-3 py-2 text-[#075E54]" role="status" aria-label={T.pill}>
            <span className="relative flex w-7 h-7 items-center justify-center">
              <span className="listen-ring absolute inset-0 rounded-full bg-red-400/60" />
              <span className="relative w-7 h-7 rounded-full bg-red-600 text-white flex items-center justify-center"><MicIcon className="w-4 h-4" /></span>
            </span>
            <span className="flex gap-1">{[0, 1, 2].map((k) => <span key={k} className="listen-dot w-1.5 h-1.5 rounded-full bg-[#075E54]" style={{ animationDelay: `${k * 0.2}s` }} />)}</span>
          </div>
        )}
        {showLog && live && <div className="self-end max-w-[85%] md:max-w-[60%] rounded-lg rounded-tr-none px-3 py-2 bg-[#d9fdd3]/70 italic text-lg text-stone-700">{live}…</div>}
        {ticket && (
          <div className="card-in self-center w-full max-w-[32rem] rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] overflow-hidden">
            <div className="text-center p-6 text-stone-800">
              <p className="text-xl font-semibold text-stone-500">{T.yourToken}</p>
              <p className="display-num text-[7rem] md:text-[9rem] [@media(max-height:820px)]:text-[5.5rem] leading-none font-black text-[#075E54]" data-testid="token">{ticket.token}</p>
              <p className="text-2xl font-bold text-[#128C7E]" data-testid="dept">{lang === 'hi' ? toHindiScript(DEPT_HI[ticket.dept] || ticket.dept) : ticket.dept}</p>
              {ticket.where && <p className="text-lg font-semibold text-stone-700" data-testid="where">{(lang === 'hi' ? toHindiScript : (x) => x)(whereSay(ticket.where, lang).trim())}</p>}
              {ticket.doctor && <p className="text-xl font-semibold text-stone-700" data-testid="doctor">{lang === 'hi' ? `डॉक्टर: ${ticket.doctor.split(' ').map(nameToDeva).join(' ')}` : `Doctor: Dr ${ticket.doctor}`}</p>}
              {nameEdit == null ? (
                <p className="text-xl mt-2 flex items-center justify-center gap-2 flex-wrap" data-testid="ticket-name">
                  {lang === 'hi' ? ticket.name.split(' ').map(nameToDeva).join(' ') : ticket.name}
                  <button onClick={() => setNameEdit(ticket.name)} className="min-h-[44px] px-4 rounded-full bg-[#e7f6ee] hover:bg-[#d4efe0] text-[#075E54] text-base font-semibold cursor-pointer flex items-center gap-1.5">
                    <Pencil className="w-4 h-4" />{T.wrongName}
                  </button>
                </p>
              ) : (
                <form onSubmit={saveName} className="flex gap-2 mt-2">
                  <input autoFocus value={nameEdit} onChange={(e) => setNameEdit(e.target.value)} maxLength={60} aria-label="Patient name"
                    className="flex-1 min-w-0 text-lg rounded-full border border-stone-200 text-stone-900 px-4 py-2 outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]" />
                  <button className="shrink-0 min-h-[44px] px-4 rounded-full bg-[#25D366] text-white text-lg font-bold cursor-pointer">{T.save}</button>
                </form>
              )}
              <p className="text-xl mt-1">{T.ahead(ticket.ahead ?? 0)}</p>
              <p className="text-xl">{T.come(lang === 'en' ? ticket.timeEn : lang === 'hi' ? toHindiScript(ticket.timeHi) : ticket.timeHi)}</p>
              <p className="mt-3 text-base font-semibold text-amber-800 bg-amber-50 rounded-xl px-3 py-2" data-testid="not-check">{T.notCheck}</p>
            </div>
            <div className="grid grid-cols-2 gap-3 p-4 pt-0 text-[#075E54] font-bold text-lg">
              <button className="min-h-[60px] rounded-full border-2 border-[#25D366] flex items-center justify-center gap-2 cursor-pointer hover:bg-[#e7f6ee]" onClick={() => speak(SAY[lang].token(ticket), lang)}><SpeakerIcon className="w-6 h-6" />{T.again}</button>
              <button className="min-h-[60px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer" onClick={() => start()}>{T.newPatient}</button>
            </div>
          </div>
        )}
        {s.stage === 'help' && (
          <button className="self-center w-full max-w-[32rem] bg-amber-100 hover:bg-amber-200 border border-amber-300 text-amber-900 text-2xl font-extrabold rounded-3xl py-5 cursor-pointer" onClick={() => start()}>
            {home ? HOME_UI[uiLang][2] : T.talkStaff}
            <span className="block text-base font-semibold mt-1">{home ? HOME_UI[uiLang][3] : T.transferring}</span>
          </button>
        )}
        <div ref={chatEnd} />
      </div>

      {!ended && log.length > 0 && (HAS_SR && !kbd ? (
        <div className={showLog ? "glass-light relative flex flex-col items-center gap-1 py-3" : "flex items-center justify-center gap-16 pb-8 pt-2"}>
          <button type="button" onClick={() => { voiceMode.current = false; rec.current?.abort?.(); setKbd(true); }} aria-label={T.typeInstead}
            className={showLog ? "absolute left-4 top-1/2 -translate-y-1/2 w-16 h-16 rounded-full bg-white border border-stone-300 text-[#075E54] flex items-center justify-center cursor-pointer hover:bg-stone-50" : "w-20 h-20 rounded-full bg-white/60 border-2 border-[#25D366] text-[#075E54] flex items-center justify-center cursor-pointer hover:bg-white"}>
            <Keyboard className="w-6 h-6" />
          </button>
          {showLog && <><button type="button" onClick={tapMic} disabled={busy}
            aria-label={listening ? 'Stop listening' : 'Speak / boliye'}
            className={`w-28 h-28 rounded-full text-white flex items-center justify-center cursor-pointer transition-colors duration-200 disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#075E54] ${listening ? 'bg-red-600 motion-safe:animate-pulse' : 'bg-[#25D366] hover:bg-[#1ebe5b]'}`}>
            <MicIcon className="w-14 h-14" />
          </button>
          <p className={`text-xl md:text-2xl font-bold ${listening ? 'text-red-700' : 'text-[#075E54]'}`} aria-live="polite">{listening ? T.pill : busy || speaking ? T.speaking : T.tapToTalk}</p></>}
          {!showLog && (() => { const m = [...log].reverse().find((x) => x.who === 'bina'); return (
            <button type="button" onClick={() => m && speak(m.text, m.lang || lang)} aria-label="Read aloud / dobara suniye"
              className="w-20 h-20 rounded-full bg-white/60 border-2 border-[#25D366] text-[#075E54] flex items-center justify-center cursor-pointer hover:bg-white"><SpeakerIcon className="w-8 h-8" /></button>); })()}
        </div>
      ) : (
        <form onSubmit={send} className="glass-light flex items-end gap-2 px-2 py-2">
          {HAS_SR && <button type="button" onClick={() => { setKbd(false); tapMic(); }} aria-label="Speak / boliye"
            className="shrink-0 w-14 h-14 rounded-full bg-white border border-stone-300 text-[#075E54] flex items-center justify-center cursor-pointer"><MicIcon className="w-6 h-6" /></button>}
          <input autoFocus={kbd} value={typed} onChange={(e) => setTyped(e.target.value)} placeholder={T.placeholder} aria-label="Type instead of speaking"
            className="flex-1 min-w-0 text-lg rounded-full bg-white px-4 py-3 outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]" />
          <button type="submit" aria-label="Send" className="shrink-0 w-14 h-14 rounded-full bg-[#25D366] text-white flex items-center justify-center cursor-pointer"><SendIcon className="w-6 h-6" /></button>
        </form>
      ))}
    </div>
  );
}

// The voice orb: one big target that is also the mic. Its look says whose turn it is (pattern from Pipecat's voice-ui-kit)
function Orb({ state, onClick, small }) { // eslint-disable-line react/prop-types
  const colors = { listening: 'radial-gradient(circle at 30% 28%, #fecaca 0%, #ef4444 35%, #991b1b 100%)', speaking: 'radial-gradient(circle at 30% 28%, #d9fdd3 0%, #25D366 38%, #075E54 100%)',
    thinking: 'radial-gradient(circle at 30% 28%, #fef3c7 0%, #fbbf24 40%, #b45309 100%)', idle: 'radial-gradient(circle at 30% 28%, #dcfce7 0%, #34d399 40%, #128C7E 100%)' };
  return (
    <button type="button" onClick={onClick} disabled={state === 'thinking'} aria-label={state === 'listening' ? 'Stop listening' : 'Speak / boliye'}
      className={`orb orb-${state} relative ${small ? 'w-28 h-28 md:w-36 md:h-36 [@media(max-height:820px)]:w-20 [@media(max-height:820px)]:h-20' : 'w-44 h-44 md:w-56 md:h-56 [@media(max-height:820px)]:w-36 [@media(max-height:820px)]:h-36'} shrink-0 rounded-full cursor-pointer focus-visible:outline focus-visible:outline-4 focus-visible:outline-[#075E54] disabled:cursor-wait`}>
      <span className="orb-halo absolute -inset-6 rounded-full" aria-hidden />
      <span className="absolute inset-0 rounded-full shadow-[0_30px_60px_-15px_rgba(7,94,84,.5)]" style={{ background: colors[state] }} aria-hidden />
      <span className="relative flex h-full items-center justify-center text-white">
        {state === 'speaking' ? <span className={`flex items-center gap-2 ${small ? 'h-14 [@media(max-height:820px)]:h-9' : 'h-24'}`} aria-hidden>{[0, 1, 2, 3, 4].map((k) => <span key={k} className="orb-bar w-3 rounded-full bg-white" style={{ animationDelay: `${k * 0.11}s` }} />)}</span>
          : <MicIcon className={small ? 'w-12 h-12 md:w-16 md:h-16 [@media(max-height:820px)]:w-9 [@media(max-height:820px)]:h-9' : 'w-20 h-20 md:w-24 md:h-24'} />}
      </span>
    </button>
  );
}

// Said while Seva is still working out an answer (Roman Hindi like SAY; Kokoro caches them, so they play instantly)
const FILLERS = {
  hi: ['Ji, achha.', 'Achha, samajh rahi hoon.', 'Ji, dekh rahi hoon.'],
  hinglish: ['Ji, achha.', 'Okay, samajh rahi hoon.', 'Ji, dekh rahi hoon.'],
  en: ['Okay, one moment.', 'Right, let me see.', 'Got it.'],
};

// Booking from home (#home): the same Seva on the patient's own phone. Spoken lines are Roman Hindi like SAY; screen lines follow UI.
const HOME = {
  hi: { sos: 'Yeh emergency ho sakti hai. Kripya abhi 108 par call kijiye, ya sabse nazdeeki emergency mein jaiye. Iske liye token ka intezaar mat kijiye.',
    help: 'Main yeh phone par tay nahin kar sakti. Kripya aspatal ke registration counter par aaiye, staff aapki madad karenge.',
    arrive: 'Aspatal pahunchkar yeh token number counter par bataiye.' },
  en: { sos: 'This may be an emergency. Please call 108 now, or go to the nearest emergency ward. Do not wait for a token.',
    help: "I can't settle this over the phone. Please come to the hospital's registration counter and staff will help you.",
    arrive: 'When you reach the hospital, tell this token number at the counter.' },
  hinglish: { sos: 'Yeh emergency ho sakti hai. Please abhi 108 par call kijiye, ya nearest emergency ward jaiye. Token ka wait mat kijiye.',
    help: 'Main yeh phone par decide nahin kar sakti. Please hospital ke registration counter par aaiye, staff help karenge.',
    arrive: 'Hospital pahunchkar yeh token number counter par bataiye.' },
};
const HOME_UI = {
  hi: ['कृपया अभी 108 पर कॉल कीजिए।', 'या सबसे नज़दीकी इमरजेंसी में जाइए। टोकन का इंतज़ार मत कीजिए।', 'अस्पताल के काउंटर पर आइए', 'स्टाफ़ वहाँ आपकी मदद करेंगे।'],
  en: ['Please call 108 now.', 'Or go to the nearest emergency ward. Do not wait for a token.', "Come to the hospital's counter", 'Staff there will help you.'],
  hinglish: ['Please abhi 108 par call kijiye.', 'Ya nearest emergency ward jaiye. Token ka wait mat kijiye.', 'Hospital counter par aaiye', 'Staff wahan help karenge.'],
};

// Every label on the patient screen, one set per tab: Hindi in Hindi script, English in English, Hinglish in English letters
const UI = {
  hi: {
    listening: 'सुन रही हूँ…', speaking: 'बोल रही हूँ…', online: 'ऑनलाइन', title: 'सेवा · बिना लाइन ओपीडी',
    hint: 'एक बार दबाइए, फिर बस बोलिए।', start: 'शुरू करें', steps: ['तकलीफ़', 'नाम', 'उम्र', 'कब से', 'टोकन'],
    typeInstead: 'लिखकर बताइए', pill: 'सुन रही हूँ… बोलिए', tapToTalk: 'बोलने के लिए माइक दबाइए', yourToken: 'आपका टोकन', notCheck: 'यह डॉक्टर की जाँच नहीं है। तबीयत बिगड़े तो तुरंत कर्मचारी को बताइए।', wrongName: 'नाम ग़लत? बदलें', save: 'ठीक है',
    ahead: (n) => `आपके आगे ${n} लोग`, come: (t) => `लगभग ${t} आइए`, again: 'दोबारा सुनिए', newPatient: 'नया मरीज़',
    you: 'आप', history: 'पूरी बातचीत देखें', back: 'वापस', talkStaff: 'कर्मचारी से बात करें', end: 'बातचीत बंद करें', transferring: 'कर्मचारी को बुला दिया है, वे आ रहे हैं।', placeholder: 'या यहाँ लिखिए…',
    emergency: ['यह ख़तरे की बात हो सकती है।', 'अभी आपातकालीन विभाग जाइए।', 'कर्मचारियों को बता दिया है।', 'वापस'],
    mic: {
      browser: 'इस ब्राउज़र में माइक नहीं चलता। नीचे लिखिए।',
      'not-allowed': 'माइक बंद है। ऊपर ताले के निशान से माइक चालू कीजिए।',
      'service-not-allowed': 'माइक बंद है। ऊपर ताले के निशान से माइक चालू कीजिए।',
      'audio-capture': 'माइक नहीं मिला। माइक लगाइए या नीचे लिखिए।',
      network: 'इंटरनेट नहीं है। नीचे लिखिए।',
    },
  },
  en: {
    listening: 'listening…', speaking: 'speaking…', online: 'online', title: 'Seva · Bina Line OPD',
    hint: 'Tap once, then just talk.', start: 'Start', steps: ['Problem', 'Name', 'Age', 'Since', 'Token'],
    typeInstead: 'Type instead', pill: 'Listening…', tapToTalk: 'Tap the mic to talk', yourToken: 'Your token', notCheck: 'This is not a medical check. If you feel worse, tell the staff at once.', wrongName: 'Wrong name? Change', save: 'Save',
    ahead: (n) => `${n} people ahead of you`, come: (t) => `Come around ${t}`, again: 'Hear again', newPatient: 'New patient',
    you: 'You', history: 'See full conversation', back: 'Back', talkStaff: 'Talk to staff', end: 'End conversation', transferring: 'Staff are on their way.', placeholder: 'Or type here…',
    emergency: ['This may be an emergency.', 'Go to the emergency ward now.', 'Staff have been told.', 'Back'],
    mic: {
      browser: "The mic doesn't work in this browser. Type below, or use Chrome.",
      'not-allowed': 'The mic is off. Tap the lock icon above and choose Allow.',
      'service-not-allowed': 'The mic is off. Tap the lock icon above and choose Allow.',
      'audio-capture': 'No mic found. Plug one in, or type below.',
      network: 'No internet. Type below instead.',
    },
  },
  hinglish: {
    listening: 'sun rahi hoon…', speaking: 'bol rahi hoon…', online: 'online', title: 'Seva · Bina Line OPD',
    hint: 'Ek baar tap kijiye, phir bas boliye.', start: 'Start karein', steps: ['Problem', 'Naam', 'Age', 'Kab se', 'Token'],
    typeInstead: 'Type karke bataiye', pill: 'Sun rahi hoon…', tapToTalk: 'Bolne ke liye mic tap kijiye', yourToken: 'Aapka token', notCheck: 'Yeh doctor ki jaanch nahin hai. Tabiyat bigde to turant staff ko bataiye.', wrongName: 'Naam galat? Change karein', save: 'Save',
    ahead: (n) => `Aapke aage ${n} log`, come: (t) => `Around ${t} aaiye`, again: 'Dobara suniye', newPatient: 'Naya patient',
    you: 'Aap', history: 'Poori baatcheet dekhein', back: 'Wapas', talkStaff: 'Staff se baat karein', end: 'Baat band karein', transferring: 'Staff ko bula diya hai, woh aa rahe hain.', placeholder: 'Ya yahan type kijiye…',
    emergency: ['Yeh emergency ho sakti hai.', 'Abhi emergency ward jaiye.', 'Staff ko bata diya hai.', 'Back'],
    mic: {
      browser: 'Is browser mein mic nahi chalta. Neeche type kijiye.',
      'not-allowed': 'Mic off hai. Upar lock icon se Allow kijiye.',
      'service-not-allowed': 'Mic off hai. Upar lock icon se Allow kijiye.',
      'audio-capture': 'Mic nahi mila. Mic lagaiye ya neeche type kijiye.',
      network: 'Internet nahi hai. Neeche type kijiye.',
    },
  },
};
// Line icons (Lucide-style, 24px stroke). Pictures for non-readers on the choice chips, same order as CHOICES in engine.js
const icon = (...d) => function Icon(p) { return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden {...p}>{d.map((x) => <path key={x} d={x} />)}</svg>; };
const Thermo = icon('M14 4v10.54a4 4 0 1 1-4 0V4a2 2 0 0 1 4 0Z');
const Belly = icon('M12 3c-4 0-7 3.5-7 8.5S8 21 12 21s7-4.5 7-9.5S16 3 12 3Z', 'M12 12h.01');
const Head = icon('M12 2a7 7 0 0 0-7 7c0 2.4 1.2 4.5 3 5.7V20h8v-5.3c1.8-1.2 3-3.3 3-5.7a7 7 0 0 0-7-7Z', 'M10 7l2 2-2 2 2 2');
const Bone = icon('M17 10c.7-.7 1.69 0 2.5 0a2.5 2.5 0 1 0 0-5 .5.5 0 0 1-.5-.5 2.5 2.5 0 1 0-5 0c0 .81.7 1.8 0 2.5l-7 7c-.7.7-1.69 0-2.5 0a2.5 2.5 0 0 0 0 5c.28 0 .5.22.5.5a2.5 2.5 0 1 0 5 0c0-.81-.7-1.8 0-2.5Z');
const Ear = icon('M6 8.5a6.5 6.5 0 1 1 13 0c0 6-6 6-6 10a3.5 3.5 0 1 1-7 0', 'M15 8.5a2.5 2.5 0 0 0-5 0v1a2 2 0 1 1 0 4');
const Eye = icon('M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z');
const Bandage = icon('M18 6a4.24 4.24 0 0 0-6 0L6 12a4.24 4.24 0 0 0 6 6l6-6a4.24 4.24 0 0 0 0-6Z', 'M10 10h.01', 'M14 14h.01', 'M10 14h.01', 'M14 10h.01');
const Drop = icon('M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7Z');
const Pencil = icon('M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z');
const Alert = icon('M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z', 'M12 9v4', 'M12 17h.01');
const Ticks = icon('M18 6 7 17l-5-5', 'M22 10l-7.5 7.5L13 16');
const Close = icon('M18 6 6 18', 'M6 6l12 12');
const Keyboard = icon('M3 6h18v12H3z', 'M7 10h.01', 'M11 10h.01', 'M15 10h.01', 'M7 14h10');
const PICS = [Thermo, Belly, Head, Bone, Ear, Eye, Bandage, Drop];
const MicIcon = (p) => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}><path d="M12 15a3 3 0 0 0 3-3V6a3 3 0 1 0-6 0v6a3 3 0 0 0 3 3Zm5-3a5 5 0 0 1-10 0H5a7 7 0 0 0 6 6.92V21h2v-2.08A7 7 0 0 0 19 12h-2Z"/></svg>;
const SendIcon = (p) => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}><path d="M3 20.5 21 12 3 3.5v6.6l12 1.9-12 1.9z"/></svg>;
const SpeakerIcon = (p) => <svg viewBox="0 0 24 24" fill="currentColor" aria-hidden {...p}><path d="M4 9v6h4l5 4V5L8 9H4Zm12.5 3a4.5 4.5 0 0 0-2.5-4v8a4.5 4.5 0 0 0 2.5-4Z"/></svg>;

// Presenter helper, not in the UI: run __binaSurge() in the staff screen's console to show the outbreak warning
const surge = () => ['Ravi', 'Meena', 'Salim', 'Pooja', 'Kishan', 'Lata', 'Imran', 'Usha'].forEach((name, i) =>
  addRec({ name, age: 20 + i * 5, symptoms: 'fever, 2 days', dept: 'General Medicine', urgency: 'green', summary: `${name}. Complaint: fever for 2 days.` }));
if (typeof window !== 'undefined') window.__binaSurge = surge;

// Status always has a text label, never colour alone
const chip = (p) => p.status === 'booked' ? ['Booked from home', 'bg-sky-100 text-sky-900 border border-sky-300'] : p.status === 'emergency' ? ['Emergency', 'bg-red-600 text-white']
  : p.status === 'help' ? ['Needs help', 'bg-amber-400 text-stone-900']
  : p.status === 'called' ? ['Called', 'bg-blue-600 text-white'] : ['Waiting', 'bg-stone-200 text-stone-800'];
const mins = (at) => Math.max(0, Math.round((Date.now() - at) / 60000));

// Staff screen is behind a password: the admin's, or each staff member's own
function useHospital() {
  const [h, setH] = useState({ loading: true, needed: false, hospital: '' });
  const load = () => getSetup().then(setH).catch(() => setH({ needed: false, hospital: '' }));
  useEffect(() => { load(); }, []);
  return [h, load];
}

// First run on a new install: name the hospital and choose the admin password
const PW_HINT = 'At least 12 characters. A short sentence is easiest to remember, like "seva opd ward three". No symbols needed.';
function Setup({ onDone }) { // eslint-disable-line react/prop-types
  const [f, setF] = useState({ hospital: '', address: '', email: '', pin: '', pin2: '' });
  const [err, setErr] = useState('');
  const [done, setDone] = useState(null); // {recovery, ips}
  const [step, setStep] = useState('code');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (f.pin !== f.pin2) return setErr('The two passwords do not match');
    if (!f.hospital.trim()) return setErr('Please type the hospital or clinic name');
    try { setDone(await setup(f.pin, f.hospital, f.address, f.email)); } catch (x) { setErr(x.message); }
  };
  if (done && step === 'code') return <RecoveryCode code={done.recovery} onDone={() => setStep('links')} />;
  if (done) return <ScreenLinks ips={done.ips} hospital={f.hospital} onDone={onDone} />;
  const field = 'w-full rounded-full border border-stone-200 bg-white px-5 min-h-[52px] text-lg outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] mb-4';
  return (
    <form onSubmit={submit} className="max-w-md mx-auto mt-12 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-8">
      <h2 className="text-3xl font-extrabold text-stone-900">Set up Bina Line</h2>
      <p className="text-stone-500 mt-2 mb-6">First time on this computer. Tell us your hospital's name and address, and choose the admin password. You can add a separate password for each staff member afterwards, under Settings. Patients never see this screen.</p>
      <label className="block text-sm font-semibold mb-1" htmlFor="hosp">Hospital or clinic name</label>
      <input id="hosp" autoFocus value={f.hospital} onChange={set('hospital')} maxLength={80} placeholder="District Hospital, Sitapur" className={field} />
      <label className="block text-sm font-semibold mb-1" htmlFor="addr">Address</label>
      <textarea id="addr" value={f.address} onChange={set('address')} maxLength={200} rows={2} placeholder="Station Road, Sitapur, Uttar Pradesh 261001" className={field.replace('rounded-full', 'rounded-3xl') + ' py-3'} />
      <label className="block text-sm font-semibold mb-1" htmlFor="email">Institution email (optional)</label>
      <input id="email" type="email" autoComplete="email" value={f.email} onChange={set('email')} maxLength={120} placeholder="cmo.sitapur@example.in" className={field} />
      <label className="block text-sm font-semibold mb-1" htmlFor="pin1">Admin password</label>
      <input id="pin1" type="password" autoComplete="new-password" value={f.pin} onChange={set('pin')} className={field.replace('mb-4', 'mb-1')} />
      <p className="text-xs text-stone-500 mb-4">{PW_HINT}</p>
      <label className="block text-sm font-semibold mb-1" htmlFor="pin2">Type the password again</label>
      <input id="pin2" type="password" autoComplete="new-password" value={f.pin2} onChange={set('pin2')} className={field} />
      {err && <p role="alert" className="text-red-700 text-sm mb-2">{err}</p>}
      <button className="w-full min-h-[52px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">Finish setup</button>
      <p className="text-xs text-stone-500 mt-3">Next you get a recovery code, then the links to open on the kiosk, the staff desk and the hall TV. Patient records are deleted automatically at the end of each day.</p>
    </form>
  );
}

// Shown once, right after setup or a recovery: the only way back in if the PIN is forgotten
function RecoveryCode({ code, onDone }) { // eslint-disable-line react/prop-types
  return (
    <div className="max-w-md mx-auto mt-12 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-8">
      <h2 className="text-2xl font-extrabold text-stone-900">Write down your recovery code</h2>
      <p className="text-stone-500 mt-2 mb-5">If anyone forgets the admin password, this code sets a new one. It is shown only once and stored scrambled, so nobody can read it back later, including us. Keep it somewhere safe, away from the kiosk.</p>
      <p className="font-mono text-3xl font-bold tracking-widest text-center text-[#075E54] bg-[#075E54]/5 rounded-2xl py-5 select-all" aria-label="Recovery code">{code}</p>
      <button onClick={onDone} className="mt-6 w-full min-h-[52px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">I have written it down</button>
    </div>
  );
}

// Forgot the PIN: recovery code + a new PIN. Lost the code too: a fresh setup from the hospital computer
function ForgotPin({ onDone, onBack }) { // eslint-disable-line react/prop-types
  const [f, setF] = useState({ code: '', pin: '', pin2: '' });
  const [err, setErr] = useState('');
  const [code, setCode] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setErr('');
    if (f.pin !== f.pin2) return setErr('The two passwords do not match');
    try { setCode(await recover(f.code, f.pin)); } catch (x) { setErr(x.message); }
  };
  if (code) return <RecoveryCode code={code} onDone={onDone} />;
  const field = 'w-full rounded-full border border-stone-200 bg-white px-5 min-h-[52px] text-lg outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] mb-4';
  return (
    <form onSubmit={submit} className="max-w-md mx-auto mt-12 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-8">
      <h2 className="text-2xl font-extrabold text-stone-900">Forgot the admin password?</h2>
      <p className="text-stone-500 mt-2 mb-5">Enter the recovery code you wrote down at setup, then choose a new admin password. Staff who forget theirs: the admin removes and re-adds them in Settings.</p>
      <label className="block text-sm font-semibold mb-1" htmlFor="rc">Recovery code</label>
      <input id="rc" autoFocus autoComplete="off" value={f.code} onChange={set('code')} placeholder="ABCD-EFGH-JKLM" className={field + ' font-mono uppercase'} />
      <label className="block text-sm font-semibold mb-1" htmlFor="rp1">New admin password</label>
      <input id="rp1" type="password" autoComplete="new-password" value={f.pin} onChange={set('pin')} className={field.replace('mb-4', 'mb-1')} />
      <p className="text-xs text-stone-500 mb-4">{PW_HINT}</p>
      <label className="block text-sm font-semibold mb-1" htmlFor="rp2">Type the new password again</label>
      <input id="rp2" type="password" autoComplete="new-password" value={f.pin2} onChange={set('pin2')} className={field} />
      {err && <p role="alert" className="text-red-700 text-sm mb-2">{err}</p>}
      <button className="w-full min-h-[52px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">Set new password</button>
      <button type="button" onClick={onBack} className="mt-3 w-full min-h-[48px] rounded-full border border-stone-300 cursor-pointer">Back to login</button>
      {f.code.replace(/[^A-Za-z0-9]/g, '').length >= 12 && <StartOver code={f.code} />}
      <details className="mt-5 text-sm text-stone-600">
        <summary className="cursor-pointer font-semibold">Lost the recovery code too?</summary>
        <p className="mt-2">Start a new setup from the hospital computer that runs Bina Line. This forgets the passwords, the hospital name and today's patient records. In a terminal on that computer, run:</p>
        <code className="block mt-2 p-3 rounded-xl bg-stone-100 text-xs break-all">docker compose exec web node server/index.mjs --new-setup</code>
        <p className="mt-2">Then open the staff screen again to set it up.</p>
      </details>
    </form>
  );
}

// The three screens and where to open them: this computer's address on the hospital network, with copy buttons
function ScreenLinks({ ips = [], hospital, onDone, compact }) { // eslint-disable-line react/prop-types
  const port = location.port ? `:${location.port}` : '';
  const local = /^(localhost|127\.|\[::1\])/.test(location.hostname);
  // Links use the address this page was opened on (localhost on the hospital computer: never changes, and the mic only works there).
  const host = location.origin;
  const lan = local && ips[0] ? `http://${ips[0]}${port}` : null; // for phones and TVs on the same Wi-Fi
  const [copied, setCopied] = useState('');
  const copy = (u) => { navigator.clipboard?.writeText(u).then(() => { setCopied(u); setTimeout(() => setCopied(''), 1500); }); };
  const base = host || `http://<this computer's address>${port}`;
  const rows = [['Kiosk', 'The tablet or laptop patients talk to', `${base}/`], ['Staff screen', 'The registration desk or doctor\'s computer (needs a password)', `${base}/#staff`], ['Hall TV', 'A smart TV browser or any laptop on HDMI. Tap it once to turn on sound', `${base}/#display`]];
  const list = (
    <ul className="space-y-3">
      {rows.map(([name, where, url]) => (
        <li key={name} className="rounded-2xl border border-stone-200 bg-white p-4">
          <p className="font-bold text-stone-900">{name}</p><p className="text-sm text-stone-500">{where}</p>
          <div className="flex items-center gap-2 mt-2">
            <a href={url} target="_blank" rel="noreferrer" className="font-mono text-sm text-[#075E54] break-all underline-offset-4 hover:underline flex-1">{url}</a>
            <button type="button" onClick={() => copy(url)} className="shrink-0 min-h-[40px] px-4 rounded-full border border-stone-300 text-sm cursor-pointer">{copied === url ? 'Copied' : 'Copy'}</button>
          </div>
        </li>))}
    </ul>);
  const note = <p className="text-xs text-stone-500 mt-3">{local && (lan ? `On a phone or TV, use ${lan} in place of ${host}. ` : 'On a phone or TV, use this computer\'s Wi-Fi address (ipconfig getifaddr en0 on a Mac, ipconfig on Windows) in place of localhost. ')}Every screen must be on the same Wi-Fi as this computer.{ips.length > 1 && ` This computer has more than one address (${ips.join(', ')}); if a link doesn't open, try another.`} Chrome only allows the microphone on this computer or over HTTPS, so on a separate kiosk tablet see the README.</p>;
  if (compact) return <div className="mt-5 pt-4 border-t border-stone-200"><h4 className="font-bold mb-2">Open these on your other screens</h4>{list}{note}</div>;
  return (
    <div className="max-w-lg mx-auto mt-12 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-8">
      <h2 className="text-2xl font-extrabold text-stone-900">{hospital ? `${hospital} is ready` : 'Bina Line is ready'}</h2>
      <p className="text-stone-500 mt-2 mb-5">Open each link on its screen. You can find these again under Settings on the staff screen.</p>
      {list}{note}
      <button onClick={onDone} className="mt-6 w-full min-h-[52px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">Open the staff screen</button>
    </div>
  );
}

// Start a completely new setup from the screen. Needs the PIN (Settings) or the recovery code (Forgot PIN); asks first.
function StartOver({ code }) { // eslint-disable-line react/prop-types
  const [sure, setSure] = useState(false);
  const [err, setErr] = useState('');
  const go = async () => { setErr(''); try { await newSetup(code); location.hash = '#staff'; location.reload(); } catch (x) { setErr(x.message); } };
  return (
    <div className="mt-5 pt-4 border-t border-stone-200">
      {!sure ? <button type="button" onClick={() => setSure(true)} className="w-full min-h-[48px] rounded-full border border-red-300 text-red-700 font-semibold cursor-pointer hover:bg-red-50">Start a completely new setup</button> : (
        <div role="alertdialog" aria-label="Confirm new setup" className="rounded-2xl bg-red-50 border border-red-200 p-4">
          <p className="text-sm text-red-800 font-semibold">This forgets the admin password, the hospital name and today's patient records. It can't be undone.</p>
          <div className="flex gap-2 mt-3">
            <button type="button" onClick={go} className="min-h-[44px] px-5 rounded-full bg-red-700 text-white font-bold cursor-pointer">Yes, start over</button>
            <button type="button" onClick={() => setSure(false)} className="min-h-[44px] px-5 rounded-full border border-stone-300 cursor-pointer">Cancel</button>
          </div>
        </div>)}
      {err && <p role="alert" className="text-red-700 text-sm mt-2">{err}</p>}
    </div>
  );
}

// Departments and doctors for this hospital, and who is in today. Seva says so when a patient's department or doctor is not.
/* eslint-disable react/prop-types */
function DeptEditor({ depts, setDepts }) {
  const [newDept, setNewDept] = useState('');
  const [newDoc, setNewDoc] = useState({});
  const edit = (i, ch) => setDepts(depts.map((d, j) => (j === i ? { ...d, ...ch } : d)));
  const addDoc = (i) => { const n = (newDoc[i] || '').trim(); if (!n) return; edit(i, { doctors: [...depts[i].doctors, { name: n, open: true }] }); setNewDoc({ ...newDoc, [i]: '' }); };
  const addDept = () => { const n = newDept.trim(); if (!n || depts.some((d) => d.name.toLowerCase() === n.toLowerCase())) return; setDepts([...depts, { name: n, open: true, doctors: [] }]); setNewDept(''); };
  const small = 'rounded-full border border-stone-200 bg-white px-4 min-h-[44px] outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]';
  return (
    <fieldset className="mt-2 mb-4">
      <legend className="text-sm font-semibold mb-1">Departments and doctors</legend>
      <p className="text-xs text-stone-500 mb-3">Untick what is not running today. Patients for a closed department go to General Medicine. A patient can ask for a doctor by name.</p>
      <ul className="space-y-3">
        {depts.map((d, i) => (
          <li key={d.name} className="rounded-2xl border border-stone-200 bg-white p-3">
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 font-semibold flex-1 cursor-pointer"><input type="checkbox" className="w-5 h-5" checked={d.open} onChange={(e) => edit(i, { open: e.target.checked })} />{d.name}{!d.open && <span className="text-xs font-normal text-red-700">closed today</span>}</label>
              {!DEPTS.includes(d.name) && <button type="button" onClick={() => setDepts(depts.filter((_, j) => j !== i))} className="text-sm text-red-700 underline cursor-pointer" aria-label={`Remove ${d.name}`}>Remove</button>}
            </div>
            <div className="flex items-center gap-2 mt-2 pl-7 text-sm">
              <label className="flex items-center gap-1">Floor <input type="number" min="0" max="20" value={d.floor ?? ''} onChange={(e) => edit(i, { floor: e.target.value === '' ? null : Math.max(0, Math.min(20, parseInt(e.target.value, 10) || 0)) })} aria-label={`Floor for ${d.name} (0 is ground)`} className={`${small} w-20`} /></label>
              <label className="flex items-center gap-1">Room <input value={d.room ?? ''} onChange={(e) => edit(i, { room: e.target.value.slice(0, 10) || null })} aria-label={`Room for ${d.name}`} className={`${small} w-24`} /></label>
              <span className="text-xs text-stone-500">0 = ground floor. Seva tells patients where to go.</span>
            </div>
            <ul className="mt-2 space-y-1 pl-7">
              {d.doctors.map((doc, k) => (
                <li key={k} className="flex items-center gap-2 text-sm">
                  <label className="flex items-center gap-2 flex-1 cursor-pointer"><input type="checkbox" className="w-4 h-4" checked={doc.open} onChange={(e) => edit(i, { doctors: d.doctors.map((x, m) => (m === k ? { ...x, open: e.target.checked } : x)) })} />{doc.name}{!doc.open && <span className="text-xs text-red-700">not in today</span>}</label>
                  <button type="button" onClick={() => edit(i, { doctors: d.doctors.filter((_, m) => m !== k) })} className="text-red-700 underline cursor-pointer" aria-label={`Remove ${doc.name}`}>Remove</button>
                </li>))}
            </ul>
            <div className="flex gap-2 mt-2 pl-7">
              <input value={newDoc[i] || ''} onChange={(e) => setNewDoc({ ...newDoc, [i]: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDoc(i); } }} maxLength={60} placeholder="Doctor's name, e.g. Dr. Anita Sharma" aria-label={`Add a doctor to ${d.name}`} className={`${small} flex-1 text-sm`} />
              <button type="button" onClick={() => addDoc(i)} className="px-4 min-h-[44px] rounded-full border border-stone-300 text-sm cursor-pointer">Add</button>
            </div>
          </li>))}
      </ul>
      <div className="flex gap-2 mt-3">
        <input value={newDept} onChange={(e) => setNewDept(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addDept(); } }} maxLength={40} placeholder="Another department, e.g. Dental" aria-label="Add a department" className={`${small} flex-1`} />
        <button type="button" onClick={addDept} className="px-4 min-h-[44px] rounded-full border border-stone-300 cursor-pointer">Add</button>
      </div>
    </fieldset>
  );
}
/* eslint-enable react/prop-types */

// One login per staff member, so the activity log can say who called, renamed or closed each token
function StaffAccounts({ names }) { // eslint-disable-line react/prop-types
  const [list, setList] = useState(names);
  const [n, setN] = useState(''); const [pw, setPw] = useState(''); const [err, setErr] = useState('');
  const add = async () => { setErr(''); try { setList((await addStaff(n.trim(), pw)).staff); setN(''); setPw(''); } catch (x) { setErr(x.message); } };
  const field = 'rounded-full border border-stone-200 bg-white px-4 min-h-[44px] outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]';
  return (
    <fieldset className="mb-4 rounded-2xl border border-stone-200 p-4">
      <legend className="px-1 text-sm font-semibold">Staff accounts</legend>
      <p className="text-xs text-stone-500 mb-3">Each person logs in with their own password. They can work the queue but not change settings.</p>
      <ul className="mb-3">{list.map((x) => (
        <li key={x} className="flex items-center justify-between py-1"><span>{x}</span>
          <button type="button" onClick={async () => setList((await removeStaff(x)).staff)} className="text-sm text-red-700 underline-offset-4 hover:underline cursor-pointer">Remove</button></li>))}
        {!list.length && <li className="text-sm text-stone-500">No staff accounts yet. Everyone uses the admin password.</li>}</ul>
      <div className="flex flex-col gap-2">
        <input aria-label="Staff name" placeholder="Name, e.g. Rekha (front desk)" value={n} onChange={(e) => setN(e.target.value)} maxLength={40} className={field} />
        <input aria-label="Their password" type="password" autoComplete="new-password" placeholder="Their password (12+ characters)" value={pw} onChange={(e) => setPw(e.target.value)} className={field} />
        {err && <p role="alert" className="text-red-700 text-sm">{err}</p>}
        <button type="button" onClick={add} disabled={!n.trim() || !pw} className="self-start min-h-[44px] px-5 rounded-full bg-[#e7f6ee] text-[#075E54] font-semibold cursor-pointer disabled:opacity-50">Add staff member</button>
      </div>
    </fieldset>
  );
}

// Who did what, kept for a year: token numbers only, never names or complaints
function ActivityLog() {
  const [rows, setRows] = useState(null);
  return (
    <details className="mb-4" onToggle={(e) => e.currentTarget.open && !rows && getLog().then(setRows).catch(() => setRows([]))}>
      <summary className="cursor-pointer text-sm font-semibold">Activity log</summary>
      <ul className="mt-2 max-h-64 overflow-y-auto text-sm">{(rows || []).map((r, i) => (
        <li key={i} className="py-1 border-b border-stone-100"><span className="text-stone-500">{new Date(r.at).toLocaleString('en-IN', { dateStyle: 'short', timeStyle: 'short' })}</span> · <b>{r.who}</b> · {r.op}{r.token != null && ` · token ${r.token}`}</li>))}
        {rows && !rows.length && <li className="text-stone-500">Nothing yet.</li>}</ul>
    </details>
  );
}

function Settings({ hospital, onClose }) { // eslint-disable-line react/prop-types
  const [f, setF] = useState({ hospital, address: '', email: '', pin: '', pin2: '' });
  const [ips, setIps] = useState([]);
  const [depts, setDepts] = useState(null);
  const [me, setMe] = useState(null); // {admin, staff}
  useEffect(() => { getSetup().then((h) => { setMe({ admin: !!h.admin, staff: h.staff || [] }); setIps(h.ips || []); setF((x) => ({ ...x, address: h.address || '', email: h.email || '' })); setDepts(h.depts || DEPTS.map((name) => ({ name, open: true, doctors: [] }))); }).catch(() => {}); }, []);
  const [msg, setMsg] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const submit = async (e) => {
    e.preventDefault(); setMsg('');
    if (f.pin !== f.pin2) return setMsg('The two passwords do not match');
    try { await saveSettings({ hospital: f.hospital, address: f.address, email: f.email, newPin: f.pin }); if (depts) { await saveDepts(depts); setHospital(depts); } onClose(); } catch (x) { setMsg(x.message); }
  };
  const field = 'w-full rounded-full border border-stone-200 bg-white px-5 min-h-[52px] text-lg outline-none focus-visible:ring-2 focus-visible:ring-[#25D366] mb-4';
  if (me && !me.admin) return (
    <div className="rounded-3xl bg-white/90 border border-stone-100 p-6 mb-4 max-w-md">
      <p className="mb-4">Only the admin can change settings. Ask whoever set up Bina Line.</p>
      <button type="button" onClick={onClose} className="min-h-[48px] px-6 rounded-full border border-stone-300 cursor-pointer">Close</button>
    </div>
  );
  return (
    <form onSubmit={submit} className="rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-6 mb-4 max-w-md">
      <h3 className="font-bold text-lg mb-2">Settings</h3>
      <label className="block text-sm font-semibold mb-1" htmlFor="s-hosp">Hospital or clinic name</label>
      <input id="s-hosp" value={f.hospital} onChange={set('hospital')} maxLength={80} className={field} />
      <label className="block text-sm font-semibold mb-1" htmlFor="s-addr">Address</label>
      <textarea id="s-addr" value={f.address} onChange={set('address')} maxLength={200} rows={2} className={field.replace('rounded-full', 'rounded-3xl') + ' py-3'} />
      <label className="block text-sm font-semibold mb-1" htmlFor="s-email">Institution email</label>
      <input id="s-email" type="email" value={f.email} onChange={set('email')} maxLength={120} className={field} />
      <label className="block text-sm font-semibold mb-1" htmlFor="s-pin">New admin password (leave empty to keep)</label>
      <input id="s-pin" type="password" autoComplete="new-password" value={f.pin} onChange={set('pin')} className={field.replace('mb-4', 'mb-1')} />
      <p className="text-xs text-stone-500 mb-4">{PW_HINT}</p>
      <label className="block text-sm font-semibold mb-1" htmlFor="s-pin2">Type the new password again</label>
      <input id="s-pin2" type="password" autoComplete="new-password" value={f.pin2} onChange={set('pin2')} className={field} />
      {depts && <DeptEditor depts={depts} setDepts={setDepts} />}
      {me && <StaffAccounts names={me.staff} />}
      <ActivityLog />
      {msg && <p role="alert" className="text-red-700 text-sm mb-2">{msg}</p>}
      <div className="flex gap-2">
        <button className="min-h-[48px] px-6 rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">Save</button>
        <button type="button" onClick={onClose} className="min-h-[48px] px-6 rounded-full border border-stone-300 cursor-pointer">Cancel</button>
      </div>
      <ScreenLinks ips={ips} compact />
      <StartOver />
    </form>
  );
}

function StaffGate() {
  const [h, reload] = useHospital();
  const [ok, setOk] = useState(!!getPin());
  const [pin, setPinIn] = useState('');
  const [err, setErr] = useState('');
  const [forgot, setForgot] = useState(false);
  if (h.loading) return null; // don't flash the login before we know if this is a new install
  if (h.needed) return <Setup onDone={() => { reload(); setOk(true); }} />;
  if (ok) return <Dashboard hospital={h.hospital} onSaved={reload} onLogout={() => { logout(); setOk(false); }} />;
  if (forgot) return <ForgotPin onDone={() => { setForgot(false); setOk(true); }} onBack={() => setForgot(false)} />;
  const submit = async (e) => { e.preventDefault(); setErr(''); try { (await login(pin)) ? setOk(true) : setErr('Wrong password, or too many tries: wait a minute'); } catch { setErr('Queue server not reachable'); } };
  return (
    <form onSubmit={submit} className="max-w-sm mx-auto mt-20 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-8">
      <h2 className="text-2xl font-extrabold mb-1 text-stone-900">Staff login</h2><p className="text-stone-500 mb-5">Enter your password to open the queue.</p>
      <label className="block text-sm text-stone-600 mb-1" htmlFor="pin">Password</label>
      <input id="pin" type="password" autoComplete="current-password" autoFocus value={pin} onChange={(e) => setPinIn(e.target.value)} className="w-full rounded-full border border-stone-200 bg-white px-5 min-h-[52px] text-lg outline-none focus-visible:ring-2 focus-visible:ring-[#25D366]" />
      {err && <p role="alert" className="text-red-700 text-sm mt-2">{err}</p>}
      <button className="mt-5 w-full min-h-[52px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white font-bold cursor-pointer">Open queue</button>
      <button type="button" onClick={() => setForgot(true)} className="mt-3 w-full min-h-[44px] text-[#075E54] font-semibold underline-offset-4 hover:underline cursor-pointer">Forgot the admin password?</button>
    </form>
  );
}

function Dashboard({ hospital, onSaved, onLogout }) { // eslint-disable-line react/prop-types
  const [q, online] = useQueue('staff');
  const [settings, setSettings] = useState(false);
  const [sel, setSel] = useState(null);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick((n) => n + 1), 30000); return () => clearInterval(t); }, []); // keep waiting times fresh
  const active = q.filter((p) => p.status !== 'done');
  const selP = q.find((p) => p.id === sel);
  const alerts = outbreak(q);
  const stats = [
    ['Waiting', active.filter((p) => p.status === 'waiting' || p.status === 'called').length, 'text-[#075E54]'],
    ['Booked from home', active.filter((p) => p.status === 'booked').length, 'text-sky-700'],
    ['Emergency', active.filter((p) => p.dept === 'Emergency').length, 'text-red-600'],
    ['Needs help', active.filter((p) => p.dept === 'Needs help').length, 'text-amber-600'],
    ['Seen today', q.filter((p) => p.status === 'done' && new Date(p.at).toDateString() === new Date().toDateString()).length, 'text-stone-700'],
  ];
  const row = (p) => {
    const [label, cls] = chip(p);
    return (
      <li key={p.id} className={`rounded-2xl border bg-white p-3 shadow-sm ${p.status === 'called' ? 'border-[#25D366] ring-2 ring-[#25D366]/40' : 'border-stone-100'}`}>
        <button className="w-full text-left flex gap-3 items-center cursor-pointer" onClick={() => setSel(p.id)} aria-label={`Open summary for token ${p.token}`}>
          <span className="shrink-0 w-14 h-14 rounded-2xl bg-[#075E54] text-white flex items-center justify-center text-2xl font-black">{p.token}</span>
          <span className="flex-1 min-w-0">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-bold text-stone-900">{p.name}{p.age != null && `, ${p.age}`}{p.gender && ` ${p.gender}`}</span>
              {p.urgency === 'amber' && p.status === 'waiting' && <span className="text-xs font-bold rounded-full px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-400" title="Severe in their own words, 65+ or under 2, or pregnant">Priority</span>}
              {p.doctor && <span className="text-xs font-bold rounded-full px-2 py-0.5 bg-sky-50 text-sky-800 border border-sky-300">Dr {p.doctor}</span>}
              <span className={`text-xs font-bold rounded-full px-2 py-0.5 ${cls}`}>{label}</span>
              {p.age >= 65 && <span className="text-xs font-bold rounded-full px-2 py-0.5 bg-amber-100 text-amber-800 border border-amber-400">65+</span>}
            </span>
            <span className="block text-sm text-stone-700 line-clamp-2">{p.symptoms}</span>
            <span className="block text-xs text-stone-500">waiting {mins(p.at)} min</span>
          </span>
        </button>
        <div className="flex flex-wrap gap-2 mt-2 text-sm">
          {p.status === 'booked' ? <button className="min-h-[40px] rounded-full bg-sky-700 hover:bg-sky-800 text-white px-4 cursor-pointer" onClick={() => update(p.id, { status: 'waiting' })}>Arrived</button>
            : <button className="min-h-[40px] rounded-full bg-[#075E54] hover:bg-[#054d44] text-white px-4 cursor-pointer" onClick={() => update(p.id, { status: 'done' })}>Done</button>}
          <button className="min-h-[40px] rounded-full border border-stone-200 hover:bg-stone-100 px-3 cursor-pointer flex items-center gap-1.5" aria-label={`Edit name for token ${p.token}`}
            onClick={() => { const n = window.prompt('Correct name', p.name); if (n && n.trim()) rename(p.id, nameSpell(n.trim().replace(/[^\p{L} .'-]/gu, '')).slice(0, 60)); }}><Pencil className="w-4 h-4" />Name</button>
          <select aria-label={`Change department for token ${p.token}`} className="min-h-[40px] rounded-full border border-stone-200 px-2 min-w-0 cursor-pointer" value=""
            onChange={(e) => e.target.value && update(p.id, { dept: e.target.value, status: 'waiting' })}>
            <option value="">Change dept…</option>
            {deptNames().filter((d) => d !== p.dept).map((d) => <option key={d}>{d}</option>)}
          </select>
        </div>
      </li>
    );
  };
  const pinned = [['Emergency', 'border-red-200 bg-red-50/80'], ['Needs help', 'border-amber-200 bg-amber-50/80']]
    .map(([g, cls]) => [g, cls, active.filter((p) => p.dept === g)]).filter(([, , l]) => l.length);
  return (
    <div className="px-4 pb-10 max-w-6xl mx-auto">
      <div className="flex flex-wrap items-center gap-3 my-3">
        <h2 className="text-2xl font-bold text-stone-900">OPD Queue{hospital && <span className="text-stone-500 font-semibold"> · {hospital}</span>}</h2>
        {online ? <span className="flex items-center gap-1.5 text-sm text-green-700 font-semibold"><span className="w-2 h-2 rounded-full bg-green-600 motion-safe:animate-pulse" aria-hidden />Live</span>
          : <span role="status" className="text-sm text-red-700 font-semibold">Offline: reconnecting to the queue server…</span>}
        <details className="ml-auto relative text-sm">
          <summary className="cursor-pointer text-stone-600 underline">More</summary>
          <div className="absolute right-0 z-20 mt-1 flex flex-col gap-1 rounded-2xl border bg-white p-2 shadow-lg whitespace-nowrap">
            <button className="text-left px-2 py-1 rounded hover:bg-stone-100 cursor-pointer" onClick={resetQueue}>Load sample patients</button>
          </div>
        </details>
        <button className="text-sm underline text-red-700 cursor-pointer" onClick={() => window.confirm('End the OPD day? This deletes every patient record now. It cannot be undone.') && endDay()}>End day: delete all</button>
        <button className="text-sm underline text-stone-600 cursor-pointer" onClick={() => setSettings((v) => !v)}>Settings</button>
        <button className="text-sm underline text-stone-600 cursor-pointer" onClick={onLogout}>Lock</button>
      </div>
      {settings && <Settings hospital={hospital} onClose={() => { setSettings(false); onSaved(); }} />}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-4">
        {stats.map(([k, v, c]) => (
          <div key={k} className="rounded-3xl bg-white/90 border border-stone-100 shadow-sm p-4">
            <p className="text-sm text-stone-600">{k}</p>
            <p className={`text-3xl font-black ${c}`}>{v}</p>
          </div>
        ))}
      </div>
      {alerts.map((a) => (
        <div key={a.key} role="alert" className="mb-3 rounded-3xl bg-amber-50 border border-amber-300 p-4 text-stone-900">
          <p className="font-bold text-lg flex items-start gap-2"><Alert className="w-6 h-6 shrink-0 text-amber-700" /><span>Possible outbreak: {a.label} — {a.count} patients today ({a.times}× usual {a.usual}/day)</span></p>
          <p className="text-sm">Based on Bina Line intake. Inform the medical officer / IDSP nodal officer. Not a diagnosis.</p>
        </div>
      ))}
      {selP && (
        <div className="mb-4 rounded-3xl bg-white/90 backdrop-blur border border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)] p-5" role="dialog" aria-label="Doctor summary">
          <div className="flex justify-between gap-2"><h3 className="font-bold text-lg text-[#075E54]">Doctor summary · Token {selP.token}</h3><button className="w-9 h-9 rounded-full hover:bg-stone-100 cursor-pointer" onClick={() => setSel(null)} aria-label="Close summary"><Close className="w-5 h-5 mx-auto" /></button></div>
          <p className="mt-1 text-stone-900">{selP.summary}</p>
          <p className="text-sm text-stone-500 mt-1">Bina Line records symptoms only — no diagnosis or medicine.</p>
        </div>
      )}
      {pinned.map(([g, cls, list]) => (
        <section key={g} className={`mb-4 rounded-3xl border p-4 ${cls}`}>
          <h3 className="font-bold text-lg mb-2">{g} <span className="font-normal text-stone-600">({list.length})</span></h3>
          <ul className="grid gap-2 md:grid-cols-2 lg:grid-cols-3">{list.map((p) => row(p))}</ul>
        </section>
      ))}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {deptNames().map((g) => {
          const list = active.filter((p) => p.dept === g);
          return (
            <section key={g} className="rounded-3xl bg-white/70 border border-stone-100 p-4">
              <div className="flex items-center justify-between mb-2">
                <h3 className="font-bold text-stone-900">{g} <span className="text-stone-500 font-normal">({list.length})</span></h3>
                <button className="min-h-[40px] text-sm bg-[#075E54] hover:bg-[#054d44] text-white rounded-full px-4 font-bold cursor-pointer disabled:opacity-40" disabled={!list.some((p) => p.status === 'waiting')} onClick={() => callNext(g)}>Call next</button>
              </div>
              {!list.length && <p className="text-stone-500 text-sm">No patients</p>}
              <ul className="flex flex-col gap-2">{list.map((p) => row(p))}</ul>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// Waiting-hall TV: token numbers only, never names (public screen). Sized to read from ~15 m on a 55" TV.
function chime() {
  try {
    const ac = new AudioContext();
    [660, 880].forEach((f, i) => { const o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = f; o.connect(g); g.connect(ac.destination);
      const t = ac.currentTime + i * 0.35; g.gain.setValueAtTime(0.3, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.6); o.start(t); o.stop(t + 0.6); });
  } catch { /* no audio */ }
}
function announce(token, dept) {
  chime();
  const say = (text, lang) => { const u = new SpeechSynthesisUtterance(text); u.lang = lang; u.rate = 0.9; speechSynthesis.speak(u); };
  setTimeout(() => { say(`टोकन नंबर ${token}, ${toHindiScript(dept)}`, 'hi-IN'); say(`Token number ${token}, ${dept}`, 'en-IN'); }, 900);
}
function Display() {
  const q = useQueue();
  const [{ hospital }] = useHospital();
  const [now, setNow] = useState(new Date());
  const [sound, setSound] = useState(false); // browsers only play sound after one tap on the page
  const [flash, setFlash] = useState(null);
  const seen = useRef(null);
  useEffect(() => { const t = setInterval(() => setNow(new Date()), 10000); return () => clearInterval(t); }, []);
  const called = q.filter((p) => p.status === 'called');
  const loaded = useRef(false);
  useEffect(() => {
    if (!loaded.current) { loaded.current = true; return; } // skip the empty list before the first server update
    const ids = new Set(called.map((p) => p.id));
    if (seen.current) {
      const fresh = called.filter((p) => !seen.current.has(p.id));
      if (fresh.length) { const p = fresh.at(-1); setFlash(p.id); if (sound) announce(p.token, p.dept); setTimeout(() => setFlash(null), 8000); }
    }
    seen.current = ids;
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const depts = deptNames().filter((d) => q.some((p) => p.dept === d && (p.status === 'called' || p.status === 'waiting')));
  return (
    <div className="min-h-dvh bg-gradient-to-b from-white to-[#dff3e8] text-stone-900 flex flex-col" onClick={() => setSound(true)}>
      <header className="flex items-center gap-6 px-8 py-4 bg-white/80 border-b border-stone-100">
        <p className="text-4xl font-black flex-1 truncate">{hospital || 'OPD'}</p>
        <p className="text-3xl font-bold text-[#128C7E]">अभी बुलाया जा रहा है · Now calling</p>
        <p className="text-5xl font-black tabular-nums text-[#075E54]">{now.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</p>
      </header>
      {!sound && <p className="text-center bg-amber-400 text-stone-900 text-xl font-bold py-2 cursor-pointer">Tap anywhere once to turn on the call chime and announcements</p>}
      <div className="flex-1 grid gap-6 p-8 content-start" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(26rem, 1fr))' }}>
        {!depts.length && <p className="text-4xl text-stone-500 m-auto col-span-full">Kripya apna token number dekhte rahiye · Please watch for your token</p>}
        {depts.map((d) => {
          const cur = q.filter((p) => p.dept === d && p.status === 'called').at(-1);
          const next = q.filter((p) => p.dept === d && p.status === 'waiting').slice(0, 3).map((p) => p.token);
          const hot = cur && cur.id === flash;
          return (
            <section key={d} className={`rounded-[2rem] p-6 transition-colors duration-500 border ${hot ? 'bg-amber-300 border-amber-400 text-stone-900 tv-flash' : 'bg-white border-stone-100 shadow-[0_20px_50px_-25px_rgba(7,94,84,.35)]'}`} aria-live="polite">
              <p className="text-4xl font-bold">{toHindiScript(d)} <span className="opacity-80">· {d}</span></p>
              <p className={`text-[11rem] leading-none font-black tabular-nums my-3 ${hot ? '' : 'text-[#075E54]'}`}>{cur ? cur.token : '—'}</p>
              <p className={`text-3xl font-semibold ${hot ? '' : 'text-stone-600'}`}>अगला · Next: <span className="tabular-nums font-black">{next.length ? next.join('  ') : '—'}</span></p>
            </section>
          );
        })}
      </div>
    </div>
  );
}

// Patients check their own place in line by token number; uses the hall TV's data, which has no names
const WAIT = ['waiting', 'booked', 'help', 'emergency'];
export const trackInfo = (q, token) => {
  const me = q.find((p) => String(p.token) === String(token).trim());
  if (!me) return { found: false };
  const ahead = WAIT.includes(me.status) ? q.filter((p) => p.dept === me.dept && WAIT.includes(p.status) && p.at < me.at).length : 0;
  return { found: true, dept: me.dept, status: me.status, ahead };
};

function Track() {
  const q = useQueue();
  const [token, setToken] = useState(new URLSearchParams(location.search).get('t') || '');
  const t = token && trackInfo(q, token);
  const [doc, setDoc] = useState(null);
  const [ahead, setAhead] = useState(null);
  useEffect(() => { setDoc(null); if (token) fetch(`/api/track?t=${token}`).then((r) => r.json()).then((d) => { setDoc(d.doctor); setAhead(d.ahead); }).catch(() => {}); }, [token, q]); // the server counts who is ahead, urgent patients included
  const big = 'text-6xl font-black text-[#075E54]';
  return (
    <div className="min-h-dvh flex flex-col items-center gap-6 p-8 text-center">
      <h2 className="text-3xl font-extrabold">अपना टोकन देखें · Track your token</h2>
      <label className="text-xl font-semibold" htmlFor="tok">टोकन नंबर · Token number</label>
      <input id="tok" inputMode="numeric" value={token} onChange={(e) => setToken(e.target.value.replace(/\D/g, ''))}
        className="text-5xl font-black text-center w-48 min-h-[72px] rounded-2xl border-2 border-[#128C7E] bg-white" />
      {t && (!t.found
        ? <p className="text-2xl" role="status">यह टोकन आज की लाइन में नहीं है · This token isn't in today's queue</p>
        : <div className="bg-white rounded-3xl shadow p-8 flex flex-col gap-3" role="status" aria-live="polite">
            <p className="text-2xl">{toHindiScript(t.dept)} · {t.dept}</p>
            {doc && <p className="text-xl font-semibold">डॉक्टर {doc.split(' ').map(nameToDeva).join(' ')} · Dr {doc}</p>}
            {t.status === 'called' ? <p className={big}>अभी आइए · Please come now</p>
              : t.status === 'done' ? <p className="text-3xl font-bold">आपकी बारी हो चुकी है · Your turn is over</p>
              : <><p className={big}>{ahead ?? t.ahead}</p><p className="text-2xl">आपसे आगे · {(ahead ?? t.ahead) === 1 ? 'person' : 'people'} ahead of you</p></>}
          </div>)}
      <p className="text-stone-500">अपने-आप बदलता है, आपका नाम नहीं दिखता · Updates by itself. No name or personal details are shown.</p>
    </div>
  );
}

export default function App() {
  const [tab, setTab] = useState(location.hash.slice(1) || 'patient');
  useEffect(() => { getSetup().then((h) => { setHospital(h.depts); if (h.needed) setTab('staff'); }).catch(() => {}); }, []); // departments and doctors; a fresh install opens on the setup screen, whichever address was typed
  useEffect(() => { location.hash = tab === 'patient' ? '' : tab; }, [tab]);
  // follow address changes in an open tab (typing /#display after /#staff)
  useEffect(() => { const f = () => setTab(location.hash.slice(1) || 'patient'); addEventListener('hashchange', f); return () => removeEventListener('hashchange', f); }, []);
  // The kiosk and hall TV are public screens: no app navigation unless opened with ?screens (for presenting)
  const nav = tab === 'staff' || new URLSearchParams(location.search).has('screens');
  return (
    <div className="min-h-screen bg-gradient-to-b from-white via-white to-[#dff3e8] bg-fixed text-stone-900 overflow-x-hidden">
      {nav && <header className="sticky top-0 z-30 flex items-center gap-2 px-4 h-[60px] bg-white/80 backdrop-blur border-b border-stone-100">
        <h1 className="text-xl font-extrabold tracking-wide whitespace-nowrap text-stone-900">BINA LINE</h1>
        <nav className="ml-auto flex gap-1.5">
          <button className={`px-4 min-h-[44px] rounded-full font-semibold ${tab === 'patient' ? 'bg-[#075E54] text-white' : 'bg-[#e7f6ee] text-[#075E54]'}`} onClick={() => setTab('patient')}>Patient</button>
          <button className={`px-4 min-h-[44px] rounded-full font-semibold ${tab === 'staff' ? 'bg-[#075E54] text-white' : 'bg-[#e7f6ee] text-[#075E54]'}`} onClick={() => setTab('staff')}>Staff</button>
          <button className={`px-4 min-h-[44px] rounded-full font-semibold hidden sm:block ${tab === 'display' ? 'bg-[#075E54] text-white' : 'bg-[#e7f6ee] text-[#075E54]'}`} onClick={() => setTab('display')}>Display</button>
        </nav>
      </header>}
      {tab === 'patient' || tab === 'home' ? <Patient full={!nav} home={tab === 'home'} /> : tab === 'display' ? <Display /> : tab === 'track' ? <Track /> : <StaffGate />}
    </div>
  );
}
