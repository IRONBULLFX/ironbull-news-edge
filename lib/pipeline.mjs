import { MODELS, classify } from './events.mjs';
import { ffEvents, has } from './apify.mjs';
import { fedState, scoreFed, cotState } from './fed.mjs';
import { toPeriods, transform, arFeature, fit, backtest, normCdf, round, idxEnd, idxLabel, toIdx, DAY } from './model.mjs';

const FF_URL = 'https://nfs.faireconomy.media/ff_calendar_thisweek.json';
const FRED_URL = 'https://api.stlouisfed.org/fred/series/observations';
const TD_URL = 'https://api.twelvedata.com/time_series';

// Consensus already contains most public information, so the raw model edge is
// shrunk toward 50% and capped. These are deliberately conservative.
const SHRINK = 0.35, P_MIN = 0.2, P_MAX = 0.8;
const COVID = [Date.UTC(2020, 2, 1), Date.UTC(2021, 2, 31)];
const MAX_AGE = { M: 100, Q: 130, W: 21 };

export function parseFF(raw, unit) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  const m = s.match(/-?\d+(\.\d+)?/);
  if (!m) return null;
  let v = parseFloat(m[0]);
  const suf = (s.match(/[KMBT]\s*$/i) || [''])[0].trim().toUpperCase();
  if (suf === 'K' && unit === 'M') v /= 1000;
  if (suf === 'M' && unit === 'K') v *= 1000;
  return v;
}

export function makeFred(fetchImpl, key, failed) {
  const cache = new Map();
  return (id) => {
    if (!cache.has(id)) {
      cache.set(id, (async () => {
        try {
          const r = await fetchImpl(`${FRED_URL}?series_id=${id}&api_key=${key}&file_type=json&observation_start=2009-01-01`);
          if (!r.ok) throw new Error(`HTTP ${r.status}`);
          const j = await r.json();
          if (!j.observations || !j.observations.length) throw new Error('empty');
          return j.observations;
        } catch (e) {
          failed.push(id);
          return null;
        }
      })());
    }
    return cache.get(id);
  };
}

async function targetSeries(model, fred) {
  const obs = await fred(model.target.series);
  if (!obs) return null;
  const raw = transform(toPeriods(obs, model.freq), model.target.tf, model.freq);
  const y = new Map();
  for (const [i, v] of raw) y.set(i, v * model.target.scale);
  return y;
}

// Fit the model for one event and nowcast the period the upcoming release will report.
// Which period a release on a given date reports (used for replaying past releases).
export function periodFor(model, ms) {
  const iso = new Date(ms).toISOString();
  if (model.freq === 'W') return toIdx(new Date(ms - 5 * DAY).toISOString(), 'W');
  if (model.freq === 'Q') return toIdx(iso, 'Q') - 1;
  return toIdx(iso, 'M') - (model.sameMonth ? 0 : model.lagPeriods || 1);
}

