# Bina Line

**Speak your problem, get a token, skip the line.**

Bina Line puts a voice receptionist called Seva at the front desk of an Indian hospital OPD. A patient tells her what's wrong in Hindi, English or Hinglish. She checks for emergency signs first, asks only for what's missing (name, age, gender, how long), reads it back, sends the patient to the right department and gives them a token with a time. Nobody fills in a form, installs an app or stands in the queue. "Bina line" means "without a line".

It runs on one computer inside the hospital. Speech-to-text, the AI model and the voice all run locally, with no internet, no API keys and no per-patient fees. Only the two backups, Chrome's speech recogniser and Chrome's voice, need an internet connection, and they are used only when the local ones are down.

[25-second showcase](docs/Bina_Line_Showcase.mp4) · [Pitch deck](docs/Bina_Line_Pitch_Deck.pdf)

| A booking in Hindi | The token | An emergency |
|---|---|---|
| <img src="docs/screens/06-kiosk-hindi.png" alt="Seva taking a booking in Hindi" width="260"> | <img src="docs/screens/07-kiosk-token.png" alt="Token 42 for Orthopaedics with an estimated time" width="260"> | <img src="docs/screens/08-emergency-hindi.png" alt="Red screen sending the patient to the emergency ward" width="260"> |

| Staff queue | Waiting-hall TV |
|---|---|
| <img src="docs/screens/10-staff-dashboard.png" alt="Staff screen with live queues per department and emergencies on top" width="420"> | <img src="docs/screens/15-hall-tv.png" alt="Hall TV showing the token being called in each department" width="420"> |

Screenshots of the real app with sample names; no real patients.

## Who it's for

Patients that today's options leave behind: older people, people who find reading and writing hard, people without a smartphone or an ABHA ID, and anyone who would rather talk than fill in a form. Front-desk and triage staff get a live queue with a one-line summary for each doctor, and step in only when Seva hands someone over.

We're starting with government OPDs, where the lines are longest. The same setup fits private hospitals, clinics and diagnostic centres.

## Run it

