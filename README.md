# Bina Line: speak your problem, get a token, skip the line

Built for the [Wispr Flow](https://wisprflow.ai) voice-first hackathon (Round 2, healthcare access theme).

Seva is Bina Line's voice receptionist, the front desk for walk-in patients at Indian hospitals and clinics. A patient says what's wrong in Hindi, English or Hinglish. Seva checks for emergency signs first, asks only for what's missing, reads the details back, sends the patient to the right department and gives them a token and a time. Nobody fills in a form, installs an app or stands at the counter ("bina line" means "without a line").

Demo video (3 minutes): [youtu.be/jdy2ykBI3KU](https://youtu.be/jdy2ykBI3KU) · 25-second showcase: [docs/Bina_Line_Showcase.mp4](docs/Bina_Line_Showcase.mp4) · Pitch deck: [docs/Bina_Line_Pitch_Deck.pdf](docs/Bina_Line_Pitch_Deck.pdf) · Run it with `docker compose up`, no API keys

## See every screen

Screenshots of the real app (sample names, no real patients). Captured on 8 Dec 2026.

### The patient kiosk

| Start | Seva greets the patient | A booking in Hindi | The token |
|---|---|---|---|
| <img src="docs/screens/04-kiosk-welcome.png" alt="Kiosk start screen with a big mic button" width="200"> | <img src="docs/screens/05-kiosk-greeting.png" alt="Seva greets the patient and listens" width="200"> | <img src="docs/screens/06-kiosk-hindi.png" alt="A Hindi conversation: complaint, name, age, how long, read-back" width="200"> | <img src="docs/screens/07-kiosk-token.png" alt="Token 42 for Orthopaedics with the time to come" width="200"> |

The patient says *"main gir gaya tha, ghutne mein bahut dard hai"* (I fell, my knee hurts a lot). Seva asks only for what's missing (name, age, since when), reads it back with *"क्या यह जानकारी सही है?"*, and gives token 42 for हड्डी रोग (Orthopaedics) with a time to come. On the Hindi tab she uses Hindi words throughout. The language can be switched to English or Hinglish at the top.

### Emergencies

| Hindi | English |
|---|---|
| <img src="docs/screens/08-emergency-hindi.png" alt="Red emergency screen in Hindi" width="300"> | <img src="docs/screens/09-emergency-english.png" alt="Red emergency screen in English" width="300"> |

Seva checks for emergency signs before anything else. Chest pain with sweating, can't breathe, fainted, stroke signs, vomiting blood and pregnancy with bleeding all turn the screen red, send the patient to the emergency ward, and put them at the top of the staff queue in red.

### The staff screen

<img src="docs/screens/10-staff-dashboard.png" alt="Staff dashboard: emergencies on top, then each department with Call next" width="820">

Emergencies sit at the top, then each department with **Call next**, **Done**, a name fix and a department change. Clicking a patient opens the doctor summary, one line in the patient's own words:

<img src="docs/screens/11-staff-summary.png" alt="Doctor summary for token 42" width="820">

### The waiting-hall TV

<img src="docs/screens/15-hall-tv.png" alt="Hall TV showing the token being called in each department" width="820">

The token each department is calling and the next in line, in large type with a chime and a Hindi/English announcement. Numbers only, never names.

### Setting up a new hospital

| 1. Name, address, PIN | 2. Recovery code | 3. Links for every screen |
|---|---|---|
| <img src="docs/screens/01-setup.png" alt="Setup form: hospital name, address and staff PIN" width="270"> | <img src="docs/screens/02-recovery-code.png" alt="One-time recovery code" width="270"> | <img src="docs/screens/03-screen-links.png" alt="Links for the kiosk, staff screen and hall TV" width="270"> |

| Staff login | Forgot PIN / start over | Settings |
|---|---|---|
| <img src="docs/screens/13-staff-login.png" alt="Staff login with Forgot PIN" width="270"> | <img src="docs/screens/14-forgot-pin.png" alt="Forgot PIN: recovery code, new PIN, or start a new setup" width="270"> | <img src="docs/screens/12-staff-settings.png" alt="Settings: name, address, PIN, screen links and start over" width="270"> |

## Who it's for

The main users are the patients today's options leave behind: older people, people who struggle to read and write, people without a smartphone or an ABHA ID, and anyone who would rather talk than fill in a form. They speak in the language they use at home.

Front-desk and triage staff get a live queue with a one-line summary for each doctor, and they only step in when Seva hands someone over.

We're starting with government OPDs, where the lines are longest. The same setup fits private hospitals, clinics and diagnostic centres, and it runs on the hospital's own computer with no per-patient fees.

## Install and run with Docker

Docker is the way to install Bina Line. You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) (or Docker Engine with Compose) and Google Chrome. Clone the repo and start everything with one command:

```bash
git clone https://github.com/shreyshrivastava/binaline.git
cd binaline
docker compose up
```

Then open **http://localhost:3000** in Chrome (desktop or Android) and allow the microphone.

> Use Google Chrome. Brave, Firefox and Safari don't support the speech recognition Seva listens with, so voice input won't work there, though typing will.

- You don't need API keys, accounts or a config file. Everything runs in the containers.
- The first run takes about 3 minutes to build and start (measured on a clean machine with 4 CPUs and 8 GB for Docker). The biggest download is the official Ollama image (~6 GB). The LLM, Gemma 3 4B (~3.4 GB), downloads once after that, and until it's ready the app runs on its built-in rules and fixed lines.
- Speech-to-text runs on the hospital's own computer: a Hindi-tuned Whisper model for Hindi and Hinglish, Whisper base.en for English. Chrome's recogniser is only the fallback if the voice service is down.

| URL | Screen |
|---|---|
| http://localhost:3000 | **Patient**: talk to Seva |
| http://localhost:3000/#staff | **Staff**: live queue, doctor summaries, outbreak warning. Asks for the staff PIN. On a new install it shows the setup screen instead |
| http://localhost:3000/#display | **Waiting-hall TV**: token being called per department, in large type with a chime and a Hindi/English announcement (tap the screen once to allow sound) |
| http://localhost:3000/#home | **Book from home**: the same Seva on the patient's own phone. The token is marked *Booked from home* on the staff screen until staff press **Arrived**; Call next skips it until then. Emergency signs get "call 108 now" instead of the emergency ward, and anything Seva can't settle sends the patient to the counter |
| http://localhost:3000/?screens | The kiosk with the Patient / Staff / Display bar, for presenting. The kiosk and TV hide that bar otherwise |

### Setting up at a new hospital

1. **One computer runs Bina Line.** Any laptop or desktop with 8 GB of RAM and Docker will do; it doesn't need a graphics card. Run `docker compose up` once while you have good internet (the first download is about 7 GB). After that it starts in under a minute.
2. **Open http://localhost:3000/#staff on that computer.** A new install shows **Set up Bina Line**: type the hospital or clinic name, its address, and a 4 to 8 digit staff PIN (twice).
3. **Write down the recovery code.** It's shown once (like `K7QM-2XTA-9HPD`) and is the way back in if the PIN is forgotten. Keep it away from the kiosk.
4. **Open the links on each screen.** Setup ends on **"<hospital> is ready"** with three links and Copy buttons, already filled in with this computer's address on the Wi-Fi:
   - **Kiosk** (`http://<address>:3000`): the tablet or laptop patients talk to
   - **Staff screen** (`http://<address>:3000/#staff`): the registration desk or doctor's computer, with the PIN
   - **Hall TV** (`http://<address>:3000/#display`): a smart TV browser or any old laptop on HDMI

   Under Docker the server can't see the computer's Wi-Fi address, so either start it with `HOST_IP=192.168.x.x docker compose up`, or the page tells you how to look it up (`ipconfig` on Windows, `ipconfig getifaddr en0` on a Mac). The links, name and address can be found again under **Settings** on the staff screen.
5. **Daily use.** The queue starts empty every morning: records are deleted automatically when the day changes. Staff press **Call next** per department and **Done** when the patient has been seen. **Lock** locks the staff screen and **End day: delete all** clears the queue early.
6. **If the power goes.** The queue is saved on the computer's disk (the `queue` Docker volume), so restarting `docker compose up` brings back the day's tokens.

**Forgot the PIN?** Press **Forgot PIN?** on the staff login, type the recovery code and choose a new PIN. Each code works once; a new one is shown straight after. **Starting over** (a new hospital, or handing the computer to someone else): **Settings → Start a completely new setup** with the PIN, or the same button on the **Forgot PIN?** screen with the recovery code. **Lost the code too?** Start a new setup from the hospital computer itself (this forgets the PIN, the hospital name and the day's records):

```bash
docker compose exec web node server/index.mjs --new-setup
```

The PIN and the recovery code are never stored as text: each is hashed with scrypt and a random salt, so even someone with the database file can't read them back. Five wrong PINs or recovery codes lock staff login for a minute.

If you'd rather fix the PIN in the server config (for example on a managed install), set `STAFF_PIN`; the setup screen is then skipped and the PIN can't be changed from the screen.

**On several devices.** The laptop running `docker compose up` holds the queue in one SQLite file. Any phone, tablet or TV on the same Wi-Fi (or the laptop's hotspot) can open `http://<laptop-ip>:3000` as the kiosk, `/#staff` as the staff screen or `/#display` as the hall TV, and all of them update live. The hall TV and the kiosk only receive token numbers, departments and status, never names or complaints. Chrome only allows the microphone on `localhost` or HTTPS, so on another device either type, or open `chrome://flags/#unsafely-treat-insecure-origin-as-secure` and add the laptop's address.

No microphone? The kiosk has a keyboard button for typing. For presenting, scripted cases (fever, child, emergency, correction, hospital question, handoff, Hinglish…) run from the browser console with `__binaDemo(__binaScripts[0][1])` (change the number to pick a case), and `__binaSurge()` on the staff page shows the outbreak warning. None of this appears on screen.

### Services

| Service | What | Image |
|---|---|---|
| `web` | The app (React + Vite) on port 3000, plus the queue server (`server/index.mjs`, Node 22 built-in SQLite). The queue is kept in the `queue` volume | built from `./Dockerfile` |
| `tts` | Seva's voice: Kokoro-82M (Apache 2.0), CPU only, model built into the image | built from `./tts` |
| `ollama` | Local LLM server | `ollama/ollama` |
| `model-pull` | Downloads the LLM once, then exits | `ollama/ollama` |

## Environment variables

All of these are optional; `docker compose up` works with none set and without a `.env` file. [.env.example](.env.example) lists them with placeholder values if you want to copy it to `.env`. The only key the project knows about is the optional Wispr Flow one, and it stays on the server.

| Name | Default | What |
|---|---|---|
| `OLLAMA_MODEL` | `gemma3:4b` | Ollama model to use (Gemma Terms of Use). `qwen2.5:1.5b` (Apache 2.0) runs on older laptops. |
| `OLLAMA_URL` | set by compose | Where the app reaches Ollama. Leave unset with `npm run dev` to run on rules only. |
| `TTS_URL` | set by compose | Where the app reaches the voice service. Leave unset to use the browser's voice. |
| `STAFF_PIN` | empty | Empty = choose the staff PIN on the first-run setup screen (stored hashed). Set it to fix the PIN in config instead, e.g. `STAFF_PIN=4821 docker compose up`. |
| `TZ` | `Asia/Kolkata` | The hospital's timezone. OPD slot times on the token and the end-of-day wipe use it; without it Docker runs on UTC and an 8 AM slot shows as 1:30 PM. |
| `DB_PATH` | `data/binaline.db` | Where the queue server keeps its SQLite file (`/data/binaline.db` in Docker). |
| `WISPR_API_KEY` | empty | **Optional.** Turns on [Wispr Flow](https://api-docs.wisprflow.ai) speech-to-text. Empty = the local Whisper models. Run `WISPR_API_KEY=fl-... docker compose up`. |

## How it works

![How Bina Line works: listen, understand and decide, speak, queue, with the fallback for each step](docs/architecture.svg)

Every step has a backup, so a booking never depends on one service:

| Step | Normally | If that fails |
|---|---|---|
| Listen | Whisper on this computer (Hindi and English models); Wispr Flow first if `WISPR_API_KEY` is set | Wispr error or no internet: local Whisper. Voice service down: Chrome's recogniser |
| Understand | Rules decide everything; Gemma 3 4B (Ollama) fills details the rules missed and words the next question | Gemma off, slow, or its line fails the guardrail check: rules alone with fixed lines |
| Speak | Kokoro voice on this computer | Chrome's voice |
| Queue | SQLite queue server, live to the staff screen and hall TV | Kiosk can't save: Seva sends the patient to the counter |

Emergencies, departments, doctors and who is in today are always decided by the rules, never by the model.

### Speech-to-text

**Default: Hindi Whisper on the hospital's computer.** The voice container runs [vasista22/whisper-hindi-small](https://huggingface.co/vasista22/whisper-hindi-small) (Apache 2.0), a Whisper model fine-tuned on Indian Hindi speech, converted to int8 for [faster-whisper](https://github.com/SYSTRAN/faster-whisper). Hindi, Hinglish and name answers are transcribed there, so that audio never leaves the building, and Seva's greeting says so. English answers go to [Whisper base.en](https://huggingface.co/Systran/faster-whisper-base.en) (MIT): 19.9% word errors and 0.16 s per 5 s answer on 60 FLEURS English recordings (small.en was 17.6% at 0.50 s, not worth three times the wait). The Hindi model writes Devanagari, so in Hinglish mode the kiosk shows it in Roman letters. If the voice service is down, everything falls back to Chrome. FLEURS English is American speakers; Indian-accented English is untested.

We chose it on two measures, latency and accuracy, using 60 real Hindi recordings from Google's FLEURS test set on 4 CPU threads:

| Model | Word errors | Seconds per 5 s answer (median / worst) |
|---|---|---|
| Whisper base | 101% (unusable) | 0.28 / 3.7 |
| Whisper small | 40% | 0.80 / 12.5 |
| collabora/whisper-small-hindi | 10.2% | 0.81 / 7.1 |
| **vasista22/whisper-hindi-small** | **9.1%** | **0.78 / 1.3** |

FLEURS is read speech, not patients; volunteer recordings are the next test. The fine-tune may have seen FLEURS-like data in training, so treat 9% as a best case.


With `WISPR_API_KEY` set, Wispr Flow does the transcription and local Whisper is the fallback, so the kiosk keeps working offline. The browser records each answer (it stops after 1.2 s of quiet), converts it to the 16 kHz mono WAV that Wispr's API expects (`src/stt.js`), and sends it to our own voice service. That service adds the key and calls Wispr Flow's transcription API (`tts/server.py`, `POST /stt`), so the key never reaches the browser. Each request carries the language from the tab (`hi`, `en`, or both for Hinglish; Hindi when asking the name) and a `dictionary_context` of common Indian names and OPD words, so names like "Srivastava" come out right. If Wispr can't be reached or returns an error, that answer goes to local Whisper instead (tested against a stand-in Wispr server that returns errors or goes away). Transcripts are never logged. We built this against Wispr's published API docs but haven't tested it against the live API yet, because API access is invite-only.

### Understanding

Symptoms, departments and emergencies come only from tested rules (`extract()` in `src/engine.js`). We chose rules because when we tested Qwen2.5 1.5B, it invented symptoms in 5 of 9 sentences that had none. The rules cover spelling variants and everyday phrases such as "kapkapi chhoot rahi hai" (fever), "haalat jharjhar ho rahi hai" (weakness) and "jee machal raha hai" (stomach). The model may fill in a missing name, age or duration, or raise an emergency. It can't clear an emergency or add a symptom.

Departments come from a fixed complaint-to-department table (General Medicine, Paediatrics, Orthopaedics, ENT, Gynaecology, Skin, Eye). Children under 14 go to Paediatrics, and staff can change any routing.

Chest pain, breathlessness, fainting, stroke signs, heavy bleeding, pregnancy with pain or bleeding, "dil baitha ja raha" and similar signs bring up the full red screen and a red flag on the dashboard.

### Handing over to a person

Seva hands the patient to staff when:

- the patient asks for a person ("insaan se baat karni hai");
- a hospital question isn't in the knowledge base;
- the patient is unsure ("shayad bukhaar hai, ya kuch aur") or changes the complaint twice;
- she still can't tell what the problem is after offering a list of pictures to choose from.

Handed-over patients join the staff queue in arrival order, so asking for a human can't be used to jump the queue.

### Everything else

- Seva talks like a person, not a form. The rules decide what she needs next (the complaint, name, age or how long); the local LLM words the question around what the patient just said ("Achha, bete ko khaansi hai. Bachche ka naam kya hai?"). If the patient goes off the flow ("yahan bahut bheed hai", "aap kaun ho"), the LLM answers in a few words and steers back to the booking. She never says the same line twice in a row.
- Every LLM line passes `checkLine()` before she speaks it: it must ask for the right thing and only that, with no medicine, illness, numbers, invented names or symptoms, no claim to be human, no directions, female verb forms ("karti hoon"), correct Hindi gender ("aapki umar", "aapka naam") and, on the Hindi tab, no English words. Anything else, or no answer within 2.5 s, falls back to her fixed line. The name check, read-back, token, emergency and staff handoff are always fixed text, so facts are never written by the model.
- Measured on 16 real turns (8 booking answers, 8 off-flow lines): Gemma 3 4B passes 10–11 at 0.6 s a line; Qwen3 8B 13 at 1.2 s; Qwen2.5 1.5B 14 at 0.2 s but sounds flat. Gemma is the default as the best balance.
- On the Hindi tab Seva uses Hindi words throughout (पर्ची, कर्मचारी, आपातकालीन विभाग, सामान्य चिकित्सा) because the Hindi voice can't say English words well.
- Seva never names a diagnosis or a medicine.
- Questions about the hospital (timings, fees, Ayushman card, lab, X-ray…) are answered word for word from `src/knowledge.js`, which holds sample data. The LLM never writes an answer.
- Chrome's English recogniser mangles Indian names, so Seva listens for the name in Hindi mode and converts it to the usual English spelling ("सलिल श्रीवास्तव" → Salil Srivastava). Rare names can still be misheard (Chrome may turn "Shrey" into "Suresh"). Seva repeats the name so the patient can correct it by voice, the patient can also fix it on the token card, and staff can fix it on the dashboard. A local or Indian-language recogniser (see the roadmap) should fix this properly.
- Seva's voice is Kokoro-82M through ONNX (a 92 MB int8 model, no PyTorch). It takes 0.25 to 0.55 s per sentence, and repeated lines come from a cache in about 2 ms. Hindi numbers and times are spoken as Hindi words. If the voice service is down, the browser's voice takes over.
- The Hindi, English and Hinglish tabs set both the microphone language and the reply language.
- The dashboard shows an outbreak warning when today's count of one complaint is at least double this OPD's usual count and at least 5. The usual counts are sample numbers; a real hospital would use its own last 4 weeks.
- The patient screen is a WhatsApp-style chat with progress steps and read-aloud on every message, and it works at 360 px wide. The research and design rules are in [design.md](design.md).

### Booking from home: putting it online

The kiosk, staff screen and hall TV only need the hospital's own network. Booking from home needs the `#home` page reachable from the internet over HTTPS (phones only allow the microphone on HTTPS). The quickest way is a tunnel on the hospital computer, for example `cloudflared tunnel --url http://localhost:3000`, then share `https://<the address>/#home` by poster QR code, SMS or WhatsApp.

Before you do that:
- Use a 6 to 8 digit staff PIN. The staff screen is reachable from the same address (5 wrong PINs lock it for a minute).
- Anyone with the link can add a booking. There's no OTP or rate limit yet, so watch for junk bookings; staff can remove them with Done.
- Speech-to-text on the phone still goes through Chrome (Google) unless Wispr Flow is on.



- Patient records are deleted automatically when the OPD day changes (checked every minute and at start-up), so nothing outlives the day it was collected. Staff can also press **End day: delete all** at any time.
- The staff screen and every staff action (call next, done, change department, rename, reset, end day, settings) need the PIN. Without it the server answers 401, and after 5 wrong PINs in a row staff login is locked for a minute. There is no default PIN: until the hospital sets one, staff actions are refused.
- The kiosk clears the conversation 30 seconds after a token is issued, and it can only fix its own patient's name, within 5 minutes of registering.

## Emergency detection: measured

Seva has to send emergencies to the emergency ward, including when the patient doesn't use the obvious words. We measured how often she misses one. All cases are synthetic; no real patient data is used.

Seva's first answer to a complaint can be a **red emergency screen** (staff alerted), a **possible emergency** (high-risk words the rules can't place, such as khoon, behosh, saans, neela, "not responding", kerosene: the patient goes straight to a person in *Needs help*), or a normal token. A miss means the patient got a normal token.

| Test set | Cases | Missed (normal token) | Routine complaints sent to staff |
|---|---|---|---|
| [Tuning set](eval/emergency-cases.json), written before looking at the rules, then used to widen them | 37 emergencies, 14 routine | 0.0% (64.9% before widening) | 0 of 14 |
| [Held-out 1](eval/emergency-heldout.json), used to write the high-risk words | 20 emergencies, 10 routine | 5.0% (80.0% before the high-risk check) | 2 of 10 |
| [Held-out 2](eval/emergency-heldout2.json), **never used to tune anything** | 12 emergencies, 8 routine | **75.0%** (9 of 12) | 0 of 8 |

The honest number is the last row: **on phrasings it has never seen, Seva still gives a normal token to 9 of 12 emergencies** ("seene pe haathi baitha ho", a drowning, a bone through the skin, stiff neck with fever and light hurting, an allergic throat closing). Every new test set shows the same thing: word rules cover the phrasings someone wrote down and miss the rest. A local model helps only a little:

| Model, on held-out 1 with the rules | Missed | Routine flagged | Runs on an old laptop? |
|---|---|---|---|
| `gemma3:4b` (default) | 50% | 2 of 10 | about 0.6 s a line on an M-series Mac; needs 8 GB RAM, 16 GB better |
| `qwen2.5:0.5b` / `qwen2.5:1.5b` | 80% (adds nothing) | 2 of 10 | yes |
| Sarvam-1 2B | 0% | 10 of 10 (flags everything, even a cold) | yes |
| Qwen3.5 9B | 25% | 2 of 10 | no: about 3.5 s an answer and 6+ GB of memory |

So Bina Line is a registration aid that sits next to triage staff. It doesn't replace them, and every new phrase that slips through (from volunteers or a pilot) goes into a held-out set before the rules are touched.

```bash
node eval/emergency.mjs ./emergency-heldout2.json                 # what the kiosk does (rules + high-risk check)
node eval/emergency-llm.mjs ./emergency-heldout.json gemma3:4b     # rules + LLM, needs Ollama
```

## Tests

```bash
npm install && npm test
```

The 40 test suites run in plain Node, followed by the queue server checks (the hall view carries no names, wrong or missing PINs are refused, two kiosks never get the same token, end of day and a new day wipe the records). They cover conversations, emergencies, the "nahi" correction, Devanagari input, everyday phrases, substring traps (for example "Rashmi" isn't a rash), the LLM guardrails, handoffs, names, outbreaks, OPD slot times and Hindi number speech. Newer ones check that a symptom added at the read-back ("aur khansi bhi hai") is kept in the read-back and the doctor's summary, that two unclear answers in a row hand the patient to staff with no tap needed, that fillers like "hmm" are never taken as a name, and that the LLM line check blocks medicine names and reassurance such as "aap theek ho jayenge" or "ghabraiye mat".

Every token card also says, in the patient's language, that it is not a medical check and to tell the staff if they feel worse.

If you're working on the code, run `npm run api` (the queue server, Node 22+) and `npm run dev` in two terminals. That runs on rules only with the browser's voice, so use `docker compose up` to see the full app.

## Limits of the prototype

- Emergency detection still misses 9 of 12 emergencies phrased in ways it has never seen (see above). Staff must still watch the queue.
- One queue server per site, on one computer, with one shared staff PIN. No per-person staff accounts or audit log yet.
- Hospital facts, usual outbreak counts and seeded patients are sample data.
- We've tested voice on desktop Chrome, but not yet on Android Chrome on a real phone.

## Roadmap

- Use Sarvam AI's Indian-language speech and models for better Hindi, Hinglish and names.
- Add Bhojpuri and Tamil first, then Bengali and other languages.
- Let patients register from home with WhatsApp voice notes and ordinary phone calls.
- Run a free 6-week pilot at one district hospital (through NHM) and a few private clinics.

## Licences

Code: MIT (see [LICENSE](LICENSE)). Kokoro-82M, vasista22/whisper-hindi-small, Whisper base.en and the Qwen2.5 1.5B fallback: Apache 2.0.

**Gemma 3 4B** is under the [Gemma Terms of Use](https://gemma.ai/resources/terms/) (see [NOTICE](NOTICE)). Commercial use is allowed. Anyone who ships Bina Line with Gemma must pass on Google's use restrictions to the hospital, give it a copy of the terms, and keep the NOTICE file; Google can restrict use it believes breaks the terms. The [Prohibited Use Policy](https://gemma.ai/resources/prohibited-use/) bans unlicensed medical practice, misleading claims of expertise in sensitive areas, and automated healthcare decisions without a human. Bina Line is built to stay clear of all three: the model never diagnoses, advises or routes (the rules do), every registration and emergency goes to staff, and Seva is a registration aid next to triage staff, not a triage system. A hospital that wants no use policy at all can set `OLLAMA_MODEL=qwen2.5:1.5b` (Apache 2.0). This is our reading, not legal advice. Kokoro-82M: Apache 2.0.
