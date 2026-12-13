// Queue server checks: hall view hides names, passwords guard staff, tokens are unique, end-of-day wipes. Run: node server/server.test.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import assert from 'node:assert/strict';

const dir = mkdtempSync(join(tmpdir(), 'binaq-')), DB = join(dir, 'q.db'), PORT = 3900 + Math.floor(Math.random() * 90), U = `http://127.0.0.1:${PORT}`;
const start = (env = { STAFF_PIN: '9876' }, db = DB) => new Promise((ok) => { const p = spawn(process.execPath, ['server/index.mjs'], { env: { ...process.env, STAFF_PIN: '', API_PORT: PORT, DB_PATH: db, ...env } }); p.stdout.on('data', (d) => String(d).includes('queue server') && ok(p)); });
const get = (path, pin) => fetch(U + path, { headers: pin ? { 'X-Staff-Pin': pin } : {} });
const post = (path, body, pin) => fetch(U + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(pin && { 'X-Staff-Pin': pin }) }, body: JSON.stringify(body) });

let srv = await start();
try {
  assert.equal((await (await get('/api/queue')).json()).length, 0, 'a new install has no patients, not even samples');
  await post('/api/op', { op: 'reset' }, '9876');
  const hall = await (await get('/api/queue')).json();
  assert.ok(hall.length > 0 && hall.every((p) => !('name' in p) && !('symptoms' in p) && !('summary' in p)), 'hall view must carry no names or complaints');
  assert.equal((await get('/api/queue', '0000')).status, 401, 'wrong PIN rejected');
  assert.equal((await post('/api/op', { op: 'endDay' })).status, 401, 'staff op without PIN rejected');
  assert.equal((await post('/api/op', { op: 'endDay' }, '1111')).status, 401, 'staff op with wrong PIN rejected');

  const [a, b] = await Promise.all([1, 2].map((i) => post('/api/patients', { name: `Test ${i}`, age: 30, symptoms: 'fever', dept: 'General Medicine' }).then((r) => r.json())));
  assert.notEqual(a.token, b.token, 'two kiosks at once get different tokens');
  assert.ok(!('name' in a), 'kiosk reply carries only its ticket');
  const full = await (await get('/api/queue', '9876')).json();
  assert.ok(full.some((p) => p.name === 'Test 1'), 'staff sees names');

  assert.equal((await post('/api/rename', { id: a.id, name: 'Test One' })).status, 200, 'patient fixes own name');
  const depts = [{ name: 'General Medicine', open: true, floor: 1, room: '12', doctors: [{ name: 'Dr. Anita Sharma', open: true }, { name: '', open: true }] }, { name: 'Dental', open: false, floor: 99 }];
  assert.equal((await post('/api/op', { op: 'depts', depts })).status, 401, 'departments need the staff PIN');
  assert.equal((await post('/api/op', { op: 'depts', depts: [{ name: '' }] }, '9876')).status, 400, 'a department needs a name');
  assert.equal((await post('/api/op', { op: 'depts', depts }, '9876')).status, 200);
  assert.deepEqual((await (await get('/api/setup')).json()).depts, [{ name: 'General Medicine', open: true, floor: 1, room: '12', doctors: [{ name: 'Dr. Anita Sharma', open: true }] }, { name: 'Dental', open: false, floor: null, room: null, doctors: [] }], 'kiosk reads departments, doctors, floor and room; blank doctor and bad floor dropped');
  const g = await (await post('/api/patients', { name: 'Geeta', age: 40, gender: 'F', doctor: 'Anita Sharma', dept: 'General Medicine' })).json();
  const gr = (await (await get('/api/queue', '9876')).json()).find((p) => p.id === g.id);
  assert.equal(gr.gender, 'F'); assert.equal(gr.doctor, 'Anita Sharma');
  assert.equal((await (await get('/api/queue')).json()).find((p) => p.id === g.id).doctor, undefined, 'hall view carries no doctor or gender');
  const home = await (await post('/api/patients', { name: 'Home 1', age: 40, symptoms: 'fever', dept: 'Home test', status: 'booked' })).json();
  const walk = await (await post('/api/patients', { name: 'Walk 1', age: 40, symptoms: 'rash', dept: 'Home test' })).json();
  assert.equal(walk.ahead, 1, 'a patient booked from home counts in the line');
  await post('/api/op', { op: 'callNext', dept: 'Home test' }, '9876');
  const skin = (await (await get('/api/queue', '9876')).json()).filter((p) => p.dept === 'Home test');
  assert.deepEqual(skin.map((p) => p.status), ['booked', 'called'], 'call next skips a patient who has not arrived yet');
  assert.equal(skin[0].id, home.id);
  assert.equal((await post('/api/op', { op: 'endDay' }, '9876')).status, 200);
  // urgent patients go ahead in their department; same urgency is first come first served
  const g1 = await (await post('/api/patients', { name: 'Green 1', dept: 'Skin', urgency: 'green' })).json();
  const g2 = await (await post('/api/patients', { name: 'Green 2', dept: 'Skin', urgency: 'green' })).json();
  const am = await (await post('/api/patients', { name: 'Amber', dept: 'Skin', urgency: 'amber' })).json();
  assert.equal(am.ahead, 0, 'an urgent patient has nobody ahead of the routine ones');
  assert.equal((await (await get(`/api/track?t=${g2.token}`)).json()).ahead, 2, 'the urgent patient now counts as ahead of a routine one');
  await post('/api/op', { op: 'callNext', dept: 'Skin' }, '9876');
  assert.equal((await (await get('/api/queue', '9876')).json()).find((p) => p.status === 'called')?.id, am.id, 'call next takes the urgent patient first');
  assert.equal((await (await get(`/api/track?t=${g1.token}`)).json()).ahead, 0);
  await post('/api/op', { op: 'endDay' }, '9876');
  assert.equal((await (await get('/api/queue')).json()).length, 0, 'end day deletes every record');

  // automatic purge: records from an earlier day are gone when the server starts
  await post('/api/patients', { name: 'Yesterday', dept: 'ENT' });
  srv.kill(); await new Promise((r) => srv.on('exit', r));
  const db = new DatabaseSync(DB); db.prepare("UPDATE meta SET v = 'Mon Jan 01 2001' WHERE k = 'day'").run(); db.close();
  srv = await start();
  assert.equal((await (await get('/api/queue')).json()).length, 0, 'new day starts with no patient records');
  // first-run setup on a fresh install with no STAFF_PIN
  srv.kill(); await new Promise((r) => srv.on('exit', r));
  srv = await start({}, join(dir, 'fresh.db'));
  assert.equal((await (await get('/api/setup')).json()).needed, true, 'fresh install asks for setup');
  assert.equal((await post('/api/op', { op: 'endDay' }, '1234')).status, 401, 'no default PIN before setup');
  assert.equal((await post('/api/setup', { pin: '4821', hospital: 'X' })).status, 400, 'a 4-digit PIN is refused: passwords need 12+ characters');
  assert.equal((await post('/api/setup', { pin: 'password1234', hospital: 'X' })).status, 400, 'a common password is refused');
  assert.equal((await post('/api/setup', { pin: 'PHC Sitapur Hospital', hospital: 'PHC Sitapur Hospital' })).status, 400, 'the hospital name is refused as a password');
  assert.equal((await post('/api/setup', { pin: 'seva opd ward three', hospital: 'X', email: 'not-an-email' })).status, 400, 'a bad email is refused');
  assert.equal((await (await get('/api/setup')).json()).needed, true, 'a refused setup leaves the install unset');
  const setupRes = await post('/api/setup', { pin: 'seva opd ward three', hospital: 'PHC Sitapur', address: 'Station Road, Sitapur', email: 'cmo.sitapur@example.in' });
  assert.equal(setupRes.status, 200);
  const setupBody = await setupRes.json(); let code = setupBody.recovery;
  assert.ok(Array.isArray(setupBody.ips), 'setup returns this computer\'s network addresses for the screen links');
  assert.match(code, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/, 'setup returns a one-time recovery code');
  assert.ok(!JSON.stringify(new DatabaseSync(join(dir, 'fresh.db')).prepare('SELECT v FROM meta').all()).includes(code) , 'recovery code stored hashed, never as text');
  assert.equal((await post('/api/setup', { pin: '0000' })).status, 403, 'setup cannot be run twice');
  assert.deepEqual(await (await get('/api/setup')).json(), { needed: false, hospital: 'PHC Sitapur', address: 'Station Road, Sitapur', depts: null }, 'the public setup view has no email');
  assert.equal((await get('/api/queue', 'seva opd ward three')).status, 200, 'chosen password works');
  const adm = await (await get('/api/setup', 'seva opd ward three')).json();
  assert.equal(adm.email, 'cmo.sitapur@example.in', 'admin sees the institution email'); assert.equal(adm.admin, true);
  // staff accounts: one password per person, admin-only settings, and a log of who did what
  assert.equal((await post('/api/op', { op: 'staff', add: { name: 'Rekha', password: 'short' } }, 'seva opd ward three')).status, 400, 'staff passwords follow the same rules');
  assert.equal((await post('/api/op', { op: 'staff', add: { name: 'Rekha', password: 'seva opd ward three' } }, 'seva opd ward three')).status, 400, 'each person needs their own password');
  assert.equal((await post('/api/op', { op: 'staff', add: { name: 'Rekha', password: 'mango lassi counter' } }, 'seva opd ward three')).status, 200);
  assert.equal((await post('/api/op', { op: 'staff', add: { name: 'rekha', password: 'another long one here' } }, 'seva opd ward three')).status, 400, 'names must differ');
  const st = await (await get('/api/setup', 'mango lassi counter')).json();
  assert.equal(st.who, 'Rekha'); assert.equal(st.admin, false); assert.equal(st.email, undefined, 'staff do not see admin details');
  assert.equal((await post('/api/op', { op: 'settings', hospital: 'Y' }, 'mango lassi counter')).status, 403, 'staff cannot change settings');
  assert.equal((await post('/api/op', { op: 'log' }, 'mango lassi counter')).status, 403, 'staff cannot read the log');
  const t = await (await post('/api/patients', { name: 'Log Test', dept: 'ENT' })).json();
  assert.equal((await post('/api/op', { op: 'update', id: t.id, patch: { status: 'done' } }, 'mango lassi counter')).status, 200, 'staff can work the queue');
  const log = await (await post('/api/op', { op: 'log' }, 'seva opd ward three')).json();
  assert.ok(log.some((l) => l.who === 'Rekha' && l.token === t.token && /done/.test(l.op)), 'the log says who marked which token done');
  assert.ok(!JSON.stringify(log).includes('Log Test'), 'the log carries token numbers, never patient names');
  assert.equal((await post('/api/op', { op: 'staff', remove: 'Rekha' }, 'seva opd ward three')).status, 200);
  assert.equal((await get('/api/queue', 'mango lassi counter')).status, 401, 'a removed account stops working');
  assert.equal((await post('/api/op', { op: 'settings', newPin: 'neem tree corridor' }, 'seva opd ward three')).status, 200, 'PIN changed');
  assert.equal((await get('/api/queue', 'seva opd ward three')).status, 401, 'old PIN stops working');
  for (let i = 0; i < 3; i++) await get('/api/queue', '0000'); // plus the old-PIN try above = 4
  assert.equal((await get('/api/queue', 'neem tree corridor')).status, 200, 'right PIN still works after 4 wrong tries in a row');
  // forgot the PIN: the recovery code sets a new one, and is replaced after use
  assert.equal((await post('/api/recover', { code: 'AAAA-BBBB-CCCC', newPin: '1111' })).status, 401, 'wrong recovery code refused');
  const rec = await post('/api/recover', { code: code.toLowerCase().replace(/-/g, ' '), newPin: 'blue gate pharmacy' });
  assert.equal(rec.status, 200, 'recovery code works, typed in any case or spacing');
  const code2 = (await rec.json()).recovery;
  assert.ok(code2 && code2 !== code, 'a new recovery code replaces the used one');
  assert.equal((await get('/api/queue', 'blue gate pharmacy')).status, 200, 'new PIN works after recovery');
  assert.equal((await post('/api/recover', { code, newPin: '3333' })).status, 401, 'a used recovery code stops working');
  // a new setup from the screen: with the PIN (Settings) or the recovery code (Forgot PIN)
  assert.equal((await post('/api/op', { op: 'newSetup' }, '0000')).status, 401, 'new setup needs the PIN');
  assert.equal((await post('/api/op', { op: 'newSetup' }, 'blue gate pharmacy')).status, 200);
  assert.deepEqual(await (await get('/api/setup')).json(), { needed: true, hospital: '', address: '', depts: null }, 'new setup from Settings brings back setup');
  let r2 = await (await post('/api/setup', { pin: 'blue gate pharmacy', hospital: 'PHC Sitapur' })).json();
  assert.equal((await post('/api/recover', { code: 'AAAA-BBBB-CCCC', fresh: true })).status, 401, 'fresh start needs the right code');
  assert.equal((await post('/api/recover', { code: r2.recovery, fresh: true })).status, 200);
  assert.equal((await (await get('/api/setup')).json()).needed, true, 'recovery code can start a new setup');
  await post('/api/setup', { pin: 'blue gate pharmacy', hospital: 'PHC Sitapur' });
  // lost both: a new setup from the hospital computer wipes PIN, name and records
  srv.kill(); await new Promise((r) => srv.on('exit', r));
  await new Promise((ok) => spawn(process.execPath, ['server/index.mjs', '--new-setup'], { env: { ...process.env, STAFF_PIN: '', DB_PATH: join(dir, 'fresh.db') } }).on('exit', ok));
  srv = await start({}, join(dir, 'fresh.db'));
  assert.deepEqual(await (await get('/api/setup')).json(), { needed: true, hospital: '', address: '', depts: null }, '--new-setup brings back the setup screen');
  assert.equal((await get('/api/queue', 'blue gate pharmacy')).status, 401, 'old PIN gone after a new setup');
  await post('/api/setup', { pin: 'neem tree corridor', hospital: 'PHC Sitapur' });
  for (let i = 0; i < 5; i++) await get('/api/queue', '0000');
  assert.equal((await get('/api/queue', 'neem tree corridor')).status, 429, '5 wrong PINs lock login for a minute');
  console.log('queue server: all checks passed');
} finally { srv.kill(); }
