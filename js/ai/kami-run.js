// ARCHITECT — Kami's multi-step runs (Dec 3).
// One request can take several steps, even with a model that only answers one turn at a time. Architect holds
// the run: Kami proposes ONE next step, Architect checks the step and its target, carries it out, and hands the
// real result to the next model call. The run ends when Kami says it's finished (or after a step limit), and the
// report is built from what Architect actually saw happen — Kami can't claim a save that didn't land.
//   · The target is fixed when the run starts (a snapshot of what you had selected), so clicking elsewhere while
//     it runs changes nothing.
//   · "this" with several possible matches → Kami asks which one instead of guessing.
//   · Every write gets a key; retrying a step whose write already succeeded doesn't write again.
//   · Writes go through the same paths the app uses (Kami's hands; the Fleeting timeline's own add), and a new
//     moment is read back before it's reported as saved.

import { activeSnapshot, fleetingTimeline, ACTIONS_FOR } from './kami-context.js';
import { complete, knowledgeFor } from './kami-brain.js';
import { runActions, ACTIONS_PROMPT } from './kami-hands.js';

const MAX_STEPS = 7;

/** Should this request run as a multi-step operation? */
export function wantsRun(text, snap = activeSnapshot()) {
  const t = String(text || '').toLowerCase();
  const deictic = /\b(this|that|these|those|it|selected|selection)\b/.test(t) && snap.items.length > 0;
  const moments = /\b(fleeting|moments?|worldwright|reflection|journal)\b/.test(t);
  const chain = /\b(compare|then|and (add|save|write|create|put|log|make))\b/.test(t);
  return deictic || moments || chain;
}

const describeItem = (x) => `${x.type}${x.name ? ` “${x.name}”` : ''}${x.chat ? ` in the Variables chat “${x.chat}”` : ''}${x.id ? ` [id ${x.id}]` : ''}`;

function stepPrompt(goal, snap, steps, me) {
  const target = snap.items.length
    ? snap.items.map((x, i) => `${i + 1}. ${describeItem(x)} — can: ${(ACTIONS_FOR[x.type] || ['read']).join(', ')}`).join('\n')
    : '(nothing selected)';
  const done = steps.length
    ? steps.map((s, i) => `Step ${i + 1}: ${JSON.stringify(s.step)}\nResult: ${s.ok ? 'OK' : 'FAILED'} — ${s.summary}`).join('\n\n')
    : '(no steps yet)';
  return `You are Kami, running a multi-step operation inside Architect for ${me?.username || 'the user'}. Architect carries out each step and shows you the REAL result. You only ever propose the NEXT single step.

THE REQUEST: ${goal}

WHERE THE USER IS: ${snap.view}${snap.place ? ` · ${snap.place}` : ''}
THE TARGET (fixed when this started — always use it for "this"/"it", even if the screen changes):
${target}

STEPS SO FAR:
${done}

Reply with ONE fenced block and nothing else:
\`\`\`step
{"do": "...", ...}
\`\`\`
Steps you can propose:
- {"do":"read_target","n":1} — the full content of target n
- {"do":"read_moments","day":"today"|"YYYY-MM-DD"} — the Fleeting Moments (Worldwright) of that day, with times and Set-Points
- {"do":"search","q":"..."} — search Architect (Variables chats, Path, Blueprints, Spaces) for passages
- {"do":"add_moment","text":"...","time":"HH:MM"?} — add ONE new moment to today's Fleeting Moments (keep it short)
- {"do":"act","action":{...}} — one of Kami's hands actions (below), e.g. add a note to a chat
- {"do":"ask","question":"..."} — when the request is ambiguous (e.g. "this" could be several objects): ask, don't guess
- {"do":"finish","report":"..."} — when the request is done (or can't be): a short spoken report of what you did and found
Rules: read before you compare; never repeat a write that already succeeded; if a step failed, either try a different way once or finish and say exactly what didn't happen. Never say something was saved unless its step result says OK.

${ACTIONS_PROMPT.split('\n').filter((l) => /^- /.test(l)).join('\n')}`;
}

const STEP_FENCE = /```(?:step|json)?\s*([\s\S]*?)```/i;
function parseStep(text) {
  const m = String(text || '').match(STEP_FENCE);
  const raw = (m ? m[1] : String(text || '')).trim();
  try { const j = JSON.parse(raw.slice(raw.indexOf('{'), raw.lastIndexOf('}') + 1)); return j && typeof j.do === 'string' ? j : null; } catch { return null; }
}
const keyOf = (step) => JSON.stringify(step, Object.keys(step).sort());

/**
 * Run a request as steps. Returns { report, steps, writes:{ok:[...], failed:[...]}, asked? }.
 * onStep(label) shows progress. The snapshot is taken by the caller when the request starts.
 */
