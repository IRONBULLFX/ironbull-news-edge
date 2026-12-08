// One-off backtest: replay the models over past releases using ForexFactory's real
// historical consensus and actual numbers (from Apify). Uses paid Apify results, so it
// only runs when the user presses the button, and at most once a week.
import { MODELS } from './events.mjs';
import { nowcast, makeCall, parseFF, makeFred, periodFor } from './pipeline.mjs';
import { ffEvents, has } from './apify.mjs';
import { round, DAY } from './model.mjs';

export async function runBacktest({ fetchImpl = fetch, store, env = process.env, now = new Date(), months = 12 }) {
  const nowMs = +now;
  const prev = await store.get('backtest');
  if (prev && prev.ok && nowMs - prev.at < 7 * DAY) return prev;
  const lock = await store.get('backtestLock');
  if (lock && nowMs - lock < 10 * 60e3) return { running: true };
  if (!env.APIFY_TOKEN || !env.FRED_KEY) return { ok: false, reason: 'APIFY_TOKEN and FRED_KEY are both required.' };
  await store.set('backtestLock', nowMs);

  const d = (ms) => new Date(ms).toISOString().slice(0, 10);
  let items;
  try {
    items = await ffEvents(fetchImpl, env.APIFY_TOKEN, { period: 'custom_range', startDate: d(nowMs - months * 30.4 * DAY), endDate: d(nowMs - DAY) });
  } catch (e) {
    const out = { ok: false, at: nowMs, reason: `Apify call failed: ${e.message}` };
    await store.set('backtest', out);
    return out;
  }

  const fred = makeFred(fetchImpl, env.FRED_KEY, []);
  const rows = [];
  for (const it of items) {
    const model = MODELS.find((m) => m.match.test(it.title));
    if (!model || !has(it.actual) || !has(it.forecast)) continue;
    const consensus = parseFF(it.forecast, model.target.unit), actualRaw = parseFF(it.actual, model.target.unit);
    if (consensus === null || actualRaw === null) continue;
    const nc = await nowcast(model, it.ms, fred, periodFor(model, it.ms));
    if (nc.status !== 'ok') continue;
    const call = makeCall(model, nc, consensus);
    const dec = model.target.decimals, actual = round(actualRaw, dec), cons = round(consensus, dec);
    const outcome = actual > cons ? 'BEAT' : actual < cons ? 'MISS' : 'INLINE';
    rows.push({
      label: model.label, ms: it.ms, period: nc.period, unit: model.target.unit, decimals: dec, consensus, nowcast: nc.value,
      pBeat: call.pBeat, call: call.call, confidence: call.confidence, actual, outcome,
      hit: outcome === 'INLINE' || call.call === 'NO EDGE' ? null : call.call === outcome,
      rawHit: outcome === 'INLINE' ? null : (nc.value > consensus ? 'BEAT' : 'MISS') === outcome,
    });
  }
  const tally = (list, f = 'hit') => { const s = list.filter((r) => r[f] !== null); return { n: s.length, hits: s.filter((r) => r[f]).length }; };
  const group = (fn) => { const g = {}; for (const r of rows) (g[fn(r)] ||= []).push(r); return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, tally(v)])); };
  const out = {
    ok: true, at: nowMs, months, fetched: items.length, releases: rows.length,
    overall: tally(rows), rawDirection: tally(rows, 'rawHit'),
    byConfidence: group((r) => r.confidence), byEvent: group((r) => r.label),
    inline: rows.filter((r) => r.outcome === 'INLINE').length,
    rows: rows.sort((a, b) => b.ms - a.ms).slice(0, 250),
  };
  await store.set('backtest', out);
  return out;
}
