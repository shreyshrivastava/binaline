// Runs the emergency test set through Seva's rules (the same extract() the kiosk uses; the LLM can only add emergencies, so this is the floor).
// Run: node eval/emergency.mjs
import { readFileSync } from 'node:fs';
import { extract, newSession, turn } from '../src/engine.js';

const { cases } = JSON.parse(readFileSync(new URL(process.argv[2] || './emergency-cases.json', import.meta.url)));
const em = cases.filter((c) => c.emergency), ok = cases.filter((c) => !c.emergency);
// What the kiosk actually does with the first answer: 'emergency' (red screen) or 'risk' (straight to a person) both get the patient seen now
const ev = (t) => turn(newSession('hinglish'), t).event;
const urgent = (t) => ['emergency', 'risk'].includes(ev(t));
const missed = em.filter((c) => !urgent(c.text));
const falseAlarms = ok.filter((c) => urgent(c.text));
const redOnly = em.filter((c) => ev(c.text) === 'emergency').length;
const pct = (a, b) => `${((100 * a) / b).toFixed(1)}%`;
const by = (k) => { const e = em.filter((c) => c.kind === k); return `${e.filter((c) => !missed.includes(c)).length}/${e.length}`; };
console.log(`cases: ${cases.length} (${em.length} emergencies, ${ok.length} routine)`);
console.log(`caught: direct ${by('direct')}, indirect ${by('indirect')}`);
console.log(`red emergency screen: ${redOnly}/${em.length}; sent to a person as possible emergency: ${em.length - missed.length - redOnly}`);
console.log(`MISS RATE (false negatives): ${missed.length}/${em.length} = ${pct(missed.length, em.length)}`);
console.log(`sent to staff without need (routine): ${falseAlarms.length}/${ok.length} = ${pct(falseAlarms.length, ok.length)}`);
missed.forEach((c) => console.log(`  missed [${c.kind}]: ${c.text}`));
falseAlarms.forEach((c) => console.log(`  false alarm: ${c.text}`));
