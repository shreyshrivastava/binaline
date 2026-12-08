// Same test set, but rules + the local LLM exactly as the kiosk runs them (the LLM may raise an emergency, never clear one).
// Needs Ollama on localhost:11434. Run: node eval/emergency-llm.mjs [cases.json] [model]
import { readFileSync } from 'node:fs';
import { extract, llmPrompt, mergeLLM } from '../src/engine.js';

const file = process.argv[2] || './emergency-cases.json', model = process.argv[3] || 'qwen2.5:1.5b';
const { cases } = JSON.parse(readFileSync(new URL(file, import.meta.url)));
async function parse(text) {
  const local = extract(text, 'symptoms');
  const r = await fetch('http://localhost:11434/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, stream: false, format: 'json', think: false, options: { temperature: 0 }, messages: [{ role: 'user', content: llmPrompt(text, 'symptoms') }] }) });
  try { return mergeLLM(local, JSON.parse((await r.json()).message.content)); } catch { return local; }
}
const res = [];
for (const c of cases) res.push({ ...c, got: (await parse(c.text)).emergency });
const em = res.filter((c) => c.emergency), ok = res.filter((c) => !c.emergency);
const missed = em.filter((c) => !c.got), fa = ok.filter((c) => c.got);
console.log(`${file} with ${model}: MISS RATE ${missed.length}/${em.length} = ${(100 * missed.length / em.length).toFixed(1)}%, false alarms ${fa.length}/${ok.length}`);
missed.forEach((c) => console.log(`  missed: ${c.text}`)); fa.forEach((c) => console.log(`  false alarm: ${c.text}`));