// atIdx set = replay a past period using only rows before it. Unset = the upcoming release.
export async function nowcast(model, releaseMs, fred, atIdx) {
  if (model.via) {
    const base = MODELS.find((m) => m.id === model.via);
    const nc = await nowcast(base, releaseMs, fred, atIdx);
    if (nc.status !== 'ok') return nc;
    const obs = await fred(model.target.series);
    const lvl = obs ? toPeriods(obs, 'M') : new Map();
    const prev = lvl.get(nc.idx - 1), yearAgo = lvl.get(nc.idx - 12);
    if (prev === undefined || yearAgo === undefined) return { status: 'no-data', reason: 'Index level from a year ago is missing, so the y/y figure cannot be derived.' };
    const value = 100 * ((prev * (1 + nc.value / 100)) / yearAgo - 1);
    return { ...nc, value, drivers: [{ name: `Derived from ${base.label} nowcast`, effect: nc.value }] };
  }
  const y = await targetSeries(model, fred);
  if (!y || y.size < 30) return { status: 'no-data', reason: `Target series ${model.target.series} unavailable from FRED.` };
  const idx = atIdx ?? Math.max(...y.keys()) + 1;
  const ageDays = (releaseMs - idxEnd(model.freq, idx)) / DAY;
  // Most releases report a period that has already ended; only same-month surveys may run ahead.
  if (atIdx === undefined && (ageDays > MAX_AGE[model.freq] || ageDays < (model.sameMonth ? -31 : -1))) {
    return { status: 'stale', reason: `FRED data for ${model.label} is out of step with this release (next period ${idxLabel(model.freq, idx)}). No call made.` };
  }

  const feats = model.ar.map((a) => ({ name: a === 'lag1' ? 'Previous reading' : `Recent trend (${a.replace('mean', '')}-period avg)`, at: (i) => arFeature(y, a, i) }));
  const dropped = [];
  for (const p of model.predictors) {
    const obs = await fred(p.series);
    if (!obs) { dropped.push(p.name); continue; }
    const s = transform(toPeriods(obs, model.freq), p.tf, model.freq);
    const at = (i) => s.get(i - (p.lag || 0));
    if (at(idx) === undefined) { dropped.push(p.name); continue; }
    feats.push({ name: p.name, at });
  }

  const build = (fs) => {
    const rows = [];
    for (const i of [...y.keys()].sort((a, b) => a - b)) {
      if (i >= idx) continue;
      const end = idxEnd(model.freq, i);
      if (end >= COVID[0] && end <= COVID[1]) continue;
      const x = fs.map((f) => f.at(i));
      if (x.some((v) => v === undefined)) continue;
      rows.push({ idx: i, x, y: y.get(i) });
    }
    return rows;
  };
  let used = feats, rows = build(used);
  if (rows.length < 40) { used = feats.slice(0, model.ar.length); rows = build(used); }
  if (rows.length < 40) return { status: 'no-data', reason: 'Not enough clean history to train a model.' };
  const xNow = used.map((f) => f.at(idx));
  if (xNow.some((v) => v === undefined)) return { status: 'no-data', reason: 'Latest inputs are missing.' };

  const train = rows.slice(-180);
  const m = fit(train.map((r) => r.x), train.map((r) => r.y));
  const value = m.predict(xNow);
  const bt = backtest(rows, (i) => arFeature(y, model.naive, i));
  const resid = Math.sqrt(train.reduce((a, r) => a + (m.predict(r.x) - r.y) ** 2, 0) / train.length);
  const sigma = bt ? bt.rmse : resid * 1.15;
  const drivers = m.contrib(xNow)
    .map((c, j) => ({ name: used[j].name, effect: c }))
    .sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));

  return {
    status: 'ok', idx, period: idxLabel(model.freq, idx), value, sigma, baseline: m.ybar, drivers, dropped,
    quality: bt ? { n: bt.n, rmse: bt.rmse, naiveRmse: bt.naiveRmse, skill: bt.skill, closerPct: bt.closerPct } : null,
  };
}

export function makeCall(model, nc, consensus) {
  if (consensus === null) return { pBeat: null, call: null, confidence: null };
  // Published numbers are rounded, so a "beat" needs the actual to clear consensus by half a
  // rounding step. Inline prints are excluded and the beat/miss odds renormalised.
  const half = 0.5 * 10 ** -model.target.decimals, s = nc.sigma || 1;
  const d = SHRINK * (nc.value - consensus);
  const pB = normCdf((d - half) / s), pM = normCdf((-d - half) / s);
  const pBeat = Math.min(P_MAX, Math.max(P_MIN, pB + pM > 0 ? pB / (pB + pM) : 0.5));
  const edge = Math.abs(pBeat - 0.5);
  const call = edge < 0.05 ? 'NO EDGE' : pBeat > 0.5 ? 'BEAT' : 'MISS';
  const confidence = edge >= 0.15 ? 'High' : edge >= 0.08 ? 'Medium' : edge >= 0.05 ? 'Low' : 'None';
  const dir = call === 'NO EDGE' ? 0 : (call === 'BEAT' ? 1 : -1) * model.usdOnBeat;
  return { pBeat, call, confidence, usdLean: dir, goldLean: -dir };
}

