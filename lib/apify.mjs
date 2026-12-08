// ForexFactory calendar via the Apify actor pintostudio/trader-calendar-forexfactory-com.
// Billed per result, so every call is filtered to USD + high impact and kept rare.
const ACT = 'https://api.apify.com/v2/acts/pintostudio~trader-calendar-forexfactory-com/run-sync-get-dataset-items';

function norm(it) {
  let ms = NaN;
  const ts = it.timestamp;
  if (ts !== undefined && ts !== null && ts !== '') {
    const n = Number(ts);
    ms = Number.isFinite(n) ? (n < 1e11 ? n * 1000 : n) : Date.parse(ts);
  }
  if (!Number.isFinite(ms) && it.date) ms = Date.parse(`${String(it.date).slice(0, 10)}T12:00:00Z`);
  return { title: it.title || '', ms, actual: it.actual, forecast: it.forecast, previous: it.previous };
}

export async function ffEvents(fetchImpl, token, input) {
  const r = await fetchImpl(ACT, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ currencies: ['USD'], impacts: ['high'], timezone: 'UTC', ...input }),
  });
  if (!r.ok) throw new Error(`Apify HTTP ${r.status}`);
  const j = await r.json();
  if (!Array.isArray(j)) throw new Error('Apify returned no list');
  return j.map(norm).filter((x) => Number.isFinite(x.ms));
}

export const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';
