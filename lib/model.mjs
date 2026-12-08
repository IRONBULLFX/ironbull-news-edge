// Small statistics toolkit: period handling, transforms, ridge OLS, walk-forward backtest.

const WEEK = 604800000;
const DAY = 86400000;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function toIdx(dateStr, freq) {
  const y = +dateStr.slice(0, 4), m = +dateStr.slice(5, 7) - 1, d = +dateStr.slice(8, 10);
  if (freq === 'M') return y * 12 + m;
  if (freq === 'Q') return y * 4 + Math.floor(m / 3);
  return Math.floor(Date.UTC(y, m, d) / WEEK);
}

export function idxEnd(freq, idx) {
  if (freq === 'M') return Date.UTC(Math.floor(idx / 12), (idx % 12) + 1, 0);
  if (freq === 'Q') return Date.UTC(Math.floor(idx / 4), (idx % 4) * 3 + 3, 0);
  return (idx + 1) * WEEK;
}

export function idxLabel(freq, idx) {
  if (freq === 'M') return `${MONTHS[idx % 12]} ${Math.floor(idx / 12)}`;
  if (freq === 'Q') return `Q${(idx % 4) + 1} ${Math.floor(idx / 4)}`;
  return `week to ${new Date(idxEnd('W', idx) - 5 * DAY).toISOString().slice(0, 10)}`;
}

// FRED observations -> Map(periodIdx -> mean value in that period)
export function toPeriods(obs, freq) {
  const sum = new Map(), cnt = new Map();
  for (const o of obs) {
    const v = parseFloat(o.value);
    if (!Number.isFinite(v)) continue;
    const i = toIdx(o.date, freq);
    sum.set(i, (sum.get(i) || 0) + v);
    cnt.set(i, (cnt.get(i) || 0) + 1);
  }
  const out = new Map();
  for (const [i, s] of sum) out.set(i, s / cnt.get(i));
  return out;
}

export function transform(map, tf, freq) {
  if (tf === 'level') return map;
  const back = tf === 'yoy' ? (freq === 'M' ? 12 : freq === 'Q' ? 4 : 52) : 1;
  const out = new Map();
  for (const [i, v] of map) {
    const p = map.get(i - back);
    if (p === undefined) continue;
    if (tf === 'diff') out.set(i, v - p);
    else if (p !== 0) out.set(i, 100 * (v / p - 1));
  }
  return out;
}

export function arFeature(y, name, idx) {
  // lag1 falls back one more period if a print was skipped (e.g. shutdown months).
  if (name === 'lag1') return y.get(idx - 1) ?? y.get(idx - 2);
  const n = +name.replace('mean', '');
  let s = 0, c = 0;
  for (let k = 1; k <= n; k++) {
    const v = y.get(idx - k);
    if (v !== undefined) { s += v; c++; }
  }
  return c >= Math.ceil(n / 2) ? s / c : undefined; // tolerate gaps in the history
}

function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
}

// Ridge regression on standardised features. Returns predict() and per-feature contributions.
export function fit(X, y, ridge = 0.02) {
  const n = y.length, k = X[0] ? X[0].length : 0;
  const ybar = y.reduce((a, b) => a + b, 0) / n;
  if (!k) return { ybar, predict: () => ybar, contrib: () => [] };
  const mu = Array(k).fill(0), sd = Array(k).fill(0);
  for (const r of X) r.forEach((v, j) => (mu[j] += v / n));
  for (const r of X) r.forEach((v, j) => (sd[j] += (v - mu[j]) ** 2 / n));
  for (let j = 0; j < k; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const A = Array.from({ length: k }, () => Array(k).fill(0)), b = Array(k).fill(0);
  X.forEach((r, t) => {
    const z = r.map((v, j) => (v - mu[j]) / sd[j]);
    for (let i = 0; i < k; i++) {
      b[i] += z[i] * (y[t] - ybar);
      for (let j = 0; j < k; j++) A[i][j] += z[i] * z[j];
    }
  });
  for (let i = 0; i < k; i++) A[i][i] += ridge * n;
  const beta = solve(A, b);
  const contrib = (row) => row.map((v, j) => (beta[j] * (v - mu[j])) / sd[j]);
  return { ybar, contrib, predict: (row) => ybar + contrib(row).reduce((a, c) => a + c, 0) };
}

// Walk-forward: at each step train only on earlier rows, predict the next one.
export function backtest(rows, naiveOf) {
  const start = Math.max(40, rows.length - 96);
  let se = 0, seN = 0, n = 0, closer = 0;
  for (let i = start; i < rows.length; i++) {
    const tr = rows.slice(Math.max(0, i - 180), i);
    const m = fit(tr.map((r) => r.x), tr.map((r) => r.y));
    const e = m.predict(rows[i].x) - rows[i].y;
    const nv = naiveOf(rows[i].idx);
    if (nv === undefined) continue;
    const eN = nv - rows[i].y;
    se += e * e; seN += eN * eN; n++;
    if (Math.abs(e) < Math.abs(eN)) closer++;
  }
  if (n < 12) return null;
  const rmse = Math.sqrt(se / n), naiveRmse = Math.sqrt(seN / n);
  return { n, rmse, naiveRmse, skill: naiveRmse ? 1 - rmse / naiveRmse : 0, closerPct: closer / n };
}

export function normCdf(z) {
  const t = 1 / (1 + 0.3275911 * Math.abs(z) / Math.SQRT2);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-(z * z) / 2);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

export const round = (v, d) => {
  const f = 10 ** d;
  return Math.round((v + Number.EPSILON * Math.sign(v)) * f) / f;
};

export { DAY };