async function goldReaction(fetchImpl, key, releaseMs, cache) {
  if (!cache.has(releaseMs)) {
    cache.set(releaseMs, (async () => {
      try {
        const f = (ms) => new Date(ms).toISOString().slice(0, 19).replace('T', ' ');
        const u = `${TD_URL}?symbol=XAU/USD&interval=5min&timezone=UTC&order=ASC&start_date=${encodeURIComponent(f(releaseMs - 10 * 60e3))}&end_date=${encodeURIComponent(f(releaseMs + 65 * 60e3))}&apikey=${key}`;
        const j = await (await fetchImpl(u)).json();
        const bars = (j.values || [])
          .map((b) => ({ t: Date.parse(b.datetime.replace(' ', 'T') + 'Z'), o: +b.open, c: +b.close }))
          .filter((b) => b.t >= releaseMs);
        if (bars.length < 10) return null;
        const at = (min) => bars.filter((b) => b.t < releaseMs + min * 60e3).pop().c;
        return { p0: bars[0].o, m15: at(15) - bars[0].o, m60: at(60) - bars[0].o };
      } catch (e) { return null; }
    })());
  }
  return cache.get(releaseMs);
}

function buildStats(records) {
  const scored = records.filter((r) => r.result && r.result.hit !== null);
  const tally = (list) => ({ n: list.length, hits: list.filter((r) => r.result.hit).length });
  const by = (fn) => {
    const g = {};
    for (const r of scored) (g[fn(r)] ||= []).push(r);
    return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, tally(v)]));
  };
  const react = records.filter((r) => r.result && r.result.reaction && r.result.outcome !== 'INLINE');
  return {
    overall: tally(scored),
    byConfidence: by((r) => r.confidence),
    byEvent: by((r) => r.label),
    inline: records.filter((r) => r.result && r.result.outcome === 'INLINE').length,
    noEdge: records.filter((r) => r.result && r.call === 'NO EDGE').length,
    reaction: { n: react.length, textbook: react.filter((r) => r.result.reaction.textbook).length },
  };
}

