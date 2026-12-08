// Offline test: simulated FRED + calendar + gold data, full pipeline before and after a release.
import assert from 'node:assert';
import { run } from '../lib/pipeline.mjs';
import { runBacktest } from '../lib/backtest.mjs';

let seed = 7;
const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
const gauss = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd());
const ym = (i) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, '0')}-01`;

const START = 2009 * 12, LAST = 2026 * 12 + 9; // target series end Oct 2026; Nov is the release
const gas = [], cpi = [], core = [], oil = [], pay = [], adp = [];
let g = 3, c = 215, k = 220, o = 70, p = 130000, a = 110000000;
const truth = {};
for (let i = START; i <= LAST + 1; i++) {
  const gp = gauss() * 4, cr = 0.22 + gauss() * 0.04, jobs = 150 + gauss() * 90;
  g *= 1 + gp / 100; o *= 1 + (gp * 1.3 + gauss()) / 100;
  k *= 1 + cr / 100;
  const cp = 0.2 + 0.035 * gp + 0.3 * (cr - 0.22) + gauss() * 0.05;
  c *= 1 + cp / 100; p += jobs; a += (jobs * 0.8 + gauss() * 40) * 1000;
  gas.push({ date: ym(i), value: String(g) }); oil.push({ date: ym(i), value: String(o) });
  core.push({ date: ym(i), value: String(k) }); cpi.push({ date: ym(i), value: String(c) });
  pay.push({ date: ym(i), value: String(p) }); adp.push({ date: ym(i), value: String(a) });
  if (i === LAST + 1) Object.assign(truth, { cp, jobs, gp });
}
// weekly claims, Saturdays
const icsa = [];
let w = 215000;
for (let t = Date.UTC(2009, 0, 3); t <= Date.UTC(2026, 10, 28); t += 604800000) {
  w = 215000 + 0.8 * (w - 215000) + gauss() * 9000;
  icsa.push({ date: new Date(t).toISOString().slice(0, 10), value: String(Math.round(w)) });
}

// daily Fed + yield series: target 3.75-4.00, hold since Oct 2025; 1M bill prices a full 25bp cut
const mk = (fn) => { const a = []; for (let t = Date.UTC(2021, 0, 4); t <= Date.UTC(2026, 11, 7); t += 86400000) a.push({ date: new Date(t).toISOString().slice(0, 10), value: String(fn(t)) }); return a; };
const tgt = (t) => (t < Date.UTC(2025, 9, 30) ? 4.25 : 4.0);
const pricing = (t) => (t > Date.UTC(2026, 10, 25) ? -0.2 : 0); // cut priced in the last two weeks
const fedUp = mk(tgt);
const FEDS = {
  DFEDTARU: () => (released ? [...fedUp, { date: '2026-12-10', value: '3.75' }] : fedUp),
  DFEDTARL: () => mk((t) => tgt(t) - 0.25), DFF: () => mk((t) => tgt(t) - 0.17),
  DGS1MO: () => mk((t) => tgt(t) - 0.2 + pricing(t)), DGS3MO: () => mk((t) => tgt(t) - 0.22 + pricing(t) * 1.5),
  DGS2: () => mk((t) => tgt(t) - 0.5 + pricing(t)), DGS10: () => mk((t) => tgt(t) + 0.3),
};
let released = false;
const cut = (arr) => (released ? arr : arr.slice(0, -1)); // hide Nov print until "released"
const SERIES = {
  GASREGW: () => gas, DCOILWTICO: () => oil, CPILFESL: () => cut(core), CPIAUCSL: () => cut(cpi),
  ...FEDS,
  PAYEMS: () => cut(pay), ADPMNUSNERSA: () => adp, ICSA: () => icsa, CCSA: () => icsa,
};

const feed = [
  { title: 'JOLTS Job Openings', country: 'USD', date: '2026-12-08T10:00:00-05:00', impact: 'High', forecast: '7.20M', previous: '7.10M' },
  { title: 'CPI m/m', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '0.2%', previous: '0.3%' },
  { title: 'Core CPI y/y', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '2.6%', previous: '2.6%' },
  { title: 'Core CPI m/m', country: 'USD', date: '2026-12-10T08:30:00-05:00', impact: 'High', forecast: '0.3%', previous: '0.2%' },
  { title: 'Federal Funds Rate', country: 'USD', date: '2026-12-09T14:00:00-05:00', impact: 'High', forecast: '3.75%', previous: '4.00%' },
  { title: 'FOMC Statement', country: 'USD', date: '2026-12-09T14:00:00-05:00', impact: 'High', forecast: '', previous: '' },
  { title: 'ISM Services PMI', country: 'USD', date: '2026-12-09T10:00:00-05:00', impact: 'High', forecast: '52.1', previous: '52.4' },
  { title: 'Non-Farm Employment Change', country: 'USD', date: '2026-12-11T08:30:00-05:00', impact: 'High', forecast: '150K', previous: '119K' },
  { title: 'German CPI', country: 'EUR', date: '2026-12-10T02:00:00-05:00', impact: 'High', forecast: '0.1%', previous: '0.2%' },
  { title: 'Crude Oil Inventories', country: 'USD', date: '2026-12-09T10:30:00-05:00', impact: 'Medium', forecast: '', previous: '' },
];

const json = (body, ok = true) => ({ ok, status: ok ? 200 : 400, json: async () => body, text: async () => JSON.stringify(body) });
const fetchImpl = async (url, opts) => {
  if (url.includes('faireconomy')) return json(feed);
  if (url.includes('stlouisfed')) {
    const id = new URL(url).searchParams.get('series_id');
    return SERIES[id] ? json({ observations: SERIES[id]() }) : json({ error_message: 'bad series' }, false);
  }
  if (url.includes('firecrawl.dev')) {
    const o = JSON.parse(opts.body).alexandria.options;
    assert.equal(JSON.parse(opts.body).alexandria.provider, 'forexfactory-com');
    assert.deepEqual(o.currencies, ['USD']); assert.deepEqual(o.impacts, ['high']);
    assert.ok((Date.parse(o.end) - Date.parse(o.start)) / 86400000 <= 61, 'chunk within 62 days');
    const all = [];
    for (let m = 0; m < 11; m++) {
      const i = LAST - 10 + m - START, a = 100 * (cpi[i].value / cpi[i - 1].value - 1);
      all.push({ name: 'CPI m/m', currency: 'USD', impact: 'high', datetime_utc: new Date(Date.UTC(2026, m, 12, 13, 30)).toISOString(), actual: a.toFixed(1) + '%', forecast: (a + gauss() * 0.1).toFixed(1) + '%' });
    }
    all.push({ name: 'FOMC Statement', currency: 'USD', impact: 'high', datetime_utc: '2026-06-17T18:00:00Z', actual: null, forecast: null });
    all.push({ name: 'CPI m/m', currency: 'USD', impact: 'high', datetime_utc: '2026-12-10T13:30:00Z', actual: '0.3%', forecast: '0.2%' }, { name: 'Core CPI m/m', currency: 'USD', impact: 'high', datetime_utc: '2026-12-10T13:30:00Z', actual: '', forecast: '0.3%' });
    const ev = all.filter((x) => x.datetime_utc.slice(0, 10) >= o.start && x.datetime_utc.slice(0, 10) <= o.end);
    return json({ success: true, creditsCost: 5, data: { events: ev } });
  }
  if (url.includes('cftc.gov')) {
    if (url.includes('045601')) return json([], false);
    const rows = [];
    for (let j = 0; j < 160; j++) rows.push({ report_date_as_yyyy_mm_dd: `2026-12-01T00:00:00.000`, m_money_positions_long_all: String(200000 - j * 500), m_money_positions_short_all: '40000', lev_money_positions_long: String(30000 + j * 10), lev_money_positions_short: '20000' });
    return json(rows);
  }
  if (url.includes('twelvedata')) {
    const start = Date.parse(new URL(url).searchParams.get('start_date').replace(' ', 'T') + 'Z');
    const values = [];
    for (let j = 0; j < 15; j++) {
      const d = new Date(start + j * 300000).toISOString().slice(0, 19).replace('T', ' ');
      values.push({ datetime: d, open: String(4200 - j), high: '0', low: '0', close: String(4200 - j - 1) });
    }
    return json({ values });
  }
  throw new Error('unexpected url ' + url);
};

const mem = new Map();
const store = { get: async (k2) => (mem.has(k2) ? JSON.parse(mem.get(k2)) : null), set: async (k2, v) => { mem.set(k2, JSON.stringify(v)); } };
const env = { FRED_KEY: 'x', TWELVE_DATA_KEY: 'y', FIRECRAWL_API_KEY: 'z' };

// --- Run 1: Tuesday before the releases
const s1 = await run({ fetchImpl, store, env, now: new Date('2026-12-08T12:00:00Z') });
const by = (s, t) => s.events.find((e) => e.title === t);
assert.equal(s1.events.length, 8, 'only USD high-impact events');
const e1 = by(s1, 'CPI m/m');
assert.equal(e1.status, 'model'); assert.equal(e1.period, 'Nov 2026');
assert.ok(e1.quality.skill > 0.2, 'CPI model should beat naive on data with a real gasoline signal');
assert.ok(Math.abs(e1.nowcast - truth.cp) < 0.2, 'nowcast close to simulated truth');
assert.ok(e1.pBeat >= 0.2 && e1.pBeat <= 0.8);
assert.equal(by(s1, 'FOMC Statement').status, 'non-numeric');
assert.equal(by(s1, 'ISM Services PMI').status, 'no-model');
assert.equal(by(s1, 'JOLTS Job Openings').status, 'no-data', 'missing FRED series handled honestly');
const n1 = by(s1, 'Non-Farm Employment Change');
assert.equal(n1.status, 'model'); assert.equal(n1.unit, 'K');
assert.ok(s1.health.failedSeries.includes('JTSJOL'));
assert.equal(s1.clusters.length, 1, 'CPI releases form one co-timed cluster');
assert.equal(s1.history.length, 0);
const f1 = by(s1, 'Federal Funds Rate');
assert.equal(f1.status, 'fed'); assert.equal(f1.call, 'CUT'); assert.equal(f1.consensusCall, 'CUT'); assert.equal(f1.agree, true);
assert.ok(Math.abs(f1.expectedBp + 20 / 0.95) < 6, 'bill market prices roughly one cut: ' + f1.expectedBp);
assert.ok(s1.fed.ok && s1.fed.upper === 4 && s1.fed.yields.length === 3 && s1.fed.lastChange.bp === -25);
assert.equal(s1.cot.rows.filter((r) => r.ok).length, 3); assert.equal(s1.cot.rows[0].pctile, 100);
console.log('  FED', f1.call, Math.round(f1.prob * 100) + '%', 'expected', f1.expectedBp.toFixed(1) + 'bp', '| lean', s1.fed.lean.label, '| 3m priced', s1.fed.priced.m3Bp.toFixed(0));
const yy = by(s1, 'Core CPI y/y'); assert.equal(yy.status, 'model'); assert.ok(yy.nowcast > 1.5 && yy.nowcast < 4, 'derived y/y plausible: ' + yy.nowcast);
console.log('RUN 1 ok');
for (const e of s1.events) console.log(' ', e.title.padEnd(28), e.status.padEnd(12), e.call || '', e.pBeat ? `${Math.round(e.pBeat * 100)}%` : '', e.nowcast !== undefined ? `nowcast ${e.nowcast.toFixed(2)}` : '', e.quality ? `skill ${(e.quality.skill * 100).toFixed(0)}%` : '');

// --- Throttle
assert.ok((await run({ fetchImpl, store, env, now: new Date('2026-12-08T12:01:00Z') })).skipped);

// --- Run 2: after CPI is released and FRED has the print
released = true;
const s2 = await run({ fetchImpl, store, env, now: new Date('2026-12-10T16:00:00Z') });
const e2 = by(s2, 'CPI m/m');
assert.ok(e2.result, 'CPI scored');
assert.equal(e2.nowcast, e1.nowcast, 'call frozen at pre-release value');
const actual = Math.round(truth.cp * 10) / 10;
assert.ok(Math.abs(e2.result.actual - actual) < 0.11);
assert.equal(e2.result.outcome, e2.result.actual > 0.2 ? 'BEAT' : e2.result.actual < 0.2 ? 'MISS' : 'INLINE');
assert.ok(e2.result.reaction && Math.abs(e2.result.reaction.m60 + 13) < 1.01, 'gold reaction recorded');
assert.ok(!by(s2, 'Non-Farm Employment Change').result, 'NFP not scored before its release');
assert.ok(s2.history.length >= 2);
const f2 = by(s2, 'Federal Funds Rate');
assert.ok(f2.result && f2.result.outcome === 'CUT' && f2.result.hit === true, 'Fed decision scored');
assert.equal(e2.result.source, 'ForexFactory', 'CPI scored from the Firecrawl actual');
assert.equal(by(s2, 'Core CPI m/m').result.source, 'FRED', 'blank Firecrawl actual falls back to FRED');
console.log('RUN 2 ok');
released = false;
const bt = await runBacktest({ fetchImpl, store, env, now: new Date('2026-12-10T16:00:00Z') });
assert.ok(bt.ok && bt.releases === 11 && bt.fetched === 12, JSON.stringify(bt).slice(0, 300));
assert.equal(bt.rows[0].period, 'Oct 2026'); assert.ok(bt.rawDirection.n >= 5);
assert.strictEqual((await runBacktest({ fetchImpl, store, env, now: new Date('2026-12-11T16:00:00Z') })).at, bt.at, 'no second paid run within a week');
console.log('BACKTEST ok', JSON.stringify({ overall: bt.overall, raw: bt.rawDirection, inline: bt.inline }));
console.log('  CPI truth', truth.cp.toFixed(3), '| result', JSON.stringify(e2.result));
console.log('  stats', JSON.stringify(s2.stats));
console.log('ALL TESTS PASSED');
