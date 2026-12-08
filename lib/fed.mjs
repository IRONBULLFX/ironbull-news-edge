// Fed module: policy rate, yields, what the bill market prices for the next meeting,
// and CFTC positioning. Everything comes from free public data (FRED + CFTC).

const D = 86400000;
const CFTC = 'https://publicreporting.cftc.gov/resource';

const daily = (obs) => (obs || [])
  .map((o) => ({ t: Date.parse(o.date + 'T00:00:00Z'), v: parseFloat(o.value) }))
  .filter((o) => Number.isFinite(o.v));
const last = (a) => a[a.length - 1];
const chgBp = (a, n) => (a.length > n ? (last(a).v - a[a.length - 1 - n].v) * 100 : null);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : null; };
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
function valueAt(a, t) { for (let i = a.length - 1; i >= 0; i--) if (a[i].t <= t) return a[i].v; return undefined; }

// Bills normally trade a few bp away from the effective funds rate even when no move is
// expected. Measure that normal gap on "quiet" days (no rate change before or after).
function quietBias(bill, effr, changes, horizonDays, nowMs) {
  const xs = [];
  for (const o of bill) {
    if (o.t < nowMs - 5 * 365 * D || o.t + horizonDays * D > nowMs) continue;
    if (changes.some((c) => c > o.t - 10 * D && c < o.t + horizonDays * D)) continue;
    const e = valueAt(effr, o.t);
    if (e !== undefined) xs.push(o.v - e);
  }
  return xs.length >= 40 ? median(xs) : -0.05;
}

const decision = (bp) => (bp > 1 ? 'HIKE' : bp < -1 ? 'CUT' : 'HOLD');

export async function fedState({ fred, nowMs, meeting }) {
  const [up, lo, effr, m1, m3, y2, y10] = (await Promise.all(
    ['DFEDTARU', 'DFEDTARL', 'DFF', 'DGS1MO', 'DGS3MO', 'DGS2', 'DGS10'].map(fred))).map(daily);
  if (!up.length || !effr.length || !y2.length) return { ok: false, reason: 'Fed funds or Treasury yield data unavailable from FRED.' };

  const changes = [];
  for (let i = 1; i < up.length; i++) if (up[i].v !== up[i - 1].v) changes.push(up[i].t);
  const e = last(effr).v, upper = last(up).v, lower = lo.length ? last(lo).v : upper - 0.25;
  const row = (name, a) => (a.length ? { name, last: last(a).v, d1: chgBp(a, 1), d5: chgBp(a, 5), d20: chgBp(a, 20), asOf: last(a).t } : null);
  const yields = [row('3-month bill', m3), row('2-year', y2), row('10-year', y10)].filter(Boolean);

  const out = {
    ok: true, upper, lower, effr: e, asOf: last(y2).t, yields,
    lastChange: changes.length ? { t: last(changes), bp: Math.round((upper - valueAt(up, last(changes) - D)) * 100) } : null,
    curve: y10.length ? { last: (last(y10).v - last(y2).v) * 100, d20: chgBp(y10, 20) - chgBp(y2, 20) } : null,
    priced: {
      m3Bp: m3.length ? (last(m3).v - e - quietBias(m3, effr, changes, 100, nowMs)) * 100 : null,
      y2Bp: (last(y2).v - e) * 100,
    },
  };
  const d5 = chgBp(y2, 5);
  out.lean = d5 >= 8 ? { label: 'Hawkish repricing', usd: 1 } : d5 <= -8 ? { label: 'Dovish repricing', usd: -1 } : { label: 'Neutral', usd: 0 };
  out.lean.note = `2-year yield ${d5 >= 0 ? '+' : ''}${d5 === null ? '?' : d5.toFixed(0)}bp over 5 trading days`;

  // Next decision: read the 1-month bill, which mostly covers the period after the meeting.
  if (meeting && m1.length) {
    const days = Math.max(0, (meeting.ms - last(m1).t) / D);
    const share = clamp((30 - days) / 30, 0.3, 1);
    const bias = quietBias(m1, effr, changes, 45, nowMs);
    const expectedBp = ((last(m1).v - e - bias) * 100) / share;
    const pCut = clamp(-expectedBp / 25, 0, 0.9), pHike = clamp(expectedBp / 25, 0, 0.9);
    const pHold = 1 - Math.max(pCut, pHike);
    const call = pCut > pHold ? 'CUT' : pHike > pHold ? 'HIKE' : 'HOLD';
    const prob = Math.max(pCut, pHike, pHold);
    const f = parseFloat(meeting.forecast), p = parseFloat(meeting.previous);
    const consensusCall = Number.isFinite(f) && Number.isFinite(p) ? decision((f - p) * 100) : null;
    out.meeting = {
      ms: meeting.ms, expectedBp, pCut, pHike, pHold, call, prob, upperBefore: upper,
      confidence: prob >= 0.75 ? 'High' : prob >= 0.6 ? 'Medium' : 'Low',
      consensusCall, agree: consensusCall ? consensusCall === call : null,
    };
  }
  return out;
}