export async function run({ fetchImpl = fetch, store, env = process.env, now = new Date(), force = false }) {
  const nowMs = +now;
  const meta = (await store.get('meta')) || {};
  if (!force && meta.lastRun && nowMs - meta.lastRun < 3 * 60e3) return { skipped: true };
  await store.set('meta', { lastRun: nowMs });

  const health = { fredKey: !!env.FRED_KEY, twelveKey: !!env.TWELVE_DATA_KEY, calendar: 'live', failedSeries: [] };

  // 1. Calendar (this week, USD high impact). Cached 20 min; last-known-good on failure.
  let feed = await store.get('feed');
  if (!feed || nowMs - feed.at > 20 * 60e3) {
    try {
      const r = await fetchImpl(FF_URL, { headers: { 'User-Agent': 'Mozilla/5.0 (news-edge)' } });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const items = await r.json();
      if (!Array.isArray(items)) throw new Error('bad feed');
      feed = { at: nowMs, items };
      await store.set('feed', feed);
    } catch (e) {
      health.calendar = feed ? 'cached' : 'down';
    }
  }
  health.calendarAt = feed ? feed.at : null;
  const cal = (feed ? feed.items : [])
    .filter((e) => e.country === 'USD' && e.impact === 'High')
    .map((e) => ({ ...e, ms: Date.parse(e.date) }))
    .filter((e) => Number.isFinite(e.ms))
    .sort((a, b) => a.ms - b.ms);

  const log = (await store.get('log')) || {};
  const fred = makeFred(fetchImpl, env.FRED_KEY, health.failedSeries);
  const ncCache = new Map();
  const events = [];

  // 2. Predict upcoming events; freeze the call at release time.
  for (const e of cal) {
    const c = classify(e.title);
    const base = { title: e.title, time: e.date, ms: e.ms, consensusRaw: e.forecast || '', previousRaw: e.previous || '', released: e.ms <= nowMs };
    if (/^federal funds rate/i.test(e.title)) { events.push({ ...base, status: 'fed', label: 'Fed Rate Decision' }); continue; }
    if (c.kind !== 'model') { events.push({ ...base, status: c.kind, reason: c.reason }); continue; }
    const model = c.model, key = `${model.id}|${e.date}`;
    const consensus = parseFF(e.forecast, model.target.unit);

    if (e.ms > nowMs && health.fredKey) {
      if (!ncCache.has(model.id)) ncCache.set(model.id, nowcast(model, e.ms, fred));
      const nc = await ncCache.get(model.id);
      if (nc.status !== 'ok') { events.push({ ...base, status: nc.status, reason: nc.reason, label: model.label }); continue; }
      const call = makeCall(model, nc, consensus);
      const rec = {
        key, modelId: model.id, label: model.label, time: e.date, ms: e.ms, idx: nc.idx, period: nc.period,
        unit: model.target.unit, decimals: model.target.decimals, usdOnBeat: model.usdOnBeat,
        consensus, nowcast: nc.value, sigma: nc.sigma, ...call, drivers: nc.drivers.slice(0, 4), dropped: nc.dropped,
        quality: nc.quality, updatedAt: nowMs,
      };
      if (consensus !== null) log[key] = rec;
      events.push({ ...base, status: 'model', ...rec });
    } else if (log[key]) {
      events.push({ ...base, status: 'model', ...log[key] });
    } else {
      events.push({ ...base, status: 'missed', label: model.label, reason: e.ms > nowMs ? 'FRED_KEY is not set, so no model can run.' : 'No call was logged before this release, so it is not scored.' });
    }
  }

  const scoreOf = (rec, value, source) => {
    const actual = round(value, rec.decimals), cons = round(rec.consensus, rec.decimals);
    const outcome = actual > cons ? 'BEAT' : actual < cons ? 'MISS' : 'INLINE';
    return { actual, outcome, hit: outcome === 'INLINE' || rec.call === 'NO EDGE' ? null : rec.call === outcome, scoredAt: nowMs, source };
  };
  // 2b. Fast scoring from ForexFactory actuals (Apify). Max 4 calls a day, 50 minutes apart.
  health.apifyKey = !!env.APIFY_TOKEN;
  const pending = Object.values(log).filter((r) => r.modelId !== 'fed' && r.ms < nowMs - 5 * 60e3 && !r.result && !r.dead);
  if (health.apifyKey && pending.length) {
    const ap = (await store.get('apify')) || { calls: [] };
    ap.calls = ap.calls.filter((t) => nowMs - t < DAY);
    if (ap.calls.length < 4 && (!ap.calls.length || nowMs - Math.max(...ap.calls) > 50 * 60e3)) {
      ap.calls.push(nowMs);
      await store.set('apify', ap);
      try {
        const dd = (ms) => new Date(ms).toISOString().slice(0, 10);
        const items = await ffEvents(fetchImpl, env.APIFY_TOKEN, { period: 'custom_range', startDate: dd(Math.min(...pending.map((r) => r.ms))), endDate: dd(nowMs) });
        for (const rec of pending) {
          const model = MODELS.find((m) => m.id === rec.modelId);
          const it = model && items.find((x) => model.match.test(x.title) && Math.abs(x.ms - rec.ms) < 36 * 3600e3 && has(x.actual));
          const a = it ? parseFF(it.actual, rec.unit) : null;
          if (a !== null) rec.result = scoreOf(rec, a, 'ForexFactory');
        }
      } catch (e) { health.apify = 'failed'; }
    }
  }

  // 3. Score released calls against the first FRED print, and log gold's reaction.
  const tdCache = new Map();
  for (const rec of Object.values(log)) {
    if (rec.ms > nowMs || rec.dead) continue;
    const model = MODELS.find((m) => m.id === rec.modelId);
    if (!model) continue;
    if (!rec.result && health.fredKey) {
      const y = await targetSeries(model, fred);
      const v = y ? y.get(rec.idx) : undefined;
      if (v !== undefined) rec.result = scoreOf(rec, v, 'FRED');
      else if (nowMs - rec.ms > 12 * DAY) rec.dead = true;
    }
    if (rec.result && rec.result.reaction === undefined && health.twelveKey && nowMs - rec.ms > 70 * 60e3) {
      if (nowMs - rec.ms > 5 * DAY) rec.result.reaction = null;
      else {
        const g = await goldReaction(fetchImpl, env.TWELVE_DATA_KEY, rec.ms, tdCache);
        if (g) {
          const expected = -rec.usdOnBeat * (rec.result.outcome === 'BEAT' ? 1 : -1);
          rec.result.reaction = { ...g, textbook: rec.result.outcome === 'INLINE' ? null : Math.sign(g.m60) === expected };
        }
      }
    }
  }
  // 3b. Fed: policy rate, yields, bill-market pricing for the next decision, positioning.
  let fed = { ok: false, reason: 'FRED_KEY is not set.' };
  if (health.fredKey) {
    const next = events.find((ev) => ev.status === 'fed' && ev.ms > nowMs);
    fed = await fedState({ fred, nowMs, meeting: next ? { ms: next.ms, forecast: next.consensusRaw, previous: next.previousRaw } : null });
    for (const ev of events.filter((x) => x.status === 'fed')) {
      const key = `fed|${ev.time}`;
      if (ev === next && fed.ok && fed.meeting) {
        const m = fed.meeting;
        log[key] = {
          key, modelId: 'fed', label: 'Fed Rate Decision', time: ev.time, ms: ev.ms, period: 'Decision', unit: '%', decimals: 2,
          consensus: parseFloat(ev.consensusRaw) || null, nowcast: m.upperBefore + m.expectedBp / 100, pBeat: null,
          call: m.call, confidence: m.confidence, prob: m.prob, pCut: m.pCut, pHike: m.pHike, pHold: m.pHold,
          expectedBp: m.expectedBp, upperBefore: m.upperBefore, consensusCall: m.consensusCall, agree: m.agree, updatedAt: nowMs,
        };
      }
      if (log[key]) Object.assign(ev, log[key]);
      else ev.reason = fed.ok ? 'No call was logged before this decision.' : fed.reason;
    }
    for (const rec of Object.values(log)) {
      if (rec.modelId !== 'fed' || rec.ms > nowMs || rec.result || rec.dead) continue;
      const res = await scoreFed(rec, fred, nowMs);
      if (res) rec.result = res; else if (nowMs - rec.ms > 12 * DAY) rec.dead = true;
    }
  }
  const cot = await cotState(fetchImpl, store, nowMs);
  await store.set('log', log);
  for (const ev of events) if (ev.key && log[ev.key]) Object.assign(ev, { result: log[ev.key].result || null });

  // 4. Co-timed releases: one net USD lean per timestamp, counting every event.
  const clusters = {};
  for (const ev of events) {
    if (ev.status !== 'model' || ev.pBeat === null || ev.pBeat === undefined) continue;
    (clusters[ev.time] ||= []).push(ev);
  }
  const clusterOut = Object.entries(clusters).filter(([, v]) => v.length > 1).map(([time, v]) => {
    const net = v.reduce((a, ev) => a + ev.usdOnBeat * (ev.pBeat - 0.5) * 2, 0) / v.length;
    return { time, count: v.length, net, usdLean: Math.abs(net) < 0.1 ? 0 : Math.sign(net) };
  });

  const records = Object.values(log).sort((a, b) => b.ms - a.ms);
  const snapshot = {
    generatedAt: nowMs, health, fed, cot, events, clusters: clusterOut, stats: buildStats(records),
    history: records.filter((r) => r.ms <= nowMs).slice(0, 150),
    settings: { shrink: SHRINK, pMin: P_MIN, pMax: P_MAX },
  };
  await store.set('snapshot', snapshot);
  return snapshot;
}
