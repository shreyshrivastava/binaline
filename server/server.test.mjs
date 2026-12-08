// Queue server checks: hall view hides names, PIN guards staff, tokens are unique, end-of-day wipes. Run: node server/server.test.mjs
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
  const home = await (await post('/api/patients', { name: 'Home 1', age: 40, symptoms: 'fever', dept: 'Home test', status: 'booked' })).json();
  const walk = await (await post('/api/patients', { name: 'Walk 1', age: 40, symptoms: 'rash', dept: 'Home test' })).json();
  assert.equal(walk.ahead, 1, 'a patient booked from home counts in the line');
  await post('/api/op', { op: 'callNext', dept: 'Home test' }, '9876');
  const skin = (await (await get('/api/queue', '9876')).json()).filter((p) => p.dept === 'Home test');
  assert.deepEqual(skin.map((p) => p.status), ['booked', 'called'], 'call next skips a patient who has not arrived yet');
  assert.equal(skin[0].id, home.id);
  assert.equal((await post('/api/op', { op: 'endDay' }, '9876')).status, 200);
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
  assert.equal((await post('/api/setup', { pin: '12', hospital: 'X' })).status, 400, 'short PIN refused');
  assert.equal((await post('/api/setup', { pin: '4821', hospital: 'PHC Sitapur' })).status, 200);
  assert.equal((await post('/api/setup', { pin: '0000' })).status, 403, 'setup cannot be run twice');
  assert.deepEqual(await (await get('/api/setup')).json(), { needed: false, hospital: 'PHC Sitapur' });
  assert.equal((await get('/api/queue', '4821')).status, 200, 'chosen PIN works');
  assert.equal((await post('/api/op', { op: 'settings', newPin: '5555' }, '4821')).status, 200, 'PIN changed');
  assert.equal((await get('/api/queue', '4821')).status, 401, 'old PIN stops working');
  for (let i = 0; i < 3; i++) await get('/api/queue', '0000'); // plus the old-PIN try above = 4
  assert.equal((await get('/api/queue', '5555')).status, 200, 'right PIN still works after 4 wrong tries in a row');
  for (let i = 0; i < 5; i++) await get('/api/queue', '0000');
  assert.equal((await get('/api/queue', '5555')).status, 429, '5 wrong PINs lock login for a minute');
  console.log('queue server: all checks passed');
} finally { srv.kill(); }