export async function scoreFed(rec, fred, nowMs) {
  const up = daily(await fred('DFEDTARU'));
  const day = Math.floor(rec.ms / D) * D + D; // new target takes effect the day after the decision
  const o = up.find((x) => x.t >= day);
  if (!o) return null;
  const outcome = decision((o.v - rec.upperBefore) * 100);
  return { actual: o.v, outcome, hit: rec.call === outcome, scoredAt: nowMs };
}

// Weekly CFTC Commitments of Traders. Tuesday positions, published Friday.
const COT = [
  { name: 'Gold', group: 'Managed money', ds: '72hh-3qpy', code: '088691', pre: 'm_money_positions', meaning: 'Net long = funds positioned for higher gold' },
  { name: 'US Dollar Index', group: 'Leveraged funds', ds: 'gpe5-46if', code: '098662', pre: 'lev_money_positions', meaning: 'Net long = funds positioned for a stronger USD' },
  { name: '2-Year Treasury Note', group: 'Leveraged funds', ds: 'gpe5-46if', code: '042601', pre: 'lev_money_positions', meaning: 'Net long = positioned for lower rates. Often basis trades, read with care' },
  { name: '30-Day Fed Funds', group: 'Leveraged funds', ds: 'gpe5-46if', code: '045601', pre: 'lev_money_positions', meaning: 'Net long = positioned for Fed cuts' },
];

export async function cotState(fetchImpl, store, nowMs) {
  const cached = await store.get('cot');
  if (cached && nowMs - cached.at < 6 * 3600e3) return cached;
  const rows = await Promise.all(COT.map(async (c) => {
    try {
      const u = `${CFTC}/${c.ds}.json?cftc_contract_market_code=${c.code}&$order=${encodeURIComponent('report_date_as_yyyy_mm_dd DESC')}&$limit=160`;
      const r = await fetchImpl(u);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const j = await r.json();
      const pick = (x, side) => parseFloat(x[`${c.pre}_${side}_all`] ?? x[`${c.pre}_${side}`]);
      const nets = j.map((x) => ({ date: String(x.report_date_as_yyyy_mm_dd).slice(0, 10), net: pick(x, 'long') - pick(x, 'short') })).filter((x) => Number.isFinite(x.net));
      if (nets.length < 2) throw new Error('no rows');
      const below = nets.filter((x) => x.net <= nets[0].net).length;
      return { name: c.name, group: c.group, meaning: c.meaning, ok: true, date: nets[0].date, net: nets[0].net, change: nets[0].net - nets[1].net, pctile: Math.round((100 * (below - 1)) / (nets.length - 1)), weeks: nets.length };
    } catch (e) {
      return { name: c.name, group: c.group, ok: false };
    }
  }));
  const out = { at: nowMs, rows };
  if (rows.some((r) => r.ok)) await store.set('cot', out);
  else if (cached) return cached;
  return out;
}
