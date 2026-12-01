// ARCHITECT — Dec 1: shortcut registry (Toolbar shortcuts + Blueprint shortcuts).
// One place that knows every customisable key, so Settings → Shortcuts can flag a clash before saving.
//   · Toolbar shortcuts: each canvas tool has a default key (V, H, N, T …). Change or clear one, or restore
//     the defaults; saved on your account (prefs.toolKeys) and applied at once on every open canvas.
//   · Blueprint shortcuts: a key that opens one specific Blueprint in place (prefs.bpKeys: { boardId: key }).
// None of them fire while you're typing in a text box, an editor, or a chat composer.
import { getPref, setPref } from '../data/prefs.js';

export const TOOL_DEFS = [
  { id: 'select', label: 'Select', def: 'V' },
  { id: 'hand', label: 'Hand (pan)', def: 'H' },
  { id: 'sticky', label: 'Sticky note', def: 'N' },
  { id: 'text', label: 'Text', def: 'T' },
  { id: 'shape', label: 'Shapes', def: 'S' },
  { id: 'ellipse', label: 'Ellipse', def: 'O' },
  { id: 'line', label: 'Connector', def: 'L' },
  { id: 'arrow', label: 'Arrow', def: 'A' },
  { id: 'pen', label: 'Draw', def: 'P' },
  { id: 'frame', label: 'Frame', def: 'F' },
  { id: 'border', label: 'Border', def: 'B' },
  { id: 'upload', label: 'Upload', def: 'U' },
  { id: 'embed', label: 'Embed a link', def: 'K' },
  { id: 'grid', label: 'Show / hide grid', def: 'G' },
];

/** "Alt+1", "Ctrl+Shift+K", "G" — layout-independent for letters and digits. */
export function comboOf(e) {
  let key = e.key;
  if (/^Key[A-Z]$/.test(e.code)) key = e.code.slice(3);
  else if (/^Digit\d$/.test(e.code)) key = e.code.slice(5);
  else if (key === ' ') key = 'Space';
  else if (key.length === 1) key = key.toUpperCase();
  const mods = [e.ctrlKey && 'Ctrl', e.metaKey && 'Cmd', e.altKey && 'Alt', e.shiftKey && 'Shift'].filter(Boolean);
  return [...mods, key].join('+');
}

/** Typing somewhere (a text field, an editor, a chat composer)? Shortcuts stay out of the way. */
export function typingIn(t) {
  const a = t && t.nodeType === 1 ? t : document.activeElement;
  if (!a || a === document.body) return false;
  return !!(a.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.closest?.('[contenteditable="true"], [contenteditable=""], [role="textbox"]'));
}

/* ---------------- toolbar ---------------- */
export function toolKeys() {
  const saved = getPref('toolKeys', null) || {};
  const out = {};
  for (const t of TOOL_DEFS) out[t.id] = t.id in saved ? saved[t.id] : t.def;
  return out;
}
export const toolKey = (id) => toolKeys()[id] || null;
export function toolForCombo(combo) {
  const k = toolKeys();
  return Object.keys(k).find((id) => k[id] && k[id] === combo) || null;
}
export async function setToolKey(id, combo) {
  const saved = { ...(getPref('toolKeys', null) || {}) };
  const def = TOOL_DEFS.find((t) => t.id === id)?.def ?? null;
  if ((combo || null) === def) delete saved[id]; else saved[id] = combo || null;
  await setPref('toolKeys', Object.keys(saved).length ? saved : null);
  window.dispatchEvent(new Event('architect:toolkeys'));
}
export async function resetToolKeys(id = null) {
  let saved = { ...(getPref('toolKeys', null) || {}) };
  if (id) delete saved[id]; else saved = {};
  await setPref('toolKeys', Object.keys(saved).length ? saved : null);
  window.dispatchEvent(new Event('architect:toolkeys'));
}

/* ---------------- Blueprints ---------------- */
export const bpKeys = () => ({ ...(getPref('bpKeys', null) || {}) });
export function bpForCombo(combo) {
  const k = bpKeys();
  return Object.keys(k).find((id) => k[id] && k[id] === combo) || null;
}
export async function setBpKey(id, combo) {
  const k = bpKeys();
  if (combo) k[id] = combo; else delete k[id];
  await setPref('bpKeys', Object.keys(k).length ? k : null);
  window.dispatchEvent(new Event('architect:bpkeys'));
}

/* ---------------- clashes ---------------- */
// Keys Architect uses that aren't customisable here. Plain letters/digits on the canvas also belong to
// camera points and object keys you set yourself — those are checked by the Space when you assign them.
const FIXED = [
  ['X', 'Kami (open / close)'], ['Alt+K', 'Kami (open / close)'], ['Alt+M', 'Kami (talk)'], ['Alt+S', 'Kami settings'], ['Alt+N', 'Kami new conversation'],
  ['E', 'Emergency Room (E + R)'], ['R', 'Emergency Room (E + R)'], ['Ctrl+Shift+V', 'Voice Chat'], ['Cmd+Shift+V', 'Voice Chat'],
  ['Ctrl+Z', 'Undo'], ['Cmd+Z', 'Undo'], ['Ctrl+Shift+Z', 'Redo'], ['Cmd+Shift+Z', 'Redo'], ['Ctrl+C', 'Copy'], ['Ctrl+V', 'Paste'], ['Ctrl+A', 'Select all'],
  ['Shift+1', 'Zoom to fit'], ['Shift+2', 'Zoom to selection'], ['Delete', 'Delete'], ['Backspace', 'Delete'], ['Escape', 'Cancel'], ['Enter', 'Edit'], ['Space', 'Pan'],
];
/**
 * Who already uses this key? Returns { kind, id, label } or null. `self` = { kind, id } being assigned.
 * appActions: [{ id, label }] and appKeysNow: { id: key } from the Space's app shortcuts (Settings → Shortcuts).
 */
export function clashFor(combo, self, { appActions = [], appKeysNow = {}, bpNames = {} } = {}) {
  if (!combo) return null;
  const tk = toolKeys();
  for (const t of TOOL_DEFS) if (tk[t.id] === combo && !(self.kind === 'tool' && self.id === t.id)) return { kind: 'tool', id: t.id, label: `the ${t.label} tool` };
  for (const a of appActions) if (appKeysNow[a.id] === combo && !(self.kind === 'app' && self.id === a.id)) return { kind: 'app', id: a.id, label: a.label };
  const bk = bpKeys();
  for (const id of Object.keys(bk)) if (bk[id] === combo && !(self.kind === 'bp' && self.id === id)) return { kind: 'bp', id, label: `the Blueprint “${bpNames[id] || 'Untitled'}”` };
  const fixed = FIXED.find(([k]) => k === combo);
  if (fixed) return { kind: 'fixed', id: combo, label: fixed[1] };
  return null;
}
