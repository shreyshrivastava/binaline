// Bina Line queue server: one SQLite file on the hospital computer, shared by the kiosk, staff screen and hall TV.
//   GET  /api/queue            hall view (token, dept, status only: no names)  · with X-Staff-Pin: full records
//   GET  /api/events[?pin=]    the same, pushed live (Server-Sent Events)
//   POST /api/patients         kiosk registers a patient; the server gives the token
//   POST /api/op               staff password: update, rename, callNext, reset, endDay (logged with who did it)
//                              admin password only: settings, depts, staff, log, newSetup
//   GET  /api/setup            {needed, hospital, depts}: is this a fresh install?  · POST /api/setup: first-run hospital name + staff password -> one-time recovery code
//   POST /api/recover          forgot the PIN: {code, newPin} with the recovery code -> new PIN and a new recovery code
// Lost both? On the hospital computer: node server/index.mjs --new-setup (wipes PIN, name and records; next visit shows setup)
// Needs Node 22+ (built-in node:sqlite). Run: node server/index.mjs
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { scryptSync, randomBytes, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { opdSlot } from '../src/engine.js';

const PORT = +(process.env.API_PORT || 3031);
const DB = process.env.DB_PATH || 'data/binaline.db';

mkdirSync(dirname(DB), { recursive: true });
const db = new DatabaseSync(DB);
db.exec(`CREATE TABLE IF NOT EXISTS patients (id TEXT PRIMARY KEY, token INTEGER UNIQUE NOT NULL, rec TEXT NOT NULL);
         CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
         CREATE TABLE IF NOT EXISTS log (at INTEGER NOT NULL, who TEXT NOT NULL, op TEXT NOT NULL, token INTEGER)`);

const SEED = [
  ['Sunita Devi', 45, 'Bukhaar aur badan dard, 3 din', 'General Medicine', 'green'],
  ['Mohd. Irfan', 38, 'Khaansi, 1 hafta', 'General Medicine', 'green'],
  ['Kamla Bai', 71, 'Kamzori aur chakkar, 2 din', 'General Medicine', 'amber'],
  ['Priya (bachchi)', 4, 'Bukhaar aur dast, 2 din', 'Paediatrics', 'amber'],
  ['Arjun (bachcha)', 9, 'Kaan mein dard, kal se', 'Paediatrics', 'green'],
  ['Rajesh Yadav', 52, 'Ghutne mein dard, 1 mahina', 'Orthopaedics', 'green'],
  ['Selvi R.', 34, 'Kamar dard, 2 hafte', 'Orthopaedics', 'green'],
  ['Bablu Kumar', 27, 'Gale mein dard, 4 din', 'ENT', 'green'],
  ['Rekha Sharma', 29, 'Mahwari ki takleef, 1 mahina', 'Gynaecology', 'green'],
  ['Anil Patil', 41, 'Khujli aur daane, 2 hafte', 'Skin', 'green'],
  ['Gopal Das', 66, 'Aankh dhundli, 3 mahine', 'Eye', 'amber'],
  ['Unknown (staff called)', null, 'Seene mein dard, paseena', 'Emergency', 'red'],
];
const seed = () => SEED.map(([name, age, symptoms, dept, urgency], i) => ({ id: `seed${i}`, token: 20 + i, name, age, symptoms, dept, urgency,
  status: dept === 'Emergency' ? 'emergency' : 'waiting', at: Date.now() - (12 - i) * 60000, summary: `${name}, ${age ?? '?'} yrs. ${symptoms}. Registered by staff (sample data).` }));

// Queue order: urgent (red, then amber) first, then first come first served. callNext, the hall TV's "Next" and "ahead" all follow it.
const RANK = { red: 0, amber: 1, green: 2 };
const rank = (p) => RANK[p.urgency] ?? 2;
const all = () => db.prepare('SELECT rec FROM patients ORDER BY token').all().map((r) => JSON.parse(r.rec)).sort((a, b) => rank(a) - rank(b) || a.token - b.token);
const WAITING = ['waiting', 'booked'];
const aheadOf = (q, me) => q.filter((x) => x.id !== me.id && x.dept === me.dept && WAITING.includes(x.status) && (rank(x) < rank(me) || (rank(x) === rank(me) && x.token < me.token))).length;
const put = (p) => db.prepare('INSERT OR REPLACE INTO patients (id, token, rec) VALUES (?, ?, ?)').run(p.id, p.token, JSON.stringify(p));
const wipe = () => db.exec('DELETE FROM patients');
const today = () => new Date().toDateString();
const setMeta = (k, v) => db.prepare('INSERT OR REPLACE INTO meta (k, v) VALUES (?, ?)').run(k, v);
const getMeta = (k) => db.prepare('SELECT v FROM meta WHERE k = ?').get(k)?.v;
// The hall TV and the kiosk never get names or complaints
const hall = (q) => q.map(({ id, token, dept, status, at }) => ({ id, token, dept, status, at }));

// Staff PIN: set on the first-run setup screen and stored hashed; STAFF_PIN in the environment overrides it (and skips setup)
const ENV_PIN = process.env.STAFF_PIN ? String(process.env.STAFF_PIN) : null;
const hashPin = (pin, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(pin, salt, 32).toString('hex')}`;
const hashOk = (pin, stored) => { const [salt, h] = (stored || '').split(':'); return !!h && timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(pin, salt, 32)); };
const getStaff = () => { try { return JSON.parse(getMeta('staff') || '[]'); } catch { return []; } };
// Who is this password? The admin (set at setup) or one of the staff accounts the admin created. null = nobody.
const pinOk = (pin) => {
  if (typeof pin !== 'string' || !pin) return null;
  if (ENV_PIN ? pin === ENV_PIN : hashOk(pin, getMeta('pin'))) return { who: 'Admin', admin: true };
  const s = getStaff().find((a) => hashOk(pin, a.h));
  return s ? { who: s.name, admin: false } : null;
};
// This computer's addresses on the hospital network, so setup can show the links for the other screens
// Inside Docker the server only sees the container's own 172.x address, so HOST_IP (set in docker-compose) wins when present
const lanIps = () => (process.env.HOST_IP ? [process.env.HOST_IP] : Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal && !/^172\.(1[6-9]|2\d|3[01])\./.test(n.address)).map((n) => n.address));
const setupNeeded = () => !ENV_PIN && !getMeta('pin');
// Recovery code for a forgotten PIN: shown once at setup, stored hashed like the PIN, replaced each time it's used
const newRecovery = () => { const c = [...randomBytes(12)].map((b) => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[b % 32]).join('').match(/.{4}/g).join('-'); setMeta('recovery', hashPin(c)); return c; };
const recoveryOk = (code) => {
  const [salt, h] = (getMeta('recovery') || '').split(':');
  return typeof code === 'string' && !!h && timingSafeEqual(Buffer.from(h, 'hex'), scryptSync(code.toUpperCase().replace(/[^A-Z0-9]/g, '').match(/.{1,4}/g)?.join('-') || '', salt, 32));
};
// The hospital's departments and doctors, and who is in today: [{ name, open, doctors: [{ name, open }] }]
const getDepts = () => { try { return JSON.parse(getMeta('depts') || 'null'); } catch { return null; } };
const cleanDepts = (d) => {
  if (!Array.isArray(d) || d.length > 30) return null;
  const out = d.map((x) => ({ name: STR(x?.name, 40)?.trim(), open: x?.open !== false, floor: Number.isInteger(x?.floor) && x.floor >= 0 && x.floor <= 20 ? x.floor : null, room: STR(x?.room, 10)?.trim() || null,
    doctors: (Array.isArray(x?.doctors) ? x.doctors.slice(0, 30) : []).map((doc) => ({ name: STR(doc?.name, 60)?.trim(), open: doc?.open !== false })).filter((doc) => doc.name) }));
  return out.every((x) => x.name) ? out : null;
};
// Password rules follow NIST SP 800-63B rev 4: length over complexity (no "must have a symbol"), whole-password blocklist, no forced changes
// shortcut: a small built-in blocklist of the most common passwords; swap in a breached-password list (e.g. top 100k) for a real rollout
const COMMON = new Set(['123456789012', '1234567890123', '12345678901234', '123456123456', 'qwertyuiopas', 'qwertyuiop123', '111111111111', '000000000000',
  'passwordpassword', 'password1234', 'password12345', 'password123456', 'iloveyou1234', 'adminadmin123', 'administrator', 'welcome12345', 'letmein12345',
  'abcdefghijkl', 'abcdef123456', 'abc123abc123', 'asdfghjklasdf', 'hospital1234', 'hospital12345', 'hospital@123', 'binaline1234', 'binaline12345',
  'doctor123456', 'opdopdopdopd', 'india1234567', 'jaihind12345', 'changeme1234', 'zaq12wsxcde3', '1q2w3e4r5t6y']);
const pwError = (p) => {
  if (typeof p !== 'string') return 'Password must be at least 12 characters';
  const n = [...p].length, low = p.toLowerCase().replace(/\s+/g, ' ').trim();
  if (n < 12) return 'Password must be at least 12 characters. A short sentence works well, like "seva opd ward three"';
  if (n > 128) return 'Password can be at most 128 characters';
  const hosp = (getMeta('hospital') || '').toLowerCase().trim();
  if (COMMON.has(low.replace(/ /g, '')) || /^(.)\1+$/.test(low) || (hosp && low.replace(/ /g, '') === hosp.replace(/\s+/g, ''))) return 'That password is too common or easy to guess. Choose another one';
  return null;
};
const validEmail = (e) => e === '' || (typeof e === 'string' && e.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
const audit = (who, op, token = null) => db.prepare('INSERT INTO log (at, who, op, token) VALUES (?, ?, ?, ?)').run(Date.now(), who, op, token);
// 5 wrong PINs lock staff login for a minute, so a 4-digit PIN can't be guessed by trying them all
let fails = 0, lockedUntil = 0;
function checkPin(pin) {
  if (pin == null) return false;
  if (Date.now() < lockedUntil) return 'locked';
  const u = pinOk(pin);
  if (u) { fails = 0; return u; }
  if (++fails >= 5) { fails = 0; lockedUntil = Date.now() + 60_000; }
  return false;
}

// Fresh setup from the hospital computer itself (needs the machine, not just the network): forgets the PIN, name and every record
const newSetup = () => { wipe(); db.exec('DELETE FROM meta; DELETE FROM log'); setMeta('day', today()); };
if (process.argv.includes('--new-setup')) { newSetup(); console.log('Bina Line reset: open the staff screen to set it up again.'); process.exit(0); }
if (!getMeta('day')) setMeta('day', today()); // a new install starts with an empty queue; staff can load sample data with "Reset sample data"

const clients = new Set(); // { res, staff }
function broadcast() {
  const q = all(), pub = JSON.stringify(hall(q)), full = JSON.stringify(q);
  for (const c of clients) c.res.write(`data: ${c.staff ? full : pub}\n\n`);
}

// End-of-day purge: patient records never outlive the OPD day
function purgeIfNewDay() {
  if (getMeta('day') === today()) return;
  wipe(); setMeta('day', today()); broadcast();
  db.prepare('DELETE FROM log WHERE at < ?').run(Date.now() - 365 * 86_400_000); // the action log keeps a year (DPDP Rules, Rule 6), patient records a day
  console.log('New day: patient records deleted');
}
purgeIfNewDay(); // also on start: a computer switched on next morning starts clean
setInterval(purgeIfNewDay, 60_000).unref();

function add(p) {
  const q = all();
  const token = Math.max(41, ...q.map((x) => x.token)) + 1;
  const ahead = aheadOf(q, { ...p, id: null, token: Infinity }); // booked-from-home patients will be there too; urgent ones go ahead
  // every patient gets a doctor: the one asked for, else the doctor in today in that department with the fewest patients waiting
  if (!p.doctor && p.status !== 'emergency' && p.status !== 'help') {
    const docs = (getDepts() || []).find((d) => d.name === p.dept && d.open)?.doctors.filter((d) => d.open).map((d) => d.name.replace(/^dr\.?\s*/i, '')) || [];
    const load = (n) => q.filter((x) => x.doctor === n && ['waiting', 'booked', 'called'].includes(x.status)).length;
    if (docs.length) p = { ...p, doctor: docs.reduce((a, b) => (load(b) < load(a) ? b : a)) };
  }
  const rec = { status: 'waiting', ...p, id: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`, token, at: Date.now(), ahead, eta: opdSlot(Date.now(), ahead).getTime() };
  put(rec); return rec;
}
const STR = (v, n) => (typeof v === 'string' ? v.slice(0, n) : undefined);
const clean = (p) => ({ name: STR(p.name, 60) || 'Unknown', age: Number.isFinite(p.age) ? Math.max(0, Math.min(120, p.age)) : null,
  symptoms: STR(p.symptoms, 300) || '', dept: STR(p.dept, 40) || 'Needs help', urgency: ['red', 'amber', 'green'].includes(p.urgency) ? p.urgency : 'green',
  status: ['waiting', 'emergency', 'help', 'booked'].includes(p.status) ? p.status : 'waiting', summary: STR(p.summary, 1000) || '',
  gender: ['F', 'M', 'O'].includes(p.gender) ? p.gender : null, doctor: STR(p.doctor, 60) || null });