You need [Docker Desktop](https://www.docker.com/products/docker-desktop/) and Google Chrome.

```bash
git clone https://github.com/shreyshrivastava/binaline.git
cd binaline
docker compose up
```

Open **http://localhost:3000** in Chrome and allow the microphone. On a Mac you can also double-click **Start Bina Line.command** (Windows: **Start Bina Line.bat**); it builds, starts and opens every screen.

The first run downloads about 7 GB and takes a few minutes. After that it starts in under a minute and works offline. Until the AI model has downloaded, Seva runs on her rules and fixed lines.

| Address | Screen |
|---|---|
| `localhost:3000` | **Kiosk**: patients talk to Seva |
| `localhost:3000/#staff` | **Staff**: live queue, doctor summaries, outbreak warning, settings (needs a password) |
| `localhost:3000/#display` | **Hall TV**: the token being called in each department, with a chime and a Hindi/English announcement |
| `localhost:3000/#home` | **Book from home** on the patient's own phone |
| `localhost:3000/?screens` | The kiosk with a Patient / Staff / Display bar, for presenting |

### Setting up a new hospital

1. Open the staff screen on the hospital computer. A new install asks for the hospital name, address, an optional institution email and an admin password of at least 12 characters (a short sentence works well).
2. Write down the recovery code it shows once. It's the way back in if the admin password is forgotten.
3. Setup ends with links for the kiosk, staff screen and hall TV. Open them on any tablet, laptop or smart TV on the same Wi-Fi, and they all update live.
4. Under **Settings**, give each staff member their own login, and list the hospital's departments and doctors with who is in today. A patient can ask for a doctor by name, and Seva says if that doctor or department isn't available today.

The queue empties itself when the day changes. Staff press **Call next** and **Done**, and **End day: delete all** clears it early. If the power goes, `docker compose up` brings the day's tokens back.

Forgot the admin password? **Forgot the admin password?** on the staff login takes the recovery code. Lost both? Run `docker compose exec web node server/index.mjs --new-setup` on the hospital computer.

## How it works

![How Bina Line works: listen, understand and decide, speak, queue, with a fallback for each step](docs/architecture.svg)

| Step | Normally | If that fails |
|---|---|---|
| Listen | Whisper on this computer: a Hindi-tuned model for Hindi and Hinglish, Whisper base.en for English | Voice service down: Chrome's recogniser |
| Understand | Rules decide everything. Gemma 3 (4B) fills in details the rules missed and words the next question | Gemma off, slow or its line fails the check: rules and fixed lines |
| Speak | Kokoro voice on this computer | Chrome's voice |
| Queue | SQLite queue server, live to the staff screen and hall TV | Kiosk can't save: Seva sends the patient to the counter |

**What the rules decide and what the model does.** Emergencies, symptoms, departments, doctors and who is in today come from tested rules (`src/engine.js`). We kept the model out of those decisions after a small model invented symptoms in 5 of 9 sentences that had none. Gemma may fill in a missing name, age or duration and make Seva sound natural. Every line it writes passes a check before she says it (no medicine, no diagnosis, no invented facts, the right question). If a line fails or takes longer than 2.5 s, she says her fixed line instead. The read-back, token, emergency and handover are always fixed text.

**Emergencies come first.** Chest pain, breathlessness, fainting, stroke signs, heavy bleeding, pregnancy with pain or bleeding and similar signs bring up a full red screen and alert staff, on every turn.

**Handing over to a person.** Seva passes the patient to staff if they ask for a person, if a hospital question isn't in her knowledge base, if they're unsure or change the complaint twice, or if she still can't tell what's wrong. Handed-over patients keep their place in arrival order.

**Ending the conversation.** After the token Seva says goodbye ("धन्यवाद, आपका दिन शुभ हो"), stops listening, and the screen clears after 30 seconds for the next patient. An **End conversation** button stops her at any time.

**Privacy.** Patient audio never leaves the computer, and transcripts are never logged. The hall TV only gets token numbers and departments, never names or complaints. Records are deleted when the OPD day changes. Passwords follow NIST SP 800-63B: at least 12 characters, checked against common passwords, no forced symbols or expiry. They're stored hashed (scrypt), and five wrong tries lock login for a minute. Each staff member has their own login and can't change settings, and an activity log keeps for a year who called, moved or closed which token (token numbers only, no names).

**Seva never names a diagnosis or a medicine.** Every token card says, in the patient's language, that this is not a medical check and to tell staff if they feel worse.

The standards and rules we followed (NIST passwords, CERT-In, DPDP, medical safety) are listed on one page in [docs/RULES.md](docs/RULES.md).

## What we measured

**Speech-to-text.** On 60 real Hindi recordings from Google's FLEURS test set (4 CPU threads), the model we use, vasista22/whisper-hindi-small, got 9.1% of words wrong at 0.8 s per answer. Plain Whisper small got 40% wrong. FLEURS is read speech, so treat this as a best case for a noisy OPD.

**Emergency detection.** On a test set never used to tune anything, the rules still give a normal token to **9 of 12 emergencies** phrased in ways nobody wrote down. So Bina Line is a registration aid that works alongside triage staff, and it doesn't replace triage. To run the test yourself:

```bash
node eval/emergency.mjs ./emergency-heldout2.json
```

**AI model.** Gemma 3 (4B) was the best balance of accuracy and speed of the models we tried, at about 0.6 s a line.

## Hardware

Any laptop or desktop with 4 cores and 8 GB of RAM runs it; 16 GB and Apple silicon or an NVIDIA GPU make Gemma faster. Without a GPU, Seva falls back to her fixed lines more often but stays within a few seconds a turn.

## Tests

```bash
npm install && npm test
```

The test suites run in plain Node, then the queue server checks. They cover conversations, emergencies, corrections, names, gender, doctor requests, closed departments, handovers, the model's line check, outbreaks, OPD slot times and Hindi number speech.

## Limits

- Emergency detection misses most emergencies phrased in new ways. Staff must still watch the queue.
- One computer per site. The common-password list is short; a real rollout should use a large breached-password list.
- Hospital facts and outbreak baselines are sample data.
- Speech has been tested with public recordings and a synthetic voice, not yet with real patients.

## Roadmap

- Test with real patients' voices, and add Bhojpuri and Tamil.
- Register from home by WhatsApp voice note or an ordinary phone call.
- A free six-week pilot at one district hospital and a few private clinics.

## Licences

Code: MIT ([LICENSE](LICENSE)). Kokoro-82M, vasista22/whisper-hindi-small and the Qwen2.5 fallback model: Apache 2.0. Whisper base.en: MIT.

Gemma 3 (4B) is under the [Gemma Terms of Use](https://gemma.ai/resources/terms/) ([NOTICE](NOTICE)). Its use policy bans unlicensed medical practice and automated healthcare decisions without a human. Bina Line does neither: the model never diagnoses, advises or routes, and every registration goes to staff. A hospital that wants no use policy can set `OLLAMA_MODEL=qwen2.5:1.5b`. This is our reading, not legal advice.
