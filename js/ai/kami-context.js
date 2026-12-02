// ARCHITECT — what you're working on (Dec 3), for Kami.
// Canvases report what's active or selected here: the surface (Architect Space, a Blueprint, a Variables chat),
// and each object's identity and type — Note, Zone, YouTube embed, Radio, Message, Link, Image… Kami reads a
// snapshot of it when a request starts and keeps that snapshot as the operation's target, so clicking elsewhere
// while it runs can't change what it works on. Fleeting Moments instances register here too, so Kami can read
// and add moments through the same path the timeline itself uses.

let active = { surface: null, place: null, items: [], at: 0 };
const listeners = new Set();

/**
 * A canvas reports what's active / selected. items: [{ type, id, name?, text?, url?, chat?, entryId?, src? }]
 * An empty list from the surface that last reported clears it (a click on empty canvas).
 */
export function setActive(surface, place, items = []) {
  if (!items.length && active.surface && active.surface !== surface) return; // another surface's clear doesn't wipe this one
  active = { surface, place: place || null, items: items.slice(0, 20).map((x) => ({ ...x })), at: Date.now() };
  for (const fn of listeners) { try { fn(active); } catch {} }
}
export function onActive(fn) { listeners.add(fn); return () => listeners.delete(fn); }

/** A frozen copy: what the user is working on right now. */
export function activeSnapshot() {
  const view = document.querySelector('.sb-item[aria-current="page"]')?.dataset.v || (document.querySelector('.sbv-vars') ? 'variables' : 'space');
  return JSON.parse(JSON.stringify({ view, ...active }));
}

/** What a kind of object lets Kami do (so he only offers actions that apply). */
export const ACTIONS_FOR = {
  Note: ['read', 'compare', 'summarise', 'copy text into a chat or a moment'],
  Text: ['read', 'compare', 'summarise'],
  Message: ['read', 'compare', 'summarise', 'reply in its chat'],
  Zone: ['read what it holds', 'summarise it'],
  'YouTube embed': ['read its title and link', 'open the original'],
  Video: ['read its link'],
  Link: ['read its title and link', 'open it'],
  Image: ['see that it is an image (Kami cannot see the picture itself)'],
  Radio: ['play', 'pause', 'next', 'previous', 'volume'],
};

/* ---------------- Fleeting Moments: the timelines on screen ---------------- */
const fleeting = new Map(); // id → { name, read(day?), add({ text, m? }), days() }
export function registerFleeting(id, apiObj) { fleeting.set(id, apiObj); return () => { if (fleeting.get(id) === apiObj) fleeting.delete(id); }; }
export function fleetingTimeline() {
  // the board's own (background) timeline first — that's Worldwright's — then any other copy
  const all = [...fleeting.values()];
  return all.find((f) => f.primary) || all[0] || null;
}