const PATCHABLE = ['status', 'dept'];
const OPS = {
  update: ({ id, patch }) => { const p = all().find((x) => x.id === id); if (p) put({ ...p, ...Object.fromEntries(PATCHABLE.filter((k) => typeof patch?.[k] === 'string').map((k) => [k, patch[k].slice(0, 40)])) }); },
  rename: ({ id, name }) => { const p = all().find((x) => x.id === id); const n = STR(name, 60); if (p && n) put({ ...p, name: n, summary: (p.summary || '').split(p.name).join(n) }); },
  callNext: ({ dept }) => { const p = all().find((x) => x.dept === dept && x.status === 'waiting'); if (p) put({ ...p, status: 'called' }); },
  reset: () => { wipe(); seed().forEach(put); },
  endDay: () => wipe(),
};

const body = (req) => new Promise((ok, bad) => {
  let s = ''; req.on('data', (c) => { s += c; if (s.length > 20_000) { bad(new Error('too big')); req.destroy(); } });
  req.on('end', () => { try { ok(JSON.parse(s || '{}')); } catch (e) { bad(e); } });
});
const json = (res, code, v) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(v)); };

http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  const sent = req.headers['x-staff-pin'] ?? url.searchParams.get('pin');
  const chk = checkPin(sent), user = typeof chk === 'object' && chk ? chk : null, staff = !!user;
  const denied = (res) => json(res, chk === 'locked' ? 429 : 401, { error: chk === 'locked' ? 'too many wrong passwords; wait a minute' : setupNeeded() ? 'set up first' : 'wrong password' });
  try {
    if (req.method === 'GET' && url.pathname === '/api/setup') return json(res, 200, { needed: setupNeeded(), hospital: getMeta('hospital') || '', address: getMeta('address') || '', depts: getDepts(), ...(staff && { ips: lanIps(), who: user.who, admin: user.admin }), ...(user?.admin && { email: getMeta('email') || '', staff: getStaff().map((a) => a.name) }) });
    if (req.method === 'POST' && url.pathname === '/api/setup') {
      if (!setupNeeded()) return json(res, 403, { error: 'already set up; change settings from the staff screen' });
      const { pin, hospital, address, email = '' } = await body(req);
      setMeta('hospital', STR(hospital, 80)?.trim() || ''); // first, so the password can't simply be the hospital's name
      const bad = pwError(pin); if (bad) { setMeta('hospital', ''); return json(res, 400, { error: bad }); }
      if (!validEmail(email.trim?.() ?? email)) { setMeta('hospital', ''); return json(res, 400, { error: 'That email address does not look right' }); }
      setMeta('pin', hashPin(pin)); setMeta('address', STR(address, 200)?.trim() || ''); setMeta('email', email.trim()); audit('Admin', 'setup');
      return json(res, 200, { ok: true, recovery: newRecovery(), ips: lanIps() });
    }
    if (req.method === 'POST' && url.pathname === '/api/recover') {
      if (ENV_PIN) return json(res, 400, { error: 'PIN is fixed by STAFF_PIN on the server' });
      if (Date.now() < lockedUntil) return json(res, 429, { error: 'too many wrong tries; wait a minute' });
      const { code, newPin, fresh } = await body(req);
      if (!recoveryOk(code)) { if (++fails >= 5) { fails = 0; lockedUntil = Date.now() + 60_000; } return json(res, 401, { error: 'wrong recovery code' }); }
      if (fresh === true) { fails = 0; newSetup(); broadcast(); return json(res, 200, { ok: true, fresh: true }); } // recovery code can also start over
      const bad = pwError(newPin); if (bad) return json(res, 400, { error: bad });
      fails = 0; setMeta('pin', hashPin(newPin)); audit('Admin', 'password reset with recovery code');
      return json(res, 200, { ok: true, recovery: newRecovery() });
    }
    if (req.method === 'GET' && url.pathname === '/api/queue') {
      if (sent != null && !staff) return denied(res);
      return json(res, 200, staff ? all() : hall(all()));
    }
    if (req.method === 'GET' && url.pathname === '/api/track') { // one token's doctor, for the patient tracking it; never on the hall TV feed
      const p = all().find((x) => String(x.token) === url.searchParams.get('t'));
      return json(res, 200, { doctor: p?.doctor || null, ahead: p && WAITING.includes(p.status) ? aheadOf(all(), p) : null });
    }
    if (req.method === 'GET' && url.pathname === '/api/events') {
      if (sent != null && !staff) return denied(res);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
      const c = { res, staff }; clients.add(c);
      res.write(`data: ${JSON.stringify(staff ? all() : hall(all()))}\n\n`);
      const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
      req.on('close', () => { clearInterval(ping); clients.delete(c); });
      return;
    }
    if (req.method === 'POST' && url.pathname === '/api/patients') {
      const rec = add(clean(await body(req)));
      broadcast();
      return json(res, 200, { id: rec.id, token: rec.token, dept: rec.dept, ahead: rec.ahead, eta: rec.eta, doctor: rec.doctor }); // the kiosk only learns its own ticket
    }
    if (req.method === 'POST' && url.pathname === '/api/rename') { // the patient fixes their own name at the kiosk, right after registering
      const { id, name } = await body(req); const p = all().find((x) => x.id === id);
      if (!p || Date.now() - p.at > 5 * 60_000) return json(res, 403, { error: 'too late; ask staff' });
      OPS.rename({ id, name }); broadcast(); return json(res, 200, { ok: true });
    }
    if (req.method === 'POST' && url.pathname === '/api/op') {
      if (!staff) return denied(res);
      const { op, ...args } = await body(req);
      const ADMIN = ['newSetup', 'settings', 'depts', 'staff', 'log'];
      if (ADMIN.includes(op) && !user.admin) return json(res, 403, { error: 'only the admin can do this' });
      if (op === 'log') return json(res, 200, db.prepare('SELECT at, who, op, token FROM log ORDER BY at DESC LIMIT 200').all());
      if (op === 'staff') { // add or remove a staff account; each person gets their own password so the log shows who did what
        const list = getStaff();
        if (typeof args.remove === 'string') { setMeta('staff', JSON.stringify(list.filter((a) => a.name !== args.remove))); audit(user.who, `removed staff ${args.remove}`); return json(res, 200, { ok: true, staff: getStaff().map((a) => a.name) }); }
        if (args.add) {
          const name = STR(args.add.name, 40)?.trim();
          if (!name || /^admin$/i.test(name) || list.some((a) => a.name.toLowerCase() === name.toLowerCase())) return json(res, 400, { error: 'Give each person a different name' });
          if (list.length >= 30) return json(res, 400, { error: 'At most 30 staff accounts' });
          const bad = pwError(args.add.password); if (bad) return json(res, 400, { error: bad });
          if (pinOk(args.add.password)) return json(res, 400, { error: 'Each person needs their own password' });
          setMeta('staff', JSON.stringify([...list, { name, h: hashPin(args.add.password) }])); audit(user.who, `added staff ${name}`);
        }
        return json(res, 200, { ok: true, staff: getStaff().map((a) => a.name) });
      }
      if (op === 'newSetup') { if (ENV_PIN) return json(res, 400, { error: 'PIN is fixed by STAFF_PIN on the server' }); newSetup(); broadcast(); return json(res, 200, { ok: true }); } // forget PIN, name and records
      if (op === 'settings') { // hospital name and/or a new PIN
        if (args.newPin != null && pwError(args.newPin)) return json(res, 400, { error: pwError(args.newPin) });
        if (args.email != null && !validEmail(String(args.email).trim())) return json(res, 400, { error: 'That email address does not look right' });
        if (args.newPin != null && ENV_PIN) return json(res, 400, { error: 'PIN is fixed by STAFF_PIN on the server' });
        if (args.newPin != null) { setMeta('pin', hashPin(args.newPin)); audit(user.who, 'changed admin password'); }
        if (args.email != null) setMeta('email', String(args.email).trim());
        if (typeof args.hospital === 'string') setMeta('hospital', args.hospital.slice(0, 80).trim());
        if (typeof args.address === 'string') setMeta('address', args.address.slice(0, 200).trim());
        return json(res, 200, { ok: true });
      }
      if (op === 'depts') { const d = cleanDepts(args.depts); if (!d) return json(res, 400, { error: 'every department needs a name (at most 30)' }); setMeta('depts', JSON.stringify(d)); return json(res, 200, { ok: true }); }
      if (!OPS[op]) return json(res, 400, { error: 'unknown op' });
      const tok = (id) => all().find((x) => x.id === id)?.token ?? null;
      const before = op === 'callNext' ? all().find((x) => x.dept === args.dept && x.status === 'waiting')?.token ?? null : tok(args.id);
      OPS[op](args); broadcast();
      audit(user.who, op === 'update' ? `update ${Object.keys(args.patch || {}).join('+')}${args.patch?.status ? ' ' + args.patch.status : ''}` : op, before); // token numbers only: no names or complaints in the log
      return json(res, 200, { ok: true });
    }
    json(res, 404, { error: 'not found' });
  } catch (e) { json(res, 400, { error: String(e.message || e) }); }
}).listen(PORT, '0.0.0.0', () => console.log(`Bina Line queue server on :${PORT} (db ${DB})`));
