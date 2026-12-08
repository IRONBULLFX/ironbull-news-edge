// ForexFactory calendar via Firecrawl's ForexFactory data source (Alexandria).
// Billed per call (5 credits), and one call covers up to 62 days, so usage is tiny.
const URL_ = 'https://api.firecrawl.dev/v2/scrape';
const DAY = 86400000;

export const has = (v) => v !== null && v !== undefined && String(v).trim() !== '';

function norm(it) {
  let ms = Date.parse(it.datetime_utc || '');
  if (!Number.isFinite(ms) && it.date) ms = Date.parse(`${String(it.date).slice(0, 10)}T12:00:00Z`);
  return {
    title: it.name || it.prefixed_name || '', ms, currency: it.currency, impact: String(it.impact || '').toLowerCase(),
    actual: it.actual, forecast: it.forecast, previous: it.previous,
  };
}

async function call(fetchImpl, key, options) {
  const r = await fetchImpl(URL_, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ alexandria: { provider: 'forexfactory-com', capability: 'economic-calendar/list_events', options } }),
  });
  let j = null, text = '';
  try { text = await r.text(); j = JSON.parse(text); } catch (e) { /* keep text for the error */ }
  if (!r.ok || !j || j.success === false) {
    const why = (j && (j.error || j.message)) || text.slice(0, 160) || 'no response';
    throw new Error(`Firecrawl HTTP ${r.status}: ${why}`);
  }
  const d = j.data ?? j;
  const arr = Array.isArray(d) ? d : d.events || d.items || d.results;
  if (!Array.isArray(arr)) throw new Error('Firecrawl returned no event list');
  return arr;
}

// USD high-impact events between two dates, in chunks of at most 62 days.
export async function ffRange(fetchImpl, key, startMs, endMs) {
  const d = (ms) => new Date(ms).toISOString().slice(0, 10);
  const seen = new Map();
  for (let s = startMs; s <= endMs; s += 62 * DAY) {
    const e = Math.min(endMs, s + 61 * DAY);
    const arr = await call(fetchImpl, key, { start: d(s), end: d(e), currencies: ['USD'], impacts: ['high'] });
    for (const it of arr.map(norm)) {
      if (!Number.isFinite(it.ms) || (it.currency && it.currency !== 'USD') || (it.impact && it.impact !== 'high')) continue;
      seen.set(`${it.title}|${it.ms}`, it);
    }
  }
  return [...seen.values()];
}
