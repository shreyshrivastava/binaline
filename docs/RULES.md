# Rules we built Bina Line to

The standards and design rules behind the app, on one page.

## Passwords and staff access
- **NIST SP 800-63B (rev. 4, 2025).** Passwords need at least 12 characters (a short sentence works) and are checked against common passwords and the hospital's own name. There are no forced symbols and no forced changes, because NIST advises against both.
- **CERT-In cyber security guidelines for MSMEs (2025).** Every staff member has their own login, with no shared accounts. Five wrong tries lock login for a minute.
- **Storage.** Passwords and the recovery code are stored hashed (scrypt), never as plain text. A forgotten admin password is reset with a one-time recovery code shown at setup.
- **Admin and staff roles.** Only the admin can change settings, departments and logins. Staff can work the queue.

## Patient data and privacy
- **DPDP Act 2023 and DPDP Rules 2025 (Rule 6).** Access is controlled, and an activity log records who called, moved or closed which token. The log keeps token numbers only, never names or complaints, and is kept for a year.
- **Everything runs on one computer.** Speech-to-text, the voice and the AI model all run offline, and no patient data goes to the cloud. The only exception is the backup: if the local voice service is down, Chrome's own recogniser and voice take over, and those need internet.
- **Audio is not recorded.** Speech is transcribed and dropped, and Seva says so in her greeting.
- **Patient records are wiped at the end of each day.**
- **The hall TV shows token numbers and departments only,** never names.
- **The institution email is optional** and kept as contact details only, so setup works without internet.

## Medical safety
- **Seva never diagnoses, names a medicine or reassures.** Fixed rules decide what to ask, where to send the patient and what counts as an emergency. The AI model only words the questions.
- **Every line the model writes is checked.** Lines that diagnose, name a medicine, give a home remedy, claim to be a doctor, reassure, joke or step outside the flow are blocked, and Seva says a fixed line instead.
- **Every answer is checked for danger signs,** in Hindi, Hinglish and English: chest pain, breathlessness, stroke signs, fits, unconsciousness, bleeding in pregnancy, poison or overdose, and suicidal words. A match shows the red emergency screen and alerts staff.
- **"Is this serious?" or "Do I have cancer?" goes to a person.** So do questions Seva can't answer from the hospital's own information.
- **The patient confirms a read-back** of name, age, gender, problem and duration before a token is issued.
- **Every token says it is not a medical check.**

## Access and ease of use
- **Voice first,** in Hindi, Hinglish or English, for patients who can't read or use an app.
- **Typing is always available.** After three misheard names, Seva opens the keyboard for the patient to type it.
- **"Talk to staff" is on screen at all times.**
- **Each turn takes under 7 seconds** on an ordinary laptop with no graphics card.
- **Doctors and departments come from the hospital's own list.** A requested department is kept only if the patient's problem fits it.
