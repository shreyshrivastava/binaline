// Patient queue lives on the queue server (server/index.mjs, SQLite on the hospital computer).
// Every screen gets it live over /api/events; staff screens send their password and get full records, the hall TV gets tokens only.
import { useEffect, useState } from 'react';

const PIN_KEY = 'binaline.pin';
export const getPin = () => { try { return sessionStorage.getItem(PIN_KEY) || ''; } catch { return ''; } };
const setPin = (p) => { try { p ? sessionStorage.setItem(PIN_KEY, p) : sessionStorage.removeItem(PIN_KEY); } catch { /* private mode */ } };

// One live stream per view: 'hall' (no names) or 'staff' (full, PIN)
export function useQueue(view = 'hall') {
  const [q, setQ] = useState([]);
  const [online, setOnline] = useState(true);
  useEffect(() => {
    const pin = view === 'staff' ? getPin() : '';
    const es = new EventSource(pin ? `/api/events?pin=${encodeURIComponent(pin)}` : '/api/events');
    es.onmessage = (e) => { setOnline(true); setQ(JSON.parse(e.data)); };
    es.onerror = () => setOnline(false); // EventSource reconnects by itself
    return () => es.close();
  }, [view]);
  return view === 'staff' ? [q, online] : q;
}

const post = async (path, body, pin) => {
  const r = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(pin && { 'X-Staff-Pin': pin }) }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
  return r.json();
};

// Kiosk: the server gives the token, so two kiosks never hand out the same number
export const addPatient = (p) => post('/api/patients', p);
export const renameOwn = (id, name) => post('/api/rename', { id, name });

// Staff only
export async function login(pin) {
  const r = await fetch('/api/queue', { headers: { 'X-Staff-Pin': pin } });
  if (r.ok) setPin(pin);
  return r.ok;
}
export const logout = () => setPin('');
const op = (o, args = {}) => post('/api/op', { op: o, ...args }, getPin());
export const update = (id, patch) => op('update', { id, patch });
export const rename = (id, name) => op('rename', { id, name });
export const callNext = (dept) => op('callNext', { dept });
export const resetQueue = () => op('reset');
export const endDay = () => op('endDay');

// First-run setup: a fresh install has no staff PIN until someone at the hospital sets one
export const getSetup = () => fetch('/api/setup', { headers: getPin() ? { 'X-Staff-Pin': getPin() } : {} }).then((r) => r.json());
export async function setup(pin, hospital, address, email) { const r = await post('/api/setup', { pin, hospital, address, email }); setPin(pin); return r; }
// Start over: forgets the PIN, hospital name and today's records (PIN, or the recovery code from Forgot PIN)
export async function newSetup(code) { await (code ? post('/api/recover', { code, fresh: true }) : op('newSetup')); setPin(''); }
// Forgot the PIN: the recovery code from setup sets a new one; returns the next recovery code
export async function recover(code, newPin) { const r = await post('/api/recover', { code, newPin }); setPin(newPin); return r.recovery; }
export async function saveSettings({ hospital, address, email, newPin }) { await op('settings', { hospital, address, email, ...(newPin && { newPin }) }); if (newPin) setPin(newPin); }
// Admin only: one account per staff member, and the log of who did what
export const addStaff = (name, password) => op('staff', { add: { name, password } });
export const removeStaff = (name) => op('staff', { remove: name });
export const getLog = () => op('log');
export const saveDepts = (depts) => op('depts', { depts });