export async function runTask(goal, { snap = activeSnapshot(), me = null, onStep = () => {} } = {}) {
  // "this" with several things selected → ask which, before any model call
  if (/\b(this|it)\b/i.test(goal) && !/\b(these|those|all)\b/i.test(goal) && snap.items.length > 1) {
    const opts = snap.items.slice(0, 6).map((x, i) => `${i + 1}. ${describeItem(x).replace(/ \[id [^\]]+\]/, '')}`).join('\n');
    return { asked: true, report: `Which one do you mean?\n${opts}`, steps: [], writes: { ok: [], failed: [] } };
  }
  const steps = [];
  const doneWrites = new Map(); // key → result (a retried write never runs twice)
  const writes = { ok: [], failed: [] };
  let report = null;
  for (let n = 0; n < MAX_STEPS && report == null; n++) {
    onStep(n === 0 ? 'Thinking…' : `Step ${n + 1}…`);
    let reply;
    try { ({ text: reply } = await complete(stepPrompt(goal, snap, steps, me), [{ role: 'user', content: n === 0 ? goal : 'Next step.' }])); }
    catch (e) { steps.push({ step: { do: 'model' }, ok: false, summary: e?.message || 'The model did not answer.' }); break; }
    const step = parseStep(reply);
    if (!step) { steps.push({ step: { do: 'unreadable' }, ok: false, summary: 'That reply was not a step. Reply with one ```step block.' }); continue; }
    const k = keyOf(step);
    if (doneWrites.has(k)) { steps.push({ step, ok: true, summary: `Already done earlier in this run — not repeated. ${doneWrites.get(k)}` }); continue; }
    try {
      const r = await perform(step, snap);
      if (r.finish != null) { report = r.finish; break; }
      if (r.ask) return { asked: true, report: r.ask, steps, writes };
      steps.push({ step, ok: true, summary: r.summary });
      onStep(r.label || 'Working…');
      if (r.write) { doneWrites.set(k, r.summary); writes.ok.push(r.write); }
    } catch (e) {
      const msg = e?.message || String(e);
      steps.push({ step, ok: false, summary: msg });
      if (isWrite(step)) writes.failed.push(`${labelOf(step)} — ${msg}`);
    }
  }
  // The report is checked against what really happened: no claimed saves that didn't land.
  const facts = [];
  const tidy = (list) => list.map((x) => String(x).replace(/[.\s]+$/, '')).join('; ');
  if (writes.ok.length) facts.push(`Done: ${tidy(writes.ok)}.`);
  if (writes.failed.length) facts.push(`Not done: ${tidy(writes.failed)}.`);
  let said = report || (steps.length ? 'I couldn’t finish that.' : 'I couldn’t start that.');
  if (writes.failed.length && /\b(added|saved|wrote|created|logged)\b/i.test(said) && !writes.ok.length) said = 'That didn’t save.';
  // links back to what it used, so the answer can be checked
  const go = [];
  const used = new Set(steps.filter((x) => x.ok).map((x) => x.step.do));
  if (used.has('read_moments') || used.has('add_moment')) go.push({ where: 'Fleeting Moments', go: { kind: 'space' } });
  if (used.has('read_target')) for (const x of snap.items.filter((i) => i.entryId).slice(0, 2)) go.push({ where: `Variables › ${x.chat}`, go: { kind: 'var', entry: x.entryId } });
  return { report: [said, ...facts].join('\n'), steps, writes, go };
}

const WRITES = new Set(['add_moment', 'act']);
const isWrite = (s) => WRITES.has(s.do);
const labelOf = (s) => (s.do === 'add_moment' ? `add the moment “${String(s.text || '').slice(0, 60)}”` : s.do === 'act' ? (s.action?.do || 'action').replace(/_/g, ' ') : s.do);

async function perform(step, snap) {
  switch (step.do) {
    case 'finish': return { finish: String(step.report || 'Done.') };
    case 'ask': return { ask: String(step.question || 'Which one do you mean?') };
    case 'read_target': {
      const i = Math.max(1, Number(step.n) || 1) - 1;
      const x = snap.items[i];
      if (!x) throw new Error(snap.items.length ? `There is no target ${i + 1}.` : 'Nothing was selected when this started.');
      return { label: `Reading the ${x.type}…`, summary: `${describeItem(x)}:\n${x.text || x.url || '(no text)'}` };
    }
    case 'read_moments': {
      const fm = fleetingTimeline();
      if (!fm) throw new Error('Fleeting Moments isn’t open — open the Space so I can reach it.');
      const day = !step.day || step.day === 'today' ? fm.today() : String(step.day);
      const list = fm.read(day);
      return { label: 'Reading Fleeting Moments…', summary: list.length ? `${list.length} moment(s) on ${day}:\n${list.map((f) => `[${f.time} · ${f.setPoint}] ${f.text || `(${f.kind})`}${f.by ? ` — ${f.by}` : ''} {id ${f.id}}`).join('\n')}` : `No moments on ${day}.` };
    }
    case 'search': {
      const { context } = await knowledgeFor(String(step.q || ''), []);
      return { label: 'Searching Architect…', summary: String(context || '(nothing found)').slice(0, 6000) };
    }
    case 'add_moment': {
      const fm = fleetingTimeline();
      if (!fm) throw new Error('Fleeting Moments isn’t open — open the Space so I can add to it.');
      const r = fm.add({ text: step.text, time: step.time || null });
      // read it back before calling it saved
      await new Promise((res) => setTimeout(res, 120));
      if (!fm.has(r.id, r.day)) throw new Error('the moment didn’t appear on the timeline');
      return { label: 'Adding a moment…', summary: `Added at ${r.time} (${r.setPoint}) {id ${r.id}}`, write: `added a moment at ${r.time} (${r.setPoint}) to Fleeting Moments` };
    }
    case 'act': {
      const a = step.action && typeof step.action === 'object' ? step.action : null;
      if (!a?.do) throw new Error('No action given.');
      if (/^delete_/.test(a.do)) throw new Error('Deleting needs your confirmation — ask me directly.');
      const out = await runActions([a]);
      const r = out.results[0];
      if (!r) throw new Error('That action isn’t available.');
      if (!r.ok) throw new Error(r.error || 'it failed');
      return { label: r.label, summary: r.label, write: r.label };
    }
    default: throw new Error(`“${step.do}” isn’t a step I can run.`);
  }
}
