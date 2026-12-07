// ARCHITECT — Kami relay (Nov 29h; Nov 30: streams answers, accepts every NVIDIA key shape). Vercel Function (Node.js runtime) at /api/kami.
// NVIDIA's API (integrate.api.nvidia.com) refuses requests made straight from a browser (no CORS), so Kami
// sends NVIDIA calls here and this forwards them. Your key travels in the request's Authorization header and
// is never stored. Only NVIDIA's chat and model-list endpoints are reachable, and only from your own site.
export const config = { maxDuration: 60 }; // big NVIDIA models can take a while to answer

const TARGETS = {
  nvidia: {
    chat: { method: 'POST', url: 'https://integrate.api.nvidia.com/v1/chat/completions' },
    models: { method: 'GET', url: 'https://integrate.api.nvidia.com/v1/models' },
  },
};

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });

async function handler(req) {
  const url = new URL(req.url);
  // same site only: browsers always send Origin on POST and on cross-site GET
  const origin = req.headers.get('origin');
  if (origin && new URL(origin).host !== url.host) return json(403, { error: { message: 'Not allowed from this origin.' } });

  const t = TARGETS[url.searchParams.get('to')]?.[url.searchParams.get('path')];
  if (!t) return json(404, { error: { message: 'Unknown relay target.' } });
  if (req.method !== t.method) return json(405, { error: { message: `Use ${t.method}.` } });
  const auth = req.headers.get('authorization') || '';
  // NVIDIA issues keys in more than one shape (nvapi-…, bearer_…); only check it looks like a token
  if (!/^Bearer\s+[\w.~+\/=-]{10,400}$/.test(auth)) return json(401, { error: { message: 'Missing or malformed NVIDIA key.' } });

  let body, stream = false;
  if (t.method === 'POST') {
    body = await req.text();
    if (body.length > 4_000_000) return json(413, { error: { message: 'Request too large.' } });
    try { const b = JSON.parse(body); stream = b.stream === true; body = JSON.stringify(b); } catch { return json(400, { error: { message: 'Bad JSON.' } }); }
  }
  try {
    const res = await fetch(t.url, {
      method: t.method,
      headers: { Authorization: auth, Accept: stream ? 'text/event-stream' : 'application/json', ...(body ? { 'Content-Type': 'application/json' } : {}) },
      body,
    });
    const type = res.headers.get('content-type') || 'application/json';
    // streamed answers are passed straight through, chunk by chunk, so text appears as it's written
    if (stream && res.ok && res.body && /event-stream/i.test(type)) {
      return new Response(res.body, { status: 200, headers: { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', 'X-Accel-Buffering': 'no' } });
    }
    return new Response(await res.text(), { status: res.status, headers: { 'Content-Type': type, 'Cache-Control': 'no-store' } });
  } catch {
    return json(502, { error: { message: 'Couldn’t reach NVIDIA.' } });
  }
}

export const GET = handler;
export const POST = handler;
