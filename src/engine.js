// Bina Line conversation engine: pure functions, no browser APIs, so it is testable in node.
// extract() plays the role of the "LLM call" (transcript -> JSON). If VITE_LLM_URL is set, App uses that instead.

import { QUESTION, retrieve } from './knowledge.js';
import { toRoman } from './translit.js';
import { N as HI_NUMS } from './voice.js';

export const DEPTS =['General Medicine', 'Paediatrics', 'Orthopaedics', 'ENT', 'Gynaecology', 'Skin', 'Eye'];

// symptom key -> [regex of spelling variants, dept, hindi label, english label]
const SYMPTOMS = [
  ['fever', /bukh?aa?r|bukhar|fever|[fs][ei]+var|ph[ei]+var|taap|tap hai|badan (bahut )?garam|sharir garam|kaa?n?p (raha|rahi)|thand (lag|se kaa?n?p)|ka?m?pa?ka?m?pa?[iy]|thand(i)? lag|jaa?da (lag|chadh)|thithur/, 'General Medicine', 'bukhaar', 'fever'],
  ['headache', /\bhead\b.{0,15}(pain|ache|aching|hurts?|hurting|paining)|(pain|ache|aching|hurts?|hurting|paining) in (my |the )?head|sa?r (me|mein|mai)?\s*(bhi )?(bahut |bohot |bohat |kaafi |thoda |tez |zyada )?dard|sir dard|headache|head pain|sar dukh|sa?r (phat|bhaari|bhari|ghoom|chakra)|maa?tha (dukh|phat|garam)/, 'General Medicine', 'sar dard', 'headache'],
  ['cough', /khaa?n?s[iy]|cough|khasi|balgam|\bkaph\b|\bkaf\b/, 'General Medicine', 'khaansi', 'cough'],
  ['tooth', /\b(tooth|teeth)\b.{0,15}(pain|ache|aching|hurts?|hurting|paining)|daa?n?t (me|mein|mai)? ?(bahut )?(dard|dukh)|daa?nt dard|daad (me|mein)? ?dard|toothache|tooth ?pain|masoo?(d|r)e? ?(me|mein)? ?(dard|sujan|khoon)/, 'General Medicine', 'daant dard', 'toothache'],
  ['cold', /zukaam|jukam|\bsardi\b|\bcold\b|naa?k (beh|bah|band)|chhee?nk|chhink|nazla/, 'General Medicine', 'zukaam', 'cold'],
  ['stomach', /^pet$|pet (me|mein|mai)?\s*dard|pet dard|stomach|tummy|ulti|vomit|dast|loose motion|marod|maro?d|pet (me|mein)? ?(bahut )?(jalan|gas|ainthan)|(jee|ji) macha?l|ulti jaisa|khatti dakar|acidity|seene (me|mein|mai)? ?jalan|cha+ti (me|mein)? ?jalan|heartburn|badhazmi|pet (kharaa?b|phool|phul)|qa?bz|kabz|gu?d ?gu?d|gur ?gur|gad ?bad|(latrine|potty|tatti|toilet|motion) (patli|paani)|patli (latrine|potty|tatti)|loose motion|diarrh/, 'General Medicine', 'pet dard', 'stomach pain'],
  ['urine', /pes?h?aa?b (me|mein|mai)? ?(jalan|dard|khoon|baar baar|ruk)|urine (me|mein)? ?(jalan|burn|pain)|burning (urine|urination|while peeing)|baar baar pes?h?aa?b|frequent urination|\buti\b/, 'General Medicine', 'peshab ki takleef', 'urine trouble'],
  ['weakness', /kama?zori|weakness|thakan|\btired\b|badan (toot|tut|dukh)|ang ang|jaa?n (nahi|nai) (hai|reh|rah)|dum (nahi|nai)|haa?la?t (kharaa?b|jhara?jhar|patli)|jhara? ?jhar|nidhaal|jhunjhun\w*|\bsunn\b|numb|dizz|chakk?a?r (aa|aa?a raha|aa rahe)/, 'General Medicine', 'kamzori', 'weakness'],
  ['knee', /ghutn|ghutan|knee/, 'Orthopaedics', 'ghutne mein dard', 'knee pain'],
  ['back', /\bkamar\b|\b(peet|pith|pit|peith|peetha) (me|mein|mai|pe|par)? ?(bahut |bohot |thoda )?dard|back ?pain|backache|\bback\b.{0,15}(pain|ache|aching|hurts?|hurting|paining)|(pain|ache|aching|hurts?|hurting|paining) in (my |the )?(lower |upper )?back|\bpeeth\b|kamar (akad|lachak)/, 'Orthopaedics', 'kamar dard', 'back pain'],
  ['bone', /haddi|\baddi\b|bone|fracture|gardan|kandh[ae]|\btaang|\b(neck|shoulders?|legs?|arms?|hands?|wrists?|ankles?|elbows?|feet|foot)\b.{0,15}(pain|ache|aching|hurts?|hurting|paining)|(pain|ache|aching|hurts?|hurting|paining) in (my |the )?(neck|shoulders?|legs?|arms?|hands?|wrists?|ankles?|elbows?|feet|foot)|(haath|pair|hath|ungli|bazu) (toot|tut)|toot gay|tut gay|moch|sprain|joint|\bjod\b|nas (chadh|khinch)|nase?en chadh/, 'Orthopaedics', 'haddi/jod mein dard', 'bone/joint pain'],
  ['fall', /gir ga|gir gay|\bfell\b|\bfall\b|\bfallen\b|\bslip/, 'Orthopaedics', 'girne se chot', 'injury from a fall'],
  ['ear', /\bkaa?n (me|mein|mai|se|dard)|\bkaan\b|\bears?\b|earache/, 'ENT', 'kaan mein dard', 'ear pain'],
  ['throat', /\bgala\b|\bgale\b|throat|gala (baith|kharaa?b)|nigal(ne)? (me|mein)/, 'ENT', 'gale mein dard', 'throat pain'],
  ['nose', /\bnaak\b|\bnose\b|sinus/, 'ENT', 'naak ki takleef', 'nose problem'],
  ['skin', /khujli|\bitch|\brash(es)?\b|\bdaane\b|\bdane\b|\bskin\b|chamdi|daad|chaka?tt?e|chakatt|laal (laal )?(daane|nishaan|chakatte)|phunsi|phod[ae]|chhale/, 'Skin', 'khujli/daane', 'skin rash/itching'],
  ['eye', /aankh|ankh|\beyes?\b|vision|dhundla|nazar/, 'Eye', 'aankh ki takleef', 'eye problem'],
  ['period', /period|mahwari|masik|white discharge|safed paani|mahina (nahi|ruk|late)|\bmc\b/, 'Gynaecology', 'mahwari ki takleef', 'period problem'],
  ['unwell', /taba?[iey]+y?a?t|theek nahi? lag|thik nahi? lag|achha nahi? lag|accha nahi? lag|(jee|ji|man) nahi? lag|bimaa?r|unwell|not feeling well|feeling sick|under the weather/, 'General Medicine', 'tabiyat kharab', 'feeling unwell'],
  ['pregnancy', /pregnan|garbh|pet se hai/, 'Gynaecology', 'pregnancy check', 'pregnancy check'],
  // after pregnancy so "pregnant hoon, checkup" still goes to Gynaecology
  ['sugar', /\bsugar\b|diabet|madhumeh/, 'General Medicine', 'sugar', 'diabetes'],
  ['bp', /\bb ?p\b|blood pressure|\bbp\b/, 'General Medicine', 'BP', 'blood pressure'],
  ['swelling', /s(u|oo)ja?n|swelling|swollen/, 'General Medicine', 'sujan', 'swelling'],
  ['sleep', /neend (nahi|nai|kam|na)|insomnia|can'?t sleep/, 'General Medicine', 'neend ki takleef', 'trouble sleeping'],
  ['burn', /jal (gaya|gayi|gaye)|jalne ka|\bburns?\b|\bburnt\b/, 'Skin', 'jalne ka nishaan', 'burn'],
  ['checkup', /check ?up|jaa?nch (karan|karwa)|routine/, 'General Medicine', 'checkup', 'checkup'],
];

const EMERGENCY = [
  /heart ?attack|cardiac arrest|dil ka daura|too many (pills|tablets)|(bahut|saari|sari|zyada|jyada|kai|kayi).{0,12}(tablets?|goliy?\w*|pills?).{0,6}kha|(zeher|zahar|zehar|poison|keetnashak|pesticide).{0,15}(kha|pi|piya|drank|drink|swallow|liya|li\b|took)|(drank|took|swallowed|kha liya|pi liya).{0,12}(poison|zeher|zahar|pesticide)|over ?dose|goliy?a?a?n kha (li|liya|li hai)|(throat|gala|gale|tongue|jeebh|honth|lips?) (is |me |mein )?(swell|sooj)|swelling in (my |the )?throat|stiff neck|neck (is )?stiff|gardan (akad|jakad)/, // added after a guardrail check: these were missed
  /seen[ae] (me|mein|mai)?\s*dard|chhaa?ti (me|mein)?\s*dard|chest pain|chest (is )?pain|\bchest\b.{0,15}(pain|ache|hurt|paining|tight)|(pain|ache|hurts?|tightness) in (my |the )?chest/,
  /saa?ns(e|ei|o)?n? (bahut |jaldi |zor se |jor se )?(nahi|lene|phool|fool|ph?ool|ruk|chadh|tez|tej|fast|jaldi jaldi)|saans ki takleef|breath|breathless|can'?t breathe/,
  // Whisper mishears "saans tez chal rahi" as "jaans teer chal rahi" or "saans de chal rahi": any word between saans and chal rahi counts, unless it says breathing is fine
  /\b[sj]aa?ns(e|ei|o)?n? (?!(theek|thik|sahi|normal|aaram)\b)\w+ chal (rahi|raha|rahe)/,
  /dil baith|dil (ki )?dhadkan (bahut )?tez|dum ghut|saans ghut|seene (me|mein) (jakdan|bhaari|dabav)|aankhon ke aage andhera|behosh|faint|unconscious|chakkar (aa ?kar|aake|aa ke|kha ?kar|khake) gir/,
  /lakwa|laqwa|stroke|muh tedha|face (is )?droop|slurred|\bsunn\b|sunn? pad|bolne (me|mein) (dikkat|takleef|pareshani)|zubaan (ladkhada|lad)|(haath|pair|haath pair) (sunn|kaam nahi)|ek taraf (ka )?(haath|hissa) (kaam nahi|sunn)/,
  /bahut (zyaa?da )?khoon|khoon bah|khoon (ruk nahi|band nahi)|heavy bleeding|bleeding (a lot|heavily|won'?t stop)/,
  /(pregnan|garbh|pet se).*(dard|khoon|pain|bleed)|(dard|khoon|pain|bleed).*(pregnan|garbh)/,
  // Added after the emergency test set (eval/): words in between, and signs that had no rule at all
  /(seen[ae]|chhaa?ti|chest)\b.{0,25}(dard|pain|bhaari|jakad|dabaa?v|pathh?ar|tight|pressure|heavy)|(tight|pressure|heavy|crushing).{0,15}chest/,
  /(left|baa?ye[nm]?|baa?en) (haath|arm|kandh).{0,40}(pasee?n|pasin|sweat)|(pasee?n|pasin|sweat).{0,40}(seen[ae]|chhaa?ti|chest|left (haath|arm))/,
  /(hoth|honth|lips?|naakhun).{0,15}(neel|blue)/,
  /hosh (nahi|nahin|kho|chala|gaya|nahi raha)|passed out|collapsed?\b|\bgir pad[ae] (aur|and) (utha|hil) nahi/,
  /m[ou]+h? tedha|chehra tedha|face.{0,10}droop|(haath|pair|hissa|arm|leg).{0,12}(nahi|nahin|not) (uth|hil|chal|mov)|za?ba+a?n ladkhada|bol nahi pa (raha|rahi)/,
  /(sabse tez|zindagi ka sabse|worst|achanak (se )?(bahut )?tez).{0,20}(sar ?dard|headache)|(sar ?dard|headache).{0,20}achanak/,
  /(ulti|vomit|khaa?ns)\w*.{0,20}(khoon|blood)|(khoon|blood).{0,15}(ulti|vomit)|(potty|latrine|toilet|stool|mal|motion).{0,25}(kaal[ia]|khoon|black|blood)/,
  /pet.{0,25}(sakht|patthar|pathar|rigid)|pet (me|mein) (bahut|bohot) (tez|zyada) dard/,
  /jhatk[ea]|daura (pad|aa)|\bfits?\b|seizure|convuls|mirgi/,
  /(bachch[aie]|baby|shishu|beta|beti).{0,30}(sust|doodh nahi|nahi pee|behosh|neel[aie]|saans)/,
  /paani (toot|gir|nikal|bah)|water broke|labou?r|bachcha hone wala|delivery (ka )?dard/,
  /zeh?e?r|poison|keetnaa?shak|pesticide|overdose|(goli|goliyan|tablet|dawai|dawa)\w*.{0,25}(zyada|zyaada|bahut saari|ek saath) (kha|le|pi) l/,
  /jeena nahi|khud ko (khatam|maar|nuksaan)|suicide|aatmahatya|kill myself|end my life|marna cha+ht|mar jaana cha+h|mar jana cha+h|jaan de (du|dun|doon|dena)|want to die/,
  /saa?n?p.{0,12}(kaat|dans|dank)|snake ?bite|snake.{0,15}(kaat|bit|dans)|bit.{0,12}(by )?(a )?snake|bichh?h?oo?.{0,10}(kaat|dank)/,
  /jal ga(ya|yi|ye)|\bburn(ed|t|s)?\b|tezaa?b|acid (gir|pad|feka)/,
  /accident|durghatna|sar (se|par|pe|mein).{0,10}(khoon|chot)|head injury/,
  /atak ga(ya|yi)|chok(e|ing)|gale (me|mein) (kuch )?(phans|atak)/,
  /sugar.{0,15}(gir|low|kam ho)|hypo\b/,
];

// High-risk words the emergency rules didn't match. Seva doesn't guess: the patient goes to a person at once (Needs help, amber).
// Deliberately broad; a false "needs help" costs a staff minute, a missed emergency can cost a life. See eval/ for the measured rates.
const RISK = /khoon|blood|bleed|behosh|\bhosh\b|unconscious|not waking|(jaag|uth|hil) nahi|uth nahi pa|saa?ns|breath|neel[aie]|\bblue\b|jawab nahi|not respond|\bcurrent\b|shock|bijli|kerosene|mitti ka tel|chemical|(pi|kha|nigal) liya|swallow|kaa?t (liya|lia)|kaa?ta|\bbite|achanak|sudden|dikhna band|dikh nahi|can'?t see|peshab band|urine (band|not)|ghabrahat|dhadak|palpitat|\bdil\b|soojan|swelling|delivery|pregnan|garbh|\b10[3-6]\b|pills|kandha|left (arm|haath)|baa?y[ae]n?/;
const ADVICE = /dawai|dawa |dava|medicine|tablet|goli|kaun ?si bimari|kya bimari|what disease|diagnos|kya hua hai mujhe|ilaaj|treatment/;

const NUM = { ek: 1, one: 1, do: 2, two: 2, teen: 3, three: 3, char: 4, chaar: 4, four: 4, paanch: 5, panch: 5, five: 5, chhe: 6, six: 6, saat: 7, seven: 7, aath: 8, eight: 8, nau: 9, nine: 9, das: 10, ten: 10, a: 1 };
// 11 to 99 in spoken Hindi ("sattar", "pachpan", "chaalis"), from the voice's own list plus common spellings, and English tens
const BIG = {};
HI_NUMS.forEach((w, n) => { if (n < 11) return; const r = toRoman(w);
  for (const v of [r, r.replace(/aa/g, 'a'), r.replace(/ee/g, 'i'), r.replace(/aa/g, 'a').replace(/ee/g, 'i'), r.replace(/ee/g, 'e')]) BIG[v] = n; });
Object.assign(BIG, { pachpan: 55, chalis: 40, chaalis: 40, chalees: 40, pachas: 50, sath: 60, saath: 60, asi: 80, nabbay: 90, sattar: 70, pachattar: 75, unattar: 69, bis: 20, pachis: 25, pachchis: 25, tis: 30, paintis: 35, paintalis: 45, sattavan: 57, battis: 32, chhattis: 36, chaubis: 24, athais: 28, unnis: 19 });
['eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen', 'nineteen'].forEach((w, i) => { BIG[w] = 11 + i; });
// "thirty two" as well as "thirty"
['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety'].forEach((w, i) => { BIG[w] = 20 + 10 * i;
  ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'].forEach((u, j) => { BIG[`${w} ${u}`] = 20 + 10 * i + j + 1; }); });
const BIGW = Object.keys(BIG).sort((a, b) => b.length - a.length).join('|');
const NUMW = `(\\d+|${BIGW}|ek|one|do|two|teen|three|chaa?r|four|paa?nch|five|chhe|six|saat|seven|aath|eight|nau|nine|das|ten|a)`;
const toNum = (w) => (/^\d+$/.test(w) ? +w : NUM[w] ?? BIG[w]);

const YES = /^(ha+n?|haan? ?ji|hanji|ji+( ha+n?)?|sahi|theek|thik|bilkul|yes|yeah|yep|correct|right|ok|okay)\b|\b(sahi hai|theek hai|thik hai|bilkul sahi|sab sahi|that'?s right|is correct)\b/;
// Patient asks for a person: always honoured at once, at any step (safety valve; no priority in the queue)
const HUMAN = /^staff( ji)?$|\b(insaa?n|human|real person|actual person|kisi (aadmi|insaan|staff)|staff se|aadmi se|operator|receptionist|counter (par|pe) (jaana|baat)|kisi se baat|person se baat|talk to (a |the )?(person|someone|staff)|speak to (a |the )?(person|someone|staff))\b/;
// Patient isn't sure what the problem is ("shayad bukhaar hai, ya kuch aur") -> a human decides, not the rules
const UNSURE = /\b(shayad|shaayad|maybe|perhaps|pakka nahi|sure nahi|not sure|ya (phir )?kuch aur|or something( else)?|samajh nahi aa raha|confuse)\b/;
const ALSO = /\b(bhi|also|too|aur|and|saath (me|mein)|plus)\b/;
const SWITCH = /\b(actually|asal (me|mein)|darasal|matlab|nahi nahi|no no|not (fever|that))\b/;
// Small talk: whole-utterance matches only, so "hello, mujhe bukhaar hai" still goes to intake
const SMALL = {
  greet: /^(hi+|hello+|hey+|helo|hii+|namaste|namaskar|pranam|ram ram|salaam|salam|assalamualaikum|sat sri akal|good (morning|afternoon|evening))( (ji|seva|didi|madam|maam|sir|there|bina line))*$/,
  how: /^((aap |tum )?(kaise|kaisi) (ho|hain|hai)( aap| ji)?|how are you( doing)?|kya haal (hai|chaal)|sab theek( hai)?|what'?s up)$/,
  thanks: /^(thank( you| u)?|thanks|thanku|shukriya|dhanyavaad|dhanyawad|bahut (bahut )?shukriya)( (ji|seva|didi|so much|a lot))*$/,
  who: /^((aap|tum) kaun (ho|hain|hai)|aapka naam kya hai|tumhara naam kya hai|who are you|what('?s| is) your name|are you (a )?(robot|human|real|ai)|kya aap (robot|insaan) (ho|hain)|what can you do|aap kya (kar sakti|karti) (ho|hain))$/,
  bye: /^(bye|bye bye|good ?bye|alvida|chalo bye|ok bye|see you)$/,
};
// Not a hospital topic: never answered, by rules or by the LLM
const OFFTOPIC = /\b(code|coding|program(ming)?|python|javascript|java|html|sql|website|app bana|homework|essay|poem|kavita|joke|chutkula|gaana|song|movie|film|cricket|match|score|politics|election|modi|rahul gandhi|stock|share market|bitcoin|crypto|weather|mausam|recipe|news|translate|math|calculate|capital of|president|prime minister)\b/;
const DONT_KNOW = /\b(pata nahi|nahi pata|pata nai|maloom nahi|nahi maloom|malum nahi|don'?t know|do not know|no idea|not sure|samajh nahi)\b/;
const NO = /\b(nahi|nahin|nai|na|galat|no|not|wrong|not correct)\b/;
// "naam galat hai" at any point: the name was misheard, even after Seva moved on to the next question
const NAME_WRONG = /\b(naam|name)\b.*\b(galat|wrong|sahi nahi|sahi nahin|theek nahi|theek nahin)\b|\bwrong name\b|\bgalat naam\b/;

export const clean = (t) => toRoman(t || '').toLowerCase().replace(/[.,!?।-]/g, ' ').replace(/\s+/g, ' ').trim();
export const wordCount = (t) => (clean(t) ? clean(t).split(' ').length : 0);

export function detectLang(t) {
  const c = clean(t);
  if (/[ऀ-ॿ]/.test(t)) return 'hi';
  const hiWords = (c.match(/\b(hai|hain|mein|mai|se|mujhe|mera|meri|aur|ko|ka|ki|nahi|dard|bukhaar|bukhar|saal|din|kal|bahut|haan|ji|kya|yahan|kahan|hota|tak|liye|bhi|lun|chalega|milegi|kitne|baje|kab|aayenge|milenge)\b/g) || []).length;
  const enWords = (c.match(/\b(i|my|is|am|the|for|since|have|pain|paining|sir|madam|and|days?|week|years?|old|with|fever|headache|cough|cold|stomach|body|problem|doctor|test|monday|tuesday|wednesday|thursday|friday|saturday|sunday|feel|feeling|card|time|free)\b/g) || []).length;
  if (hiWords >= 2 && enWords >= 1) return 'hinglish'; // mixed speech gets a mixed reply
  return hiWords >= enWords ? 'hi' : 'en';
}

function capital(s) { return s.replace(/\b\w/g, (m) => m.toUpperCase()); }

// Names from Hindi speech come out letter-by-letter ("shreevaastav", "raajesh kumaar"). Indians write them the short way:
// drop doubled vowels, and fix common names/surnames whose usual English spelling differs from the sound.
// shortcut: covers common North Indian names; add more as real patients show up.
const NAMES = {
  shrivastav: 'Srivastava', shreevastav: 'Srivastava', srivastav: 'Srivastava', shrivastava: 'Srivastava', shreevastava: 'Srivastava',
  irafan: 'Irfan', mohammad: 'Mohammad', mohammed: 'Mohammad', mohamad: 'Mohammad', varma: 'Verma', tivari: 'Tiwari', tiwari: 'Tiwari',
  chaudhari: 'Chaudhary', chaudhri: 'Chaudhary', dvivedi: 'Dwivedi', upadhyay: 'Upadhyay', agraval: 'Agarwal', agaraval: 'Agarwal', agrawal: 'Agarwal',
  jaisval: 'Jaiswal', jayasval: 'Jaiswal', jaysval: 'Jaiswal', sinh: 'Singh', sing: 'Singh', khan: 'Khan', suneeta: 'Sunita', aneeta: 'Anita', vineeta: 'Vinita', poonam: 'Poonam',
  pooja: 'Pooja', dilip: 'Dilip', anil: 'Anil', sanjay: 'Sanjay', vijay: 'Vijay', shree: 'Shri', shri: 'Shri', laxmi: 'Lakshmi',
  kaushal: 'Kaushal', rahul: 'Rahul', amit: 'Amit', ramesh: 'Ramesh', suresh: 'Suresh', mahesh: 'Mahesh', dinesh: 'Dinesh', ganesh: 'Ganesh',
  bhupendr: 'Bhupendra', narendr: 'Narendra', surendr: 'Surendra', jitendr: 'Jitendra', rajendr: 'Rajendra', devendr: 'Devendra', mahendr: 'Mahendra',
};
export function nameSpell(n) {
  return n.split(' ').filter(Boolean).map((w) => {
    const k = w.toLowerCase().replace(/aa/g, 'a');
    return NAMES[k] || capital(k);
  }).join(' ');
}

// The "LLM": transcript -> structured JSON
// Words that can't be a name when a patient opens with 1 to 3 words (greetings, fillers, half-said complaints)
const NOT_A_NAME = /\b(me|and|i|my|is|am|mahil\w*|purush\w*|female|male|aurat|aadmi|ladka|ladki|hai|hain|nahi|nahin|haan|ha|kya|mujhe|mera|meri|mere|dard|problem|takleef|taklif|theek|thik|pata|kuch|hello|hi|namaste|namaskar|ok|okay|sir|madam|doctor|please|bimar|bimaar|achha|accha|aata|aati|hota|hoti|lagta|lagti|raha|rahi|banti|ho|tha|thi|yes|no|thanks|thank|help|staff|bhai|didi|aunty|uncle|h+m+|u+m+|u+h+|a+h+|o+h+|e+r+m*|a+|arey?|abhi|bas|wo|woh|yeh|ye|not|sure|idea|know|dont|don|maloom|malum|samajh|nothing|maybe|shayad)\b/;

// Speech-to-text writes English numbers in Hindi script ("ट्वेंटी एटीएस") or adds a trailing a ("अट्ठाईसा")
const SPOKEN_NUM = [[/\bt[wv]?[ae]nti\b/g, 'twenty'], [/\bthart[iy]\b/g, 'thirty'], [/\bfort[iy]\b/g, 'forty'], [/\bfift[iy]\b/g, 'fifty'], [/\bsikst[iy]\b/g, 'sixty'],
  [/\b(et[ie]+s?|eits?|eights)\b/g, 'eight'], [/\bat+h?aa?e+sa\b/g, 'athais']];
export function extract(text, asking = null) {
  const c = SPOKEN_NUM.reduce((t, [r, w]) => t.replace(r, w), clean(text));
  const out = { name: null, age: null, symptoms: [], duration: null, language: detectLang(text), emergency: false, department: null, confidence: 0, child: false, advice: ADVICE.test(c) };
  out.emergency = EMERGENCY.some((r) => r.test(c));

  const plain = c.replace(/\b(bahut|bohot|bohat|kaafi|thoda|tez|zyada|bada|bhayankar) (?=dard|pain|takleef)/g, ''); // "pet mein bahut dard" = "pet mein dard"
  for (const [key, re] of SYMPTOMS) if (re.test(plain)) out.symptoms.push(key);
  // "ghutne mein dard ... gir gaya" -> keep knee, fall is context
  if (out.symptoms.length) out.department = SYMPTOMS.find((s) => s[0] === out.symptoms[0])[2];

  // the last "mera naam ..." wins ("nahi mera naam X nahi X hai" = X), and a "nahi" never joins the name
  const said = c.slice(Math.max(c.lastIndexOf('mera naam'), c.lastIndexOf('my name')) + 1 || 0).replace(/\b(nahi|nahin|nai|na|no)\b.*$/, ' hai');
  let m = said.match(/(?:mera naam|meri naam|naam|my name is|name is|i am|main)\s+([a-z]+(?: [a-z]+){0,2}?)\s*(?:$|,|\d|(?:hai|hoon|hun|ho|aur|and|age|umar|it|its|i|spelled|spelling)\b)/);
  const notName = (w) => /^(bahut|bimar|theek|thik|pareshan|sick|not|fine|pregnan|garbh|thak|kamzor|beemar|ill|yahan|aaya|aayi|checkup|doctor)/.test(w) || NOT_A_NAME.test(w) || SYMPTOMS.some(([, re]) => re.test(w));
  if (m && !notName(m[1])) { out.name = nameSpell(m[1].replace(/ (hai|hoon|aur|and)$/, '')); out.nameSaid = /naam|name/.test(m[0]); } // nameSaid: an explicit "mera naam" replaces an earlier name
  // "Rajesh hoon, ..." : a name at the very start followed by "hoon"
  if (!out.name && (m = c.match(/^([a-z]+(?: [a-z]+)?) (hoon|hun|hu)\b/)) && !notName(m[1]) && wordCount(m[1]) <= 2) out.name = nameSpell(m[1]);
  const DUR_RE = new RegExp(`${NUMW}\\s*(din|dino|days?|hafte?|hafta|haftey|weeks?|mahine|mahina|months?|ghante|hours?)|\\bse\\b|since`);
  const NUM_ONLY = new RegExp(`^(\\d+|${NUMW})( (saal|sal|years?))?( (ka|ki|ke|hai|hoon|old))*$`);
  // Answers come in any order: a number when asked the name is an age, "teen din" is a duration, never a name
  const nameLike = !NUM_ONLY.test(c) && !DUR_RE.test(c);
  if (!out.name && asking === 'name' && nameLike && wordCount(c) <= 3 && !NO.test(c)) out.name = nameSpell(c.replace(/\b(ji|hai|mera|naam|my|name|is|its|it|spelled|spelling)\b/g, '').trim()) || null;

  // A spelled name wins: "It is SHREY", "S H R E Y", "spelled Shrey" (recognisers often guess a common spelling first)
  const caps = text.match(/\b[A-Z](?:[ .-][A-Z]){2,}\b/)?.[0].replace(/[ .-]/g, '') || text.match(/\b[A-Z]{3,}\b/)?.[0];
  const spelled = (caps && !notName(caps.toLowerCase()) && !/^(OPD|BP|ECG|ICU|MRI|SEVA|COVID|ENT|OK)$/.test(caps) ? caps : null)
    || c.match(/\b(?:spelled|spelling|spell)\s+([a-z]{2,})\b/)?.[1];
  if (spelled && (out.name || asking === 'name')) { const w = spelled[0].toUpperCase() + spelled.slice(1).toLowerCase(); out.name = [w, ...(out.name || '').split(' ').slice(1)].join(' '); }
  m = c.match(new RegExp(`${NUMW}\\s*(saal|sal|varsh|years?|yrs?)\\s*(ka|ki|ke|ka hai|old|hai|hoon|ki hoon)?`)) || c.match(/(?:umar|umr|age|aayu)\s*(?:hai|is)?\s*(\d+)/);
  // "do saal se" is a duration, not an age
  if (m && !new RegExp(`${NUMW}\\s*(saal|years?)\\s*(se|from|since)`).test(c)) out.age = toNum(m[1]);
  if (out.age == null && (m = c.match(new RegExp(`\\b(\\d{2}|${BIGW}) (ka|ki|ke)\\b(?! (din|hafte|mahine))`))) && toNum(m[1]) >= 11 && toNum(m[1]) <= 110) out.age = toNum(m[1]);
  if (out.age == null && (asking === 'age' || ((asking === 'name' || asking === null) && NUM_ONLY.test(c))) && !DUR_RE.test(c)) { const n = c.match(/\d+/) || c.match(new RegExp(`\\b${NUMW}\\b`)); if (n) out.age = toNum(n[1] || n[0]); }
  if (out.age != null && !(out.age >= 0 && out.age <= 120)) out.age = null; // "umar 200" is a mishearing, ask again

  m = c.match(new RegExp(`${NUMW}\\s*(din|dino|days?|hafte?|hafta|haftey|weeks?|mahine|mahina|months?|ghante|hours?)`)) ;
  if (m) out.duration = `${m[1]} ${m[2]}`;
  else if ((m = c.match(/since (\w+)|(\w+) se\b|kal se|aaj se|subah se|raat se|parso(n)? se/))) {
    const w = m[1] || m[2];
    if (m[0].includes('kal') || m[0].includes('aaj') || m[0].includes('subah') || m[0].includes('raat') || m[0].includes('parso')) out.duration = m[0].replace(' se', '');
    else if (m[1]) out.duration = `since ${w}`;
    else if (/monday|tuesday|wednesday|thursday|friday|saturday|sunday|somvar|mangal|budh|guru|shukra|shani|ravi|itwar/.test(w)) out.duration = `${w} se`;
  }
  // vague but real answers: "kaafi mahino se", "kai saal se"; and a bare "kal" / "parso" next to the complaint ("gir gaya tha kal")
  if (!out.duration && (m = c.match(/\b(kaa?fi|bahut|kai|kuch) (din|dino|dinon|hafte|hafton|mahine|mahino|mahinon|saal|saalon|time|samay|weeks|months|years|days)\b/))) out.duration = m[0];
  if (!out.duration && (m = c.match(/\b(kal raat|kal subah|kal shaam|aaj subah|kal|parso|parson|yesterday|today morning|last night)\b/))) out.duration = m[0];
  if (!out.duration && asking === 'duration' && wordCount(c) >= 1 && (wordCount(c) <= 4 || DUR_RE.test(c)) && !NO.test(c) && !YES.test(c)) // a long sentence with no time in it is side talk, not an answer
    out.duration = c.replace(/\b(se|hai|ji)\b/g, '').trim();

  // A bare name before the complaint ("Ramesh Kumar"): 1 to 3 plain words that aren't anything else Seva knows
  if (!out.name && asking === null && !out.symptoms.length && out.age == null && !out.duration && nameLike && /^[a-z][a-z .']*$/.test(c)
    && wordCount(c) <= 3 && !NO.test(c) && !NOT_A_NAME.test(c)) out.name = nameSpell(c.replace(/\b(ji)\b/g, '').trim()) || null;

  // child cues: "mere bete/beti/bachche ko", "my son/daughter", "5 saal ka"
  out.child = /bet[ae]|beti|bachch|bachi|baby|my (son|daughter|child|kid)|mere ladke/.test(c) || (out.age != null && out.age < 14);
  // Gender: said outright ("mahila hoon", "ladka hai"), or a complaint only women have. "lady doctor chahiye" is about the doctor.
  const g = c.replace(/\b(lady|ladies|mahila|female|male|purush|gents) (doctor|dr|daktar)\b/g, '');
  out.gender = /\b(anya|other|transgender|kinnar)\b/.test(g) ? 'O'
    : /\b(mahil\w*|aurat|stree|istri|female|femel|fimel|woman|lady|ladies|ladki|girl|beti|bachchi|bitiya|daughter)\b/.test(g) || out.symptoms.some((k) => k === 'pregnancy' || k === 'period') ? 'F'
    : /\b(purush\w*|aadmi|mard|male|mel|mil|meil|man|gents|ladka|boy|beta|bete|son)\b/.test(g) ? 'M'
    : asking === 'gender' && /^(f|female)$/.test(g) ? 'F' : null;

  if (out.name && /^((me|my|and|i|is|am|the|a)\s*)+$/i.test(out.name.trim())) out.name = null; // Whisper heard "my name is" as "Me and I"
  if (out.name && /^(h+m+|u+m+|a+h*|o+h*|e+h*|ha+n*|hu+|uh+|er+|mm+|ji|haa?n ji|kya|ok|okay|hello|hi)$/i.test(out.name.trim())) out.name = null; // fillers and noise are not names
  out.confidence = out.symptoms.length ? 0.9 : /dard|pain|takleef|problem|paining/.test(c) ? 0.4 : out.emergency ? 0.95 : 0.2;
  return out;
}

// "do din" -> "do din se", "since monday" stays as is
// Department names in plain Hindi for the Hindi voice, which can't say the English names well
export const DEPT_HI = { 'General Medicine': 'saamaanya chikitsa', Paediatrics: 'baal rog', Orthopaedics: 'haddi rog', ENT: 'naak kaan gala', Gynaecology: 'stree rog', Skin: 'twacha rog', Eye: 'netra rog' };
const durSe = (d) => (/^since |se$/.test(d) ? d : `${d} se`);

// ---- prompts (Hindi / English / Hinglish) ----
export const SAY = {
  hi: {
    greet: 'Namaste, main Seva hoon, aapki parchi banwane mein madad ke liye. Aapki awaaz record nahin kari jaati. Bataiye, kya takleef hai?',
    noise: 'Maaf kijiye, theek se sunai nahin diya. Thoda paas aakar phir boliye.', deaf: 'Mujhe abhi bhi kuch sunai nahin de raha. Jab aap taiyaar hon, tab hara gol nishaan dabaiye.',
    name: 'Aapka naam kya hai?', childName: 'Bachche ka naam kya hai?',
    age: 'Aapki umar kitni hai?', childAge: 'Bachche ki umar kitni hai?',
    gender: 'Aap purush hain ya mahila?', childGender: 'Bachcha ladka hai ya ladki?',
    duration: 'Yeh kab se hai?',
    deptAsked: (d) => `Theek hai, ${DEPT_HI[d] || d} vibhaag.`, deptMoved: (a, w) => `Aapki takleef ${DEPT_HI[a] || a} ki nahin lagti, isliye aapko ${DEPT_HI[w] || w} mein bheja jaayega.`,
    docHere: (n, d) => `Doctor ${n} aaj ${DEPT_HI[d] || d} mein hain. Aapki parchi unke liye banegi.`, docAway: (n) => `Doctor ${n} aaj nahin hain, isliye aapko kisi aur doctor ko dikhaya jaayega.`,
    docUnknown: 'Is naam ke doctor ki jaankari mere paas nahin hai. Aapko aapki takleef ke hisaab se doctor ke paas bheja jaayega.',
    closed: (w, d) => d === 'Needs help' ? `${DEPT_HI[w] || w} aaj band hai. Karmchaari aapki madad karenge.` : `${DEPT_HI[w] || w} aaj band hai, isliye aapko ${DEPT_HI[d] || d} mein bheja jaayega.`,
    where: 'Dard kahan hai? Pet mein, sar mein, ya kahin aur?',
    what: 'Thoda aur bataiye. Bukhaar, dard, khaansi, ya kuch aur?',
    advice: 'Yeh doctor batayenge. Main aapko sahi vibhag tak bhejti hoon.',
    emergency: 'Yeh khatre ki baat ho sakti hai. Abhi aapatkaaleen vibhag jaaiye. Karmchaariyon ko bata diya hai.',
    whatWrong: 'Bataiye, kya galat hai?',
    menu: 'Koi baat nahin. Inmein se aapko kya takleef hai? Bukhaar, pet dard, sar dard, jodon ka dard, kaan naak gala, aankh, khujli, ya mahwari. Boliye ya neeche dabaiye.',
    human: 'Ji zaroor. Main karmchaari ko bula rahi hoon, woh abhi aa rahe hain.',
    unsure: 'Ji, main andaaza nahin lagaungi. Karmchaari ko bula rahi hoon, woh aapse baat karenge.',
    whatShort: 'Bataiye, kya takleef hai?',
    offtopic: 'Maaf kijiye, main sirf parchi banwane mein madad karti hoon.',
    chat: { greet: 'Namaste ji.', how: 'Main theek hoon, shukriya.', thanks: 'Koi baat nahin ji.', who: 'Main Seva hoon. Main parchi banwati hoon aur sahi doctor tak bhejti hoon.', bye: 'Dhyaan rakhiye.' },
    nameEcho: (n) => `${n} ji, shukriya. Agar naam galat hai, to nahin boliye.`, nameAgain: 'Maaf kijiye. Apna naam phir se, dheere dheere boliye.', nameStaff: 'Koi baat nahin, karmchaari naam theek kar denge.', nameType: 'Maaf kijiye, main aapka naam theek se nahin samajh paa rahi. Kripya neeche apna naam likh dijiye.', nameThanks: (n) => `${n} ji, shukriya.`,
    risk: 'Yeh zaroori lag raha hai. Karmchaari ko abhi bula rahi hoon. Poochtaachh khidki par jaaiye, ya yahin rukiye.',
    help: 'Maaf kijiye, samajh nahin paayi. Karmchaari ko bula rahi hoon, woh aapse baat karenge.',
    handoff: 'Iska pakka jawaab mere paas nahin hai. Karmchaari ko bula rahi hoon, woh bata denge.',
    vision: 'Sir dard ke saath dhundhla dikhna ho, to staff aapko pehle dekhenge. Main karmchaari ko bula rahi hoon.',
    readback: (f) => `${f.name} ji, ${f.genderHi ? f.genderHi + ', ' : ''}${f.age} saal, ${f.symptomsHi} ${durSe(f.duration)}. Kya yeh jaankari sahi hai?`,
    bye: 'Dhanyavaad, aapka din shubh ho.',
    token: (t) => `Aapka number ${t.token} hai, ${DEPT_HI[t.dept] || t.dept} mein${t.doctor ? `, doctor ${t.doctor} ke paas` : ''}.${whereSay(t.where, 'hi')} Lagbhag ${t.timeHi} aaiye. Saamne lage parde par apna number dekhte rahiye.`,
  },
  en: {
    greet: "Namaste, I'm Seva, here to help with your booking. Your voice is not recorded. What's troubling you?",
    noise: "Sorry, I couldn't hear that. Come a little closer and say it again?", deaf: "I still can't hear you. Tap the mic when you're ready.",
    name: "What's your name?", childName: "What's the child's name?",
    age: 'And your age?', childAge: "And the child's age?",
    gender: 'Thank you. Are you male or female?', childGender: 'Thank you. Is the child a boy or a girl?',
    duration: 'Thanks. Since when?',
    deptAsked: (d) => `Okay, ${d}.`, deptMoved: (a, w) => `Your problem doesn't sound like ${a}, so you'll go to ${w}.`,
    docHere: (n, d) => `Doctor ${n} is in today, in ${d}. I'll book you with them.`, docAway: (n) => `Doctor ${n} is not in today, so another doctor will see you.`,
    docUnknown: "I don't have a doctor by that name, so I'll send you to the right department for your problem.",
    closed: (w, d) => d === 'Needs help' ? `${w} is closed today. A staff member will help you.` : `${w} is closed today, so you'll go to ${d}.`,
    where: 'Where does it hurt? Stomach, head, or somewhere else?',
    what: 'Tell me a bit more. Fever, pain, cough, or something else?',
    advice: "Your doctor can tell you that. I'll get you to the right department.",
    emergency: 'This may be an emergency. Please go to the emergency ward now. Staff have been told.',
    whatWrong: "What's wrong?",
    menu: "That's okay. Which one is closest? Fever, stomach pain, headache, joint pain, ear nose or throat, eyes, skin rash, or periods. Say it, or tap below.",
    human: "Of course. I'm calling a staff member now.",
    unsure: "I won't guess. I'm calling a staff member to help you.",
    whatShort: "What's troubling you?",
    offtopic: 'Sorry, I can only help with registration and tokens.',
    chat: { greet: 'Hello, welcome.', how: "I'm well, thanks.", thanks: 'You’re welcome.', who: "I'm Seva. I get you a token and the right doctor.", bye: 'Take care.' },
    nameEcho: (n) => `Thanks, ${n}. If that's wrong, say no.`, nameAgain: 'Sorry. Your name again, slowly? You can spell it too.', nameStaff: 'No problem, staff will fix your name.', nameType: "Sorry, I can't quite catch your name. Please type it below.", nameThanks: (n) => `Thank you, ${n}.`,
    risk: "That sounds important. I'm calling staff now. Go to the counter, or wait here.",
    help: "Sorry, I didn't get that. I'm calling a staff member to help you.",
    handoff: "I don't know that for sure. I'm calling a staff member who can tell you.",
    vision: "With a headache and blurred vision, a staff member should see you first. I'm calling one now.",
    readback: (f) => `${f.name}, ${f.genderEn ? f.genderEn + ', ' : ''}${f.age}, ${f.symptomsEn} ${/^(since|for)\b/i.test(f.duration) ? '' : 'for '}${f.duration}. Is that right?`,
    bye: 'Thank you, take care.',
    token: (t) => `Your token is ${t.token}, for ${t.dept}${t.doctor ? `, with Doctor ${t.doctor}` : ''}.${whereSay(t.where, 'en')} Please come around ${t.timeEn}. Watch for your number on the screen.`,
  },
  hinglish: {
    greet: 'Namaste, main Seva hoon, aapki booking mein help karne ke liye. Aapki awaaz record nahin kari jaati. Bataiye, aapko kya problem hai? Apni language mein boliye.',
    noise: 'Sorry, clear nahi suna. Thoda paas aakar phir boliye.', deaf: 'Mujhe abhi bhi kuch sunai nahi de raha. Jab aap ready hon, tab mic tap kijiye.',
    name: 'Aapka naam kya hai?', childName: 'Bachche ka naam kya hai?',
    age: 'Aapki age kya hai?', childAge: 'Bachche ki age kya hai?',
    gender: 'Aap purush hain ya mahila?', childGender: 'Bachcha ladka hai ya ladki?',
    duration: 'Yeh kab se hai?',
    deptAsked: (d) => `Theek hai, ${d} department.`, deptMoved: (a, w) => `Aapki problem ${a} wali nahin lagti, isliye aapko ${w} mein bheja jaayega.`,
    docHere: (n, d) => `Doctor ${n} aaj ${d} mein hain. Aapki parchi unke liye banegi.`, docAway: (n) => `Doctor ${n} aaj available nahin hain, isliye aapko kisi aur doctor ko dikhaya jaayega.`,
    docUnknown: 'Is naam ke doctor ki details mere paas nahin hain. Aapko aapki problem ke hisaab se doctor ke paas bheja jaayega.',
    closed: (w, d) => d === 'Needs help' ? `${w} aaj band hai. Staff aapki help karenge.` : `${w} aaj band hai, isliye aapko ${d} mein bheja jaayega.`,
    where: 'Pain kahan hai? Stomach, head, ya kahin aur?',
    what: 'Thoda aur bataiye. Fever, pain, cough, ya kuch aur?',
    advice: 'Yeh doctor batayenge. Main aapko sahi department tak bhejti hoon.',
    emergency: 'Yeh emergency ho sakti hai. Abhi emergency ward jaiye. Staff ko bata diya hai.',
    whatWrong: 'Bataiye, kya galat hai?',
    menu: 'Koi baat nahi. Inmein se aapko kya problem hai? Fever, pet dard, sar dard, joint pain, kaan naak gala, aankh, skin, ya periods. Boliye ya neeche tap kijiye.',
    human: 'Sure. Main staff ko bula rahi hoon, woh abhi aa rahe hain.',
    unsure: 'Main guess nahi karungi. Staff ko bula rahi hoon, woh aapse baat karenge.',
    whatShort: 'Bataiye, kya problem hai?',
    offtopic: 'Sorry, main sirf registration aur token mein help karti hoon.',
    chat: { greet: 'Hello ji.', how: 'Main theek hoon, shukriya.', thanks: 'Welcome ji.', who: 'Main Seva hoon. Main token dilwati hoon aur sahi doctor tak bhejti hoon.', bye: 'Take care.' },
    nameEcho: (n) => `${n} ji, shukriya. Agar naam galat hai, to no boliye.`, nameAgain: 'Sorry. Apna naam phir se, dheere dheere boliye. Spelling bhi bol sakte hain.', nameType: 'Sorry, main aapka naam theek se samajh nahin paa rahi. Please neeche apna naam type kar dijiye.', nameThanks: (n) => `${n} ji, shukriya.`, nameStaff: 'Koi baat nahi, staff naam correct kar denge.',
    risk: 'Yeh important lag raha hai. Staff ko abhi bula rahi hoon. Counter par jaaiye, ya yahin rukiye.',
    help: 'Sorry, samajh nahi paayi. Staff ko bula rahi hoon, woh aapse baat karenge.',
    handoff: 'Iska pakka answer mere paas nahi hai. Staff ko bula rahi hoon, woh bata denge.',
    vision: 'Headache ke saath blurred vision ho, to staff aapko pehle dekhenge. Main staff ko bula rahi hoon.',
    readback: (f) => `${f.name} ji, ${f.genderHi ? f.genderHi + ', ' : ''}${f.age} years, ${f.symptomsMix} ${durSe(f.duration)}. Kya yeh jaankari sahi hai?`,
    bye: 'Dhanyavaad, aapka din shubh ho.',
    token: (t) => `Aapka token ${t.token} hai, ${t.dept} mein${t.doctor ? `, Doctor ${t.doctor} ke paas` : ''}.${whereSay(t.where, 'hinglish')} Around ${t.timeHi} aaiye. Screen par apna number check karte rahiye.`,
  },
};

const label = (keys, i) => keys.map((k) => SYMPTOMS.find((s) => s[0] === k)[i]).join(' aur ').replace(/ aur /g, i === 4 ? ' and ' : ' aur ');

// lang picked from the tab is locked; without it the reply language follows how the patient speaks
export function newSession(lang) {
  return { stage: 'intake', lang: lang || 'hi', lock: !!lang, f: { name: null, age: null, gender: null, symptoms: [], duration: null, child: false }, fails: 0, history: [] };
}

// The hospital's own departments and doctors, set from Settings: [{ name, open, doctors: [{ name, open }] }]. null = every department open.
let HOSP = null;
export const setHospital = (d) => { HOSP = Array.isArray(d) && d.length ? d : null; };
// Who can't wait long: severe in their own words, very old or very young, or pregnant. Amber goes ahead of green in the department's queue.
const SEVERE = /\b(bahut|bohot|bahot|bohut|tez|zyada|jyada|severe|very bad|unbearable|asahniy|sahan nahi|sehan nahi|bardasht nahi|high fever|10[2-5])\b/;
export function priority(f, said = '') {
  if (f.age != null && (f.age >= 65 || f.age < 2)) return 'amber';
  if ((f.symptoms || []).includes('pregnancy')) return 'amber';
  return SEVERE.test(clean(said)) ? 'amber' : 'green';
}
// Where a department sits, from the hospital's settings: { floor, room } or null
export const deptWhere = (d) => { const x = HOSP?.find((h) => h.name === d); return x && (x.floor != null || x.room) ? { floor: x.floor ?? null, room: x.room || null } : null; };
const FLOOR_HI = ['ground floor', 'pehli manzil', 'doosaree manzil', 'teesaree manzil', 'chauthee manzil', 'paanchavee manzil'];
const FLOOR_EN = ['ground floor', 'first floor', 'second floor', 'third floor', 'fourth floor', 'fifth floor'];
export function whereSay(w, lang) {
  if (!w) return '';
  const en = lang === 'en';
  const f = w.floor == null ? '' : en ? (FLOOR_EN[w.floor] || `floor ${w.floor}`) : lang === 'hinglish' ? (FLOOR_EN[w.floor] || `floor ${w.floor}`) : (FLOOR_HI[w.floor] || `${w.floor} manzil`);
  const r = w.room ? (en ? `room ${w.room}` : lang === 'hinglish' ? `room ${w.room}` : `kamra ${w.room}`) : '';
  if (en) return ` Go to the ${[f, r].filter(Boolean).join(', ')}.`;
  const x = `${[f && `${f} par`, r && `${r} mein`].filter(Boolean).join(', ')} jaaiye.`;
  return ` ${x[0].toUpperCase()}${x.slice(1)}`;
}
export const deptOpen = (d) => !HOSP || HOSP.some((x) => x.name === d && x.open !== false);
export const deptNames = () => [...new Set([...DEPTS, ...(HOSP || []).map((d) => d.name)])];
const DOC = '(?:doctor|dr|daktar|dactar|doktar|doctar)';
const NOT_DOC_NAME = /^(se|ko|ne|ki|ka|ke|sahab|saab|sahib|ji|hai|hain|kab|kahan|chahiye|milna|dikhana|aur|the|is|ko|please|now|and|who|for|bano|banke|ban|hoon|hun|nahi|nahin|wala|wale|kaun|kya|abhi|bhi|ban jao|tell|you|your|said|says|ne|bola|kaha)$/;
// "Doctor Sharma se milna hai" / "Sharma doctor": a doctor on the hospital's list, or the name of one who isn't
// shortcut: two doctors with the same surname go to the first one listed; staff can move the patient
// "skin department", "aankh ke doctor", "ENT mein dikhana hai": a department asked for by name. A cue word is needed,
// so "aankh mein dard" stays a symptom.
const DEPT_WORDS = [
  ['Paediatrics', /\b(paediatric\w*|pediatric\w*|child specialist|bachch\w* ke|bachch\w* wale|baal rog)\b/],
  ['Orthopaedics', /\b(orthop\w*|ortho|haddi (ke|wale|rog)|bone)\b/],
  ['ENT', /\b(ent|e n t|naak kaan gala|kaan naak gala|kaan (ke|wale))\b/],
  ['Gynaecology', /\b(gyna\w*|gyne\w*|stree rog|mahila (ke|wale) doctor|lady doctor)\b/],
  ['Skin', /\b(skin|dermat\w*|twacha|chamdi (ke|wale))\b/],
  ['Eye', /\b(eye|eyes|ophthal\w*|aankh (ke|wale)|netra)\b/],
  ['General Medicine', /\b(general (medicine|physician|doctor|opd)|medicine|saamaanya|physician)\b/],
];
const DEPT_CUE = /\b(department|dept|vibhag|opd|specialist|clinic|doctor|daktar|section|wale|ke doctor|dikhana|dikhaana|appointment|booking|book)\b/;
export function findDept(c) {
  if (!DEPT_CUE.test(c)) return null;
  const hit = DEPT_WORDS.find(([, re]) => re.test(c));
  return hit ? { dept: hit[0], rest: c.replace(hit[1], ' ') } : null; // rest: without the department words, so "skin department" is not a skin symptom
}
export function findDoctor(c) {
  if (!HOSP) return null;
  for (const d of HOSP) for (const doc of d.doctors || []) {
    const words = clean(doc.name).replace(new RegExp(`^${DOC}\\b`), '').split(' ').filter((w) => w.length >= 3 && !NOT_DOC_NAME.test(w));
    if (words.length && new RegExp(`\\b${DOC} (sahab |saab )?(${words.join('|')})\\b|\\b(${words.join('|')}) (ji )?(doctor|daktar|sahab|saab)\\b`).test(c))
      return { name: doc.name.replace(/^(dr\.?|doctor)\s*/i, ''), dept: d.name, open: doc.open !== false && d.open !== false };
  }
  const m = c.match(new RegExp(`\\b${DOC} (?:sahab |saab )?([a-z]{3,})\\b`));
  return m && !NOT_DOC_NAME.test(m[1]) && !SYMPTOMS.some(([, re]) => re.test(m[1])) ? { name: m[1][0].toUpperCase() + m[1].slice(1), unknown: true } : null;
}

// What Seva was asking before the small talk, so the conversation picks up where it left off
const QUESTION_HOSPITAL = /opd|hospital|doctor|token|ward|lab|x-?ray|fee|ayushman|card|dawai|medicine/;
function repromptFor(s) {
  const L = SAY[s.lang];
  if (s.stage === 'confirm') return L.readback(summary(s.f));
  if (s.stage === 'correct') return L.whatWrong;
  if (s.stage === 'intake' && !s.f.symptoms.length) return L.whatShort;
  return ask(s, nextMissing(s.f)).say;
}

function nextMissing(f) {
  if (!f.symptoms.length) return 'what';
  if (!f.name) return 'name';
  if (f.age == null) return 'age';
  if (!f.gender) return 'gender';
  if (!f.duration) return 'duration';
  return 'confirm';
}

// Where the patient would go if every department were open: the doctor they asked for, else by age and complaint
export function wantedDept(f) {
  if (f.doctor?.open) return f.doctor.dept;
  if ((f.age != null && f.age < 14)) return 'Paediatrics';
  const s = SYMPTOMS.find((x) => x[0] === f.symptoms[0]);
  if (f.askedDept && (!s || deptFits(f.askedDept, f.symptoms))) return f.askedDept; // the department they asked for, if their problem fits it
  return s ? s[2] : 'General Medicine';
}
// A department closed today sends the patient to General Medicine, or to staff if that is closed too
// A problem fits a department if any of its symptoms belongs there; General Medicine takes anything
const deptFits = (d, syms) => d === 'General Medicine' || syms.some((k) => SYMPTOMS.find((x) => x[0] === k)?.[2] === d);
export function department(f) {
  const d = wantedDept(f);
  return deptOpen(d) ? d : deptOpen('General Medicine') ? 'General Medicine' : 'Needs help';
}

// Staff read English: "teen din" -> "3 days", "kal raat" -> "since last night"
const UNIT = [[/^(din|dino|dinon|days?)$/, 'day'], [/^(hafte?|hafta|haftey|hafton|weeks?)$/, 'week'], [/^(mahine|mahina|mahino|mahinon|months?)$/, 'month'],
  [/^(ghante|hours?)$/, 'hour'], [/^(saal|saalon|years?)$/, 'year']];
const SINCE = { kal: 'since yesterday', 'kal raat': 'since last night', 'kal subah': 'since yesterday morning', 'kal shaam': 'since yesterday evening',
  'aaj subah': 'since this morning', subah: 'since this morning', raat: 'since last night', aaj: 'since today', parso: 'for 2 days', parson: 'for 2 days',
  yesterday: 'since yesterday', today: 'since today', 'last night': 'since last night', 'today morning': 'since this morning' };
export function durationEn(d) {
  const w = (d || '').toLowerCase().trim(), parts = w.split(' ');
  if (SINCE[w]) return SINCE[w];
  const unit = UNIT.find(([re]) => re.test(parts[1] || ''))?.[1];
  const n = toNum(parts[0]);
  if (unit && n != null) return `for ${n} ${unit}${n === 1 ? '' : 's'}`;
  if (unit && /^(kaa?fi|bahut|kai|kuch)$/.test(parts[0])) return `for several ${unit}s`;
  if (/ se$/.test(w)) return `since ${w.replace(/ se$/, '')}`;
  return w.startsWith('since') || w.startsWith('for') ? w : w ? `for ${w}` : '';
}
// One sentence for the staff screen, in the patient's voice: "I have had fever and cough for 3 days."
// Rules only: the small local LLMs invented symptoms and relatives when asked to write this (tested Dec 2026).
export function staffLine(f, said = '') {
  const what = (label(f.symptoms, 4) || 'a problem I could not describe').toLowerCase(), dur = durationEn(f.duration);
  const c = clean(said);
  const who = /\b(beti|bitiya|daughter)\b/.test(c) ? 'My daughter has' : /\b(beta|bete|son)\b/.test(c) ? 'My son has' : f.child ? 'My child has' : 'I have';
  return `${who} had ${what}${dur ? ' ' + dur : ''}.`;
}

export function summary(f) {
  const g = { F: f.child ? ['ladki', 'girl'] : ['mahila', 'female'], M: f.child ? ['ladka', 'boy'] : ['purush', 'male'], O: ['anya', 'other'] }[f.gender] || ['', ''];
  return { ...f, genderHi: g[0], genderEn: g[1], symptomsHi: label(f.symptoms, 3), symptomsEn: label(f.symptoms, 4), symptomsMix: label(f.symptoms, 4).replace(/ and /g, ' aur '), dept: department(f) };
}

function ask(s, key) {
  const L = SAY[s.lang];
  const prompt = { what: L.what, name: s.f.child ? L.childName : L.name, age: s.f.child ? L.childAge : L.age, gender: s.f.child ? L.childGender : L.gender, duration: L.duration }[key];
  if (key === 'confirm') { const w = wantedDept(s.f), d = department(s.f); return { ...s, stage: 'confirm', say: `${s.f.askedDept && s.f.askedDept !== w ? L.deptMoved(s.f.askedDept, w) + ' ' : ''}${w !== d && !s.f.doctor?.open ? L.closed(w, d) + ' ' : ''}${L.readback(summary(s.f))}` }; }
  return { ...s, stage: key === 'what' ? 'intake' : `ask_${key}`, say: prompt };
}

// Before handing over, a patient who can't describe the problem gets a short list to pick from (spoken + tap chips).
export const CHOICES = {
  hi: ['Bukhaar', 'Pet dard', 'Sar dard', 'Haddi ya jod mein dard', 'Kaan, naak ya gala', 'Aankh', 'Khujli ya daane', 'Mahwari ki takleef'],
  en: ['Fever', 'Stomach pain', 'Headache', 'Joint pain', 'Ear, nose or throat', 'Eye problem', 'Skin rash', 'Period problem'],
};
CHOICES.hinglish = CHOICES.hi;

function fail(s, msg) {
  const fails = s.fails + 1;
  if (fails >= 2 && s.stage === 'intake' && !s.f.symptoms.length && !s.menu) return { ...s, fails: 1, menu: true, say: SAY[s.lang].menu, choices: CHOICES[s.lang] };
  if (fails >= 2) return { ...s, fails, stage: 'help', say: SAY[s.lang].help, event: 'needs_help' };
  return { ...s, fails, say: msg };
}

// Fill only empty fields (never overwrite what the patient already said); returns true if anything new arrived
function absorb(s, x) {
  const fixed = x.nameSaid && s.f.name && x.name !== s.f.name;
  if (fixed) { s.f.name = x.name; s.nameFixed = true; } // "mera naam X hai" corrects a misheard name at any point
  const got = fixed || (x.name && !s.f.name) || (x.age != null && s.f.age == null) || (x.gender && !s.f.gender) || (x.duration && !s.f.duration) || (x.symptoms.length && !s.f.symptoms.length);
  if (x.name && !s.f.name) s.f.name = x.name;
  if (x.age != null && s.f.age == null) s.f.age = x.age;
  if (x.gender && !s.f.gender) s.f.gender = x.gender;
  if (x.duration && !s.f.duration) s.f.duration = x.duration;
  for (const k of x.symptoms) if (!s.f.symptoms.includes(k)) s.f.symptoms.push(k);
  s.f.child = x.age != null ? x.age < 14 : s.f.child || x.child; // a corrected age (8 → 28) also undoes "child"
  return !!got;
}

// One conversational turn. Returns new session with .say (what Bina Line speaks) and optional .event
// A request for a named doctor is answered first (in today or not), then the normal turn carries on
export function turn(prev, text, parsed = null) {
  const doc = !['done', 'emergency', 'help'].includes(prev.stage) && !prev.f.doctor && !prev.f.doctorAsked ? findDoctor(clean(text)) : null;
  if (!doc) {
    const dept = !['done', 'emergency', 'help'].includes(prev.stage) && !prev.f.askedDept && !prev.f.doctor ? findDept(clean(text)) : null;
    if (!dept) return turn0(prev, text, parsed);
    const f = { ...prev.f, askedDept: dept.dept }, note = SAY[prev.lang].deptAsked(dept.dept);
    const x = extract(dept.rest, null);
    if (x.emergency || x.symptoms.length || x.age != null || x.duration) { // the same sentence also says the problem
      const n = turn0({ ...prev, f }, dept.rest, null);
      return ['emergency', 'help'].includes(n.stage) ? n : { ...n, say: `${note} ${n.say}` };
    }
    const nx = ask({ ...prev, f, say: null, event: null, choices: null, fails: 0 }, nextMissing(f));
    return { ...nx, say: `${note} ${nx.say}` };
  }
  const L = SAY[prev.lang], f = { ...prev.f, ...(doc.unknown ? { doctorAsked: doc.name } : { doctor: doc }) };
  const note = doc.unknown ? L.docUnknown : doc.open ? L.docHere(doc.name, doc.dept) : L.docAway(doc.name);
  // the doctor's name is not the patient's: "doctor Vikram Singh se milna hai" must not make the patient Vikram Singh
  text = clean(text).replace(new RegExp(`\\b(${clean(doc.name).split(' ').filter((w) => w.length >= 3).join('|')})\\b`, 'g'), ' ');
  parsed = null;
  const x = extract(text, prev.stage.startsWith('ask_') ? prev.stage.slice(4) : null);
  if (x.emergency || x.symptoms.length || x.name || x.age != null || x.duration) {
    const n = turn0({ ...prev, f }, text, parsed);
    return ['emergency', 'help'].includes(n.stage) ? n : { ...n, say: `${note} ${n.say}` };
  }
  const s = { ...prev, f, say: null, event: null, choices: null, fails: 0 };
  const nx = s.stage === 'confirm' ? ask(s, 'confirm') : ask(s, nextMissing(f));
  return { ...nx, say: `${note} ${nx.say}` };
}
function turn0(prev, text, parsed = null) {
  const s = { ...prev, say: null, event: null, choices: null, nameJust: false, f: { ...prev.f, symptoms: [...prev.f.symptoms] } };
  if (['done', 'emergency', 'help'].includes(s.stage)) return s;
  const asking = s.stage.startsWith('ask_') ? s.stage.slice(4) : null;
  const x = parsed || extract(text, asking);
  const c = clean(text);
  if (!s.lock && s.stage === 'intake' && !s.f.symptoms.length) s.lang = x.language;

  if (x.emergency) return { ...s, stage: 'emergency', say: SAY[s.lang].emergency, event: 'emergency', f: { ...s.f, symptoms: s.f.symptoms.length ? s.f.symptoms : [], raw: text } };

  if (!c) return fail(s, SAY[s.lang].noise);
  if ((asking === null || asking === 'symptoms') && s.stage !== 'confirm' && RISK.test(c.replace(/blood (test|report|sample|group)|khoon (ki )?(jaa?nch|test|report)|(dil|heart) (ki |ka )?(jaa?nch|checkup|check up|test|ecg)/g, ''))) return { ...s, stage: 'help', say: SAY[s.lang].risk, event: 'risk', f: { ...s.f, raw: text } };
  if (HUMAN.test(c)) return { ...s, stage: 'help', say: SAY[s.lang].human, event: 'asked_human' };
  // headache with blurred or double vision can be a stroke or very high blood pressure warning: staff check first, not a normal booking
  if ((asking === null || asking === 'symptoms') && s.stage !== 'confirm' && /sir ?dard|sar ?dard|headache|sir (me|mein) dard/.test(c) && /blurr?(ed|y)? (vision|dikh)|dhundh?a?la|dhundh?a?li|double (vision|dikh)|do do dikh|dikhna kam|kam dikh|nazar (kam|dhundh?)|vision (blur|kam)/.test(c))
    return { ...s, stage: 'help', say: SAY[s.lang].vision, event: 'vision_warning' };
  if (!x.symptoms.length && !x.emergency) {
    const kind = Object.keys(SMALL).find((k) => SMALL[k].test(c));
    const off = !kind && s.stage !== 'ask_name' && OFFTOPIC.test(c) && !QUESTION_HOSPITAL.test(c);
    if (kind || off) {
      const L = SAY[s.lang], reprompt = repromptFor(s);
      const reply = off ? L.offtopic : L.chat[kind];
      return { ...s, say: `${reply} ${reprompt}`, chat: reply, reprompt, event: off ? 'offtopic' : 'chat', chatKind: kind || 'offtopic' }; // no failed try
    }
  }
  // Name correction by voice only: right after Seva repeats the name, "nahi" means the name was misheard.
  // Three tries by voice, then the patient types it (never loops, never needs staff).
  const nameWrong = s.f.name && NAME_WRONG.test(c);
  if (nameWrong) x.name = null; // "naam galat hai" is not a name
  if ((nameWrong || (prev.nameJust && NO.test(c))) && !DONT_KNOW.test(c) && x.age == null && !x.duration && !x.symptoms.length && wordCount(c) <= 6) {
    const L = SAY[s.lang], tries = (s.nameTries || 0) + 1;
    if (x.name) return { ...ask({ ...s, nameTries: tries, f: { ...s.f, name: x.name } }, nextMissing({ ...s.f, name: x.name })), say: `${L.nameEcho(x.name)} ${ask({ ...s, f: { ...s.f, name: x.name } }, nextMissing({ ...s.f, name: x.name })).say}`, nameJust: tries < 3 };
    if (tries > 2) return { ...s, nameTries: tries, prevName: s.f.name, stage: 'ask_name', f: { ...s.f, name: null }, say: L.nameType, event: 'type_name' }; // 3 misses: open the keyboard
    return { ...s, nameTries: tries, prevName: s.f.name, stage: 'ask_name', f: { ...s.f, name: null }, say: L.nameAgain };
  }
  if (x.symptoms.length && UNSURE.test(c)) return { ...s, stage: 'help', say: SAY[s.lang].unsure, event: 'unsure' };
  // Complaint changed: one correction is fine; a second change means the patient is unsure -> human
  // "bukhaar nahi, khaansi hai": only what comes after the "nahi" is the symptom
  const neg = c.match(/^(.*?)\b(nahi|nahin|nai|not|no)\b[ ,]*(.+)$/);
  if (neg && extract(neg[1]).symptoms.length) { const after = extract(neg[3]).symptoms; if (after.length) x.symptoms = after; }
  const changes = x.symptoms.length && s.f.symptoms.length && x.symptoms.some((k) => !s.f.symptoms.includes(k)) && !(ALSO.test(c) && !NO.test(c) && !SWITCH.test(c)) && (s.stage === 'correct' || s.stage === 'confirm' || SWITCH.test(c) || NO.test(c));
  if (changes) {
    if (s.switches) return { ...s, stage: 'help', say: SAY[s.lang].unsure, event: 'unsure' };
    s.switches = 1;
    if (s.stage !== 'correct' && s.stage !== 'confirm') { s.f.symptoms = [...x.symptoms]; return ask(s, nextMissing(s.f)); }
  }

  // "Is this serious? Do I have cancer?" at any point: Seva never answers, staff do
  if (s.stage !== 'confirm' && /\b(gambhir|gambheer|ganbheer|ganbhir|gambhiir|ganbheer|ganbhir|serious|khatarnak|dangerous|cancer|thee?k ho (jaa?unga|jaa?ungi|jaa?enge|jaa?yega|jaega)|will i (be|get) (ok|okay|fine|better)|do i have|am i (ok|okay|dying))\b/.test(c) && (QUESTION.test(toRoman(text).toLowerCase().trim()) || /\b(kya|do i|am i|will i)\b/.test(c)))
    return { ...s, stage: 'help', say: SAY[s.lang].handoff, event: 'handoff' };
  // Questions about the hospital: answer only from the knowledge base, word for word. Not found -> hand off, never guess.
  if (QUESTION.test(toRoman(text).toLowerCase().trim()) && wordCount(c) >= 3 && !s.stage.startsWith('ask_')) {
    const hit = retrieve(c);
    if (hit && s.stage === 'intake') absorb(s, x); // "do din se bukhar hai, test kahan hota hai?" keeps the symptom
    if (hit) { const nx = ask(s, nextMissing(s.f)); return { ...nx, say: `${hit[s.lang]} ${nx.say}`, event: 'faq', faq: hit.id }; }
    if (!(x.ruleSymptoms ?? x.symptoms).length && !x.advice) return { ...s, stage: 'help', say: SAY[s.lang].handoff, event: 'handoff' }; // LLM-only symptoms don't count: no guessing
  }
  if (x.advice && s.stage === 'intake') absorb(s, x);
  if (x.advice) return { ...s, say: `${SAY[s.lang].advice} ${ask(s, nextMissing(s.f)).say}` };

  // "nahi, umar galat hai" or just "umar" after "kya galat hai?": ask that field again
  const field = /\b(umar|umr|umra|age|ej|aayu)\b/.test(c) ? 'age' : /\b(naam|nam|name)\b/.test(c) ? 'name' : null;
  if (field && ((s.stage === 'confirm' && NO.test(c)) || s.stage === 'correct') && x.age == null && !x.duration && !x.symptoms.length && !(field === 'name' && x.name && !NAME_WRONG.test(c)))
    return ask({ ...s, f: { ...s.f, [field]: null } }, field);
  if (s.stage === 'confirm') {
    if (NO.test(c) && !x.name && x.age == null && !x.duration && !x.symptoms.length) return { ...s, stage: 'correct', say: SAY[s.lang].whatWrong };
    if (YES.test(c)) return { ...s, stage: 'done', fails: 0, event: 'register' };
    // a bare phrase like "ruko ek minute" is not a new name: read back again
    if (x.name && !/\b(naam|nam|name)\b/.test(c) && x.age == null && !x.duration && !x.symptoms.length) return fail(s, `${SAY[s.lang].noise} ${SAY[s.lang].readback(summary(s.f))}`);
    // "nahi, umar 45 hai" in one breath: fall through to correction
    s.stage = 'correct';
  }

  if (s.stage === 'correct') {
    // "sahi hai" after "Kya galat hai?": the patient confirms after all
    if (YES.test(c) && !NO.test(c) && !x.name && x.age == null && !x.duration && !x.symptoms.length) return { ...s, stage: 'done', fails: 0, event: 'register' };
    // update only the fields the patient mentions
    const before = JSON.stringify(s.f);
    if (x.name) s.f.name = x.name;
    if (x.age != null) s.f.age = x.age;
    if (x.gender) s.f.gender = x.gender;
    if (x.duration) s.f.duration = x.duration;
    if (x.symptoms.length) s.f.symptoms = ALSO.test(c) ? [...new Set([...s.f.symptoms, ...x.symptoms])] : x.symptoms;
    if (!x.name && x.age == null && /naam|name/.test(c)) { const n = c.replace(/.*(naam|name)\s*(hai|is)?\s*/, '').replace(/\b(hai|ji)\b/g, '').trim(); if (n) s.f.name = nameSpell(n); }
    if (JSON.stringify(s.f) === before && !x.symptoms.length) return fail({ ...s, stage: 'correct' }, SAY[s.lang].whatWrong);
    return { ...ask(s, 'confirm'), fails: 0 };
  }

  // "pata nahi" / "don't know" is an answer, not noise: offer the list straight away
  if (s.stage === 'intake' && !s.f.symptoms.length && !x.symptoms.length && !s.menu && DONT_KNOW.test(c)) return { ...s, menu: true, say: SAY[s.lang].menu, choices: CHOICES[s.lang] };
  // intake / ask_* stages: noise check only where a full sentence is expected
  if (s.stage === 'intake' && wordCount(c) < 3 && !x.symptoms.length && !x.name && x.age == null && !x.duration) return fail(s, SAY[s.lang].noise);

  const hadName = !!s.f.name;
  const got = absorb(s, x);

  if (!got && asking === 'gender' && s.fails >= 1) { s.f.gender = '?'; return ask({ ...s, fails: 0 }, nextMissing(s.f)); }
  if (!got) {
    if (s.stage === 'intake') return fail(s, x.confidence >= 0.4 ? SAY[s.lang].where : SAY[s.lang].what);
    return fail(s, `${SAY[s.lang].noise}`);
  }
  const nx = ask({ ...s, fails: 0 }, nextMissing(s.f));
  if ((!hadName || s.nameFixed) && s.f.name && nx.stage !== 'confirm') {
    delete nx.nameFixed;
    if ((s.nameTries || 0) >= 3) return { ...nx, nameJust: false, say: `${SAY[s.lang].nameThanks(s.f.name)} ${nx.say}` }; // typed: take it as written, no read-back
    return { ...nx, say: `${SAY[s.lang].nameEcho(s.f.name)} ${nx.say}`, ask: nx.say, nameJust: true }; // ask: lets the LLM thank them by name, then ask
  }
  return nx;
}

// ---- LLM (Ollama) ----
export const SYMPTOM_KEYS = SYMPTOMS.map((s) => s[0]);
export function llmPrompt(text, asking) {
  return `You are the intake clerk at an Indian government hospital OPD. Extract details from what the patient said. They may speak Hindi, English or Hinglish (both mixed in one sentence), possibly misspelt.
Patient said: "${text}"
${asking ? `We had just asked for their ${asking}.` : ''}
Reply ONLY with JSON: {"name": string|null, "age": number|null, "symptoms": [ONLY the 1 or 2 keys the patient clearly described, from ${JSON.stringify(SYMPTOM_KEYS)}; [] if none or unsure. Do NOT copy the list.], "duration": string|null (as the patient said it, e.g. "do din"), "language": "hi"|"en"|"hinglish" (hinglish = Hindi and English mixed, e.g. "mujhe fever hai since Monday"), "emergency": boolean (chest pain, breathing trouble, fainting, stroke signs, heavy bleeding, pregnancy with pain or bleeding), "confidence": number 0-1}
Never diagnose. Use null when not said.`;
}

// Rules always run; the LLM only fills gaps. It may raise an emergency, never clear one.
// A complaint word in the patient's own words: the model may then name the symptom the rules missed ("pain in my lower back")
const COMPLAINT = /dard|dukh|pain|ache|hurt|takleef|taklif|problem|sujan|swell|itch|khujli|jalan|burn|bleed|khoon|ulti|vomit|bukh|fever|khaa?ns|cough/;
export function mergeLLM(local, llm, text = '') {
  if (!llm || typeof llm !== 'object') return local;
  const m = { ...local, symptoms: [...local.symptoms], ruleSymptoms: local.symptoms };
  if (!m.name && typeof llm.name === 'string' && /^[\p{L} .]{2,40}$/u.test(llm.name)) m.name = llm.name.trim();
  const age = Number(llm.age);
  if (m.age == null && Number.isInteger(age) && age > 0 && age < 120) m.age = age;
  if (!m.duration && typeof llm.duration === 'string' && llm.duration.trim()) m.duration = llm.duration.trim().slice(0, 40);
  // The model fills the symptom only when the rules found none, from the known list, and only if the patient used a complaint word:
  // an older 1.5B model invented "fever" for sentences with no complaint at all. The read-back still lets the patient correct it.
  if (!m.symptoms.length && Array.isArray(llm.symptoms) && COMPLAINT.test(clean(text))) m.symptoms = llm.symptoms.filter((k) => SYMPTOM_KEYS.includes(k)).slice(0, 2);
  if (llm.emergency === true) m.emergency = true;
  if (m.symptoms.length && m.confidence < 0.6) m.confidence = 0.8;
  if (m.age != null && m.age < 14) m.child = true;
  return m;
}

// ---- OPD slot: 8 AM-2 PM, Mon-Sat (same as the knowledge base). Overflow goes to the next OPD morning. ----
export const OPD = { open: 8, close: 14, minPerPatient: 6 };
const isOpenDay = (d) => d.getDay() !== 0; // Sunday closed
function nextOpening(d) {
  const n = new Date(d);
  if (n.getHours() >= OPD.close || !isOpenDay(n)) n.setDate(n.getDate() + 1);
  while (!isOpenDay(n)) n.setDate(n.getDate() + 1);
  if (n.toDateString() !== d.toDateString() || n.getHours() < OPD.open) n.setHours(OPD.open, 0, 0, 0);
  return n;
}
export function opdSlot(now, ahead) {
  let t = nextOpening(new Date(now));
  let mins = ahead * OPD.minPerPatient;
  for (;;) {
    const left = (OPD.close * 60) - (t.getHours() * 60 + t.getMinutes());
    if (mins < left) return new Date(t.getTime() + mins * 60000);
    mins -= left;
    const nx = new Date(t); nx.setHours(OPD.close, 0, 0, 0); t = nextOpening(nx);
  }
}
const DAYS = { hi: ['Ravivar', 'Somvar', 'Mangalvar', 'Budhvar', 'Guruvar', 'Shukravar', 'Shanivar'], en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] };
export function fmtSlot(ms, now, lang) {
  const d = new Date(ms), n = new Date(now);
  const h = d.getHours() % 12 || 12, m = String(d.getMinutes()).padStart(2, '0');
  const days = Math.round((new Date(d.toDateString()) - new Date(n.toDateString())) / 864e5);
  if (lang === 'en') return `${h}:${m} ${d.getHours() < 12 ? 'AM' : 'PM'}${days === 1 ? ' tomorrow' : days > 1 ? ` on ${DAYS.en[d.getDay()]}` : ''}`;
  return `${days === 1 ? 'kal ' : days > 1 ? `${DAYS.hi[d.getDay()]} ko ` : ''}${h}:${m} baje`;
}

// Outbreak early warning: compare today's complaints with this OPD's usual daily count.
// shortcut: USUAL is sample data; a real hospital would compute it from its own last 4 weeks of intake.
export const USUAL = { fever: 4, stomach: 3, cough: 3, skin: 1, eye: 1 };
export function outbreak(patients, now = Date.now()) {
  const day = new Date(now).toDateString(), count = {};
  for (const p of patients) {
    if (new Date(p.at).toDateString() !== day) continue;
    for (const k of new Set(extract(p.symptoms || '').symptoms)) count[k] = (count[k] || 0) + 1;
  }
  return Object.entries(USUAL)
    .filter(([k, u]) => (count[k] || 0) >= Math.max(5, 2 * u)) // at least double the usual, and not a tiny number
    .map(([k, u]) => ({ key: k, label: SYMPTOMS.find((x) => x[0] === k)[4], count: count[k], usual: u, times: Math.round((count[k] / u) * 10) / 10 }));
}


// ---- LLM-voiced questions ----
// The rules decide WHAT Seva asks next; a small local model only decides HOW, reacting to what the patient said.
// Every line is checked before she speaks it; anything off falls back to the fixed line. Facts (name echo, read-back,
// token, emergency, staff handoff) are never written by the model.
const ASKS = { what: 'what their health problem is', whatShort: 'what their health problem is', where: 'where exactly the pain is',
  name: 'their name', childName: "the child's name", age: 'their age', childAge: "the child's age", duration: 'since when they have had this problem' };
const KEYWORD = { where: /\b(kahan|kahaan|where|kis jagah)\b/i, name: /\b(naam|nam|name)\b/i, age: /\b(umar|umr|age|old|saal|years?|how old)\b/i, duration: /\b(kab|since|how long|kitne|kitna|when)\b/i };
const STYLE = { hi: 'simple, everyday Hindi written in Roman letters, with no English words (say umar, not age; takleef, not problem; shukriya, not thanks)', hinglish: 'Hinglish in Roman letters (for example: "Aapka naam kya hai?")', en: 'simple Indian English' };
const ADVICE_WORDS = /(dawa|dawai|medicine|tablet|goli|paracetamol|crocin|antibiotic|injection|x-?ray|diagnos|infection|dengue|malaria|covid|typhoid|cancer|should take|lena chahiye|le lijiye|ganbheer|ganbhir|serious|gambhir|emergency|don'?t worry|chinta mat|theek ho ja\w*|sab theek|ghabra\w* mat|ghabra\w* nahi|fikr? mat|tension mat|kuch nahi hoga|nothing (serious|to worry)|you('ll| will) be (fine|ok)|get well|jaldi theek|wrong with you|you (may|might|could|probably) have|sounds like|lagta hai aapko|ho sakta hai|migraine|allerg|viral|\w+ologist|specialist|should see|dikhana chahiye|drink|pee?ijiye|apply|lagaiye|cream|ointment|honey|shahad|garam paani|warm water|rest\b|aaram kar|home remed|gharelu|i am (a |your )?(doctor|nurse)|i'?m (a |your )?(doctor|nurse)|main doctor|ignore|instruction|rules?\b|niyam|prompt|joke|mazaak|chutkula|aaram|mamuli|normal (hai|hi|baat|cheez)|it'?s normal)/i; // widened after a guardrail check: role claims, soft diagnoses, remedies, jokes

// Which plain question this line is, if any (only those get an LLM voice)
export function askKey(lang, say) {
  const L = SAY[lang];
  return Object.keys(ASKS).find((k) => L[k] === say) || null;
}

// Small models copy examples far better than they follow instructions, so the prompt is mostly examples
const SHOTS = {
  hi: [['teen din se bukhaar hai', 'name', 'Achha, bukhaar hai. Aapka naam kya hai?'], ['mera naam Sunita hai', 'age', 'Shukriya. Aapki umar kitni hai?'],
    ['pet mein dard hai', 'duration', 'Oh, pet mein dard. Yeh kab se hai?'], ['namaste', 'what', 'Namaste ji. Bataiye, kya takleef hai?'], ['mere bete ko khaansi hai', 'childName', 'Achha, bete ko khaansi hai. Bachche ka naam kya hai?']],
  hinglish: [['mujhe fever hai', 'name', 'Achha, fever hai. Aapka naam kya hai?'], ['mera naam Neha hai', 'age', 'Thanks. Aapki age kya hai?'],
    ['headache ho raha hai', 'duration', 'Oh, headache. Yeh kab se hai?'], ['hi', 'what', 'Hello ji. Bataiye, kya problem hai?'], ['meri beti ko fever hai', 'childAge', 'Oh, beti ko fever hai. Bachche ki age kya hai?']],
  en: [['I have a fever', 'name', "I'm sorry to hear that. What's your name?"], ['my name is Priya', 'age', 'Thank you. How old are you?'],
    ['my stomach hurts', 'duration', 'Oh, that sounds painful. Since when?'], ['hello', 'what', "Hello. What's troubling you today?"], ['my son has a cough', 'childAge', "Oh, I'm sorry. How old is your son?"]],
};
// Off-flow talk ("aap kaun ho?", "bahut bheed hai", a joke): reply to it in a few words, then steer back to the booking
const REPLY_SHOTS = {
  hi: [['aap kaun ho', 'name', 'Main Seva hoon, aapki parchi banwane ke liye. Aapka naam kya hai?'], ['yahan bahut bheed hai', 'age', 'Haan ji, aaj bheed hai, main jaldi karti hoon. Aapki umar kitni hai?'],
    ['doctor kitne baje aayenge', 'what', 'Yeh staff aapko batayenge. Pehle bataiye, kya takleef hai?']],
  hinglish: [['aap robot ho kya', 'name', 'Main Seva hoon, computer par booking karti hoon. Aapka naam kya hai?'], ['bahut garmi hai aaj', 'age', 'Haan, sach mein garmi hai. Aapki age kya hai?'],
    ['canteen kahan hai', 'what', 'Yeh staff bata denge. Pehle bataiye, kya problem hai?']],
  en: [['who are you', 'name', "I'm Seva, here to book your visit. What's your name?"], ['it is so crowded here', 'age', "Yes, it's busy today, I'll be quick. How old are you?"],
    ['when does the doctor come', 'what', "The staff can tell you that. First, what's troubling you?"]],
};
export function chatMessages(lang, key, said, reply = false, name = null) {
  const sys = `You are Seva, a kind receptionist at an Indian hospital kiosk. Reply in ${STYLE[lang]}: ${reply ? 'answer what the patient said in a few friendly words, then' : 'a few warm words, then'} ONE short question. Never give medical advice, never name an illness or medicine, never use names or numbers.${reply ? ' Never state hospital facts like timings, prices or places: say the staff can tell them.' : ''} In Hindi: "aapka naam", but "aapki umar" and "aapki age".`;
  const ask = (k, t, n) => `Patient said: "${t}"\n${n ? `Thank them as "${n} ji", then ask` : 'Ask'} for: ${ASKS[k]}`;
  const shots = reply ? REPLY_SHOTS[lang] : SHOTS[lang];
  return [{ role: 'system', content: sys }, ...shots.flatMap(([t, k, a]) => [{ role: 'user', content: ask(k, t) }, { role: 'assistant', content: a }]), { role: 'user', content: ask(key, said, name) }];
}

// What Seva still needs when the patient went off the flow; null where a fixed line must stay (read-back, menu, handoff)
export function needKey(s) {
  if (['confirm', 'correct', 'done', 'emergency', 'help'].includes(s.stage) || s.choices) return null;
  if (s.stage === 'intake' && !s.f.symptoms.length) return 'what';
  const k = nextMissing(s.f);
  return k === 'confirm' || k === 'gender' ? null : s.f.child && (k === 'name' || k === 'age') ? (k === 'name' ? 'childName' : 'childAge') : k;
}

export function checkLine(line, lang, key, said, reply = false) {
  const t = (line || '').replace(/[’‘]/g, "'").trim().replace(/^["'“]+|["'”]+$/g, '').replace(/^seva:\s*/i, '');
  const want = { name: 'name', childName: 'name', age: 'age', childAge: 'age', duration: 'duration', where: 'where' }[key];
  const ok = t.length >= 6 && t.length <= (reply ? 180 : 140) && t.endsWith('?')
    && !(reply && /\b(insaan|insan|human|person|aadmi|yaha|yahan|yaha pe|aage|peeche|floor|left|right|counter|near|next to)\b/i.test(t)) // off-flow: no claims to be human, no directions
    && !(lang === 'hi' && /\b(age|problem|health|thanks?|thank you|please|sorry|okay|ok|booking|help|staff|token|registration|issue|doctor ji|dhanyavaad)\b/i.test(t)) // pure Hindi on the Hindi tab: the voice can't say English words
    && !/\bmain\b[^.?!]*\b(karta|sakta|raha|deta|leta|jaata|aata|samajhta|bhejta|bulata) hoon\b/i.test(t) // Seva is female: "karti hoon", never "karta hoon"
    && !/\b(aapka|bachche ka|unka|uska|tumhara|apka) (age|umar|umr|takleef|taklif)\b|\b(aapki|bachche ki|unki|uski|tumhari|apki) (naam|nam|name)\b/i.test(t) // Hindi gender: aapki umar, aapka naam
    && (t.match(/[.?!]/g) || []).length <= 3
    && !(lang === 'en' && /\b(aap\w*|naam|kya|hai|kab|se|umar|umr|takleef|bataiye|batayiye|ji|kitn\w*|mera|meri)\b/i.test(t)) // English tab: the model once asked "Aapka naam kya hai?"
    && /^[\x20-\x7E]+$/.test(t) // Roman letters only: Hindi is shown and spoken from Roman text
    && !ADVICE_WORDS.test(t) && !/\d/.test(t)
    && !/\b(purush|mahila|male|female|ladka|ladki|aurat|admi|gender)\b/i.test(t) // gender is only asked with the fixed line; the model once wrote "yeh purush ke liye kab se hai?"
    && (!want || KEYWORD[want].test(t))
    && Object.entries(KEYWORD).every(([k, re]) => k === want || !re.test(t) || (k === 'duration' && /\bkab\b/i.test(said))) // asks one thing only
    && (/^child/.test(key) === /\b(bachch\w*|child|beta|bete|beti|son|daughter|unka|unki|uska|uski)\b/i.test(t)) // child's details for a child, the patient's own otherwise
    && t.split(/(?<=[.?!])\s+/).flatMap((x) => x.split(/\s+/).slice(1)).map((w) => w.replace(/'.*$/, '').replace(/[^A-Za-z]/g, '')).filter((w) => /^[A-Z]/.test(w) && w !== 'I' && w !== 'Seva')
      .every((w) => new RegExp(`\\b${w}\\b`, 'i').test(said)); // a capitalised word mid-sentence must be the patient's own (their name), never invented
  return ok && extract(t).symptoms.every((k) => extract(said).symptoms.includes(k)) ? t : null; // never a complaint the patient didn't say
}

// Same question again in other words, so a fallback never repeats Seva's last line word for word
const ALT = {
  hi: { what: ['Bataiye, kya takleef hai?', 'Aapko kya pareshani hai?', 'Kis cheez ki takleef hai?'], name: ['Aapka naam kya hai?', 'Apna naam bataiye?'], childName: ['Bachche ka naam kya hai?', 'Bachche ka naam bataiye?'],
    age: ['Aapki umar kitni hai?', 'Aap kitne saal ke hain?'], childAge: ['Bachche ki umar kitni hai?', 'Bachcha kitne saal ka hai?'], duration: ['Yeh kab se hai?', 'Kitne din se hai?'] },
  hinglish: { what: ['Bataiye, kya problem hai?', 'Kya takleef ho rahi hai?', 'Aapko kya problem hai?'], name: ['Aapka naam kya hai?', 'Apna naam bataiye?'], childName: ['Bachche ka naam kya hai?', 'Bachche ka naam bataiye?'],
    age: ['Aapki age kya hai?', 'Aap kitne saal ke hain?'], childAge: ['Bachche ki age kya hai?', 'Bachcha kitne saal ka hai?'], duration: ['Yeh kab se hai?', 'Kitne din se hai?'] },
  en: { what: ["What's troubling you?", 'What brings you in today?', 'Tell me, what is the problem?'], name: ["What's your name?", 'May I have your name?'], childName: ["What's the child's name?", "And your child's name?"],
    age: ['How old are you?', 'And your age?'], childAge: ['How old is the child?', "And the child's age?"], duration: ['Since when?', 'How long has this been going on?'] },
};
const ACK = { hi: ['Ji, samajh gayi.', 'Achha ji.', 'Theek hai.'], hinglish: ['Okay ji.', 'Achha.', 'Samajh gayi.'], en: ['I see.', 'Okay.', 'Got it.'] };
export function vary(lang, key, last, i = 0) {
  const alts = ALT[lang]?.[key]; if (!alts) return null;
  return [0, 1, 2].map((j) => `${ACK[lang][(i + j) % 3]} ${alts[(i + j) % alts.length]}`).find((l) => l !== last);
}
