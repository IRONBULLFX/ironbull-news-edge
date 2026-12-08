// Event models. Each one maps a ForexFactory red-folder title to a FRED target
// series plus the leading indicators that are published BEFORE the release.
// usdOnBeat: +1 = a higher-than-forecast number is USD-positive (gold-negative),
//            -1 = a higher number is USD-negative (gold-positive).

export const MODELS = [
  {
    id: 'nfp', match: /^non-farm employment change/i, label: 'Non-Farm Payrolls', freq: 'M',
    target: { series: 'PAYEMS', tf: 'diff', scale: 1, decimals: 0, unit: 'K' },
    ar: ['mean3', 'mean12'], naive: 'mean12', usdOnBeat: 1,
    predictors: [
      { series: 'ADPMNUSNERSA', tf: 'diff', name: 'ADP private payrolls' },
      { series: 'ICSA', tf: 'level', name: 'Jobless claims (month avg)' },
      { series: 'CCSA', tf: 'diff', name: 'Continuing claims change' },
    ],
  },
  {
    id: 'adp', match: /^adp non-farm/i, label: 'ADP Employment', freq: 'M',
    target: { series: 'ADPMNUSNERSA', tf: 'diff', scale: 0.001, decimals: 0, unit: 'K' },
    ar: ['lag1', 'mean6'], naive: 'mean6', usdOnBeat: 1,
    predictors: [
      { series: 'ICSA', tf: 'level', name: 'Jobless claims (month avg)' },
      { series: 'CCSA', tf: 'diff', name: 'Continuing claims change' },
    ],
  },
  {
    id: 'unrate', match: /^unemployment rate/i, label: 'Unemployment Rate', freq: 'M',
    target: { series: 'UNRATE', tf: 'level', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1'], naive: 'lag1', usdOnBeat: -1,
    predictors: [
      { series: 'ICSA', tf: 'pct', name: 'Jobless claims change' },
      { series: 'CCSA', tf: 'pct', name: 'Continuing claims change' },
    ],
  },
  {
    id: 'ahe', match: /^average hourly earnings m\/m/i, label: 'Average Hourly Earnings m/m', freq: 'M',
    target: { series: 'CES0500000003', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1', 'mean6'], naive: 'mean6', usdOnBeat: 1, predictors: [],
  },
  {
    id: 'cpi', match: /^cpi m\/m/i, label: 'CPI m/m', freq: 'M',
    target: { series: 'CPIAUCSL', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['mean3'], naive: 'mean6', usdOnBeat: 1,
    predictors: [
      { series: 'GASREGW', tf: 'pct', name: 'Gasoline price change' },
      { series: 'DCOILWTICO', tf: 'pct', name: 'Crude oil change' },
      { series: 'CPILFESL', tf: 'pct', lag: 1, name: 'Core CPI last month' },
    ],
  },
  {
    id: 'corecpi', match: /^core cpi m\/m/i, label: 'Core CPI m/m', freq: 'M',
    target: { series: 'CPILFESL', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1', 'mean3', 'mean12'], naive: 'mean6', usdOnBeat: 1, predictors: [],
  },
  // Year-on-year prints are derived exactly from the m/m nowcast and the known index a year ago.
  {
    id: 'cpiyy', match: /^cpi y\/y/i, label: 'CPI y/y', freq: 'M', via: 'cpi',
    target: { series: 'CPIAUCSL', tf: 'yoy', scale: 1, decimals: 1, unit: '%' }, usdOnBeat: 1,
  },
  {
    id: 'corecpiyy', match: /^core cpi y\/y/i, label: 'Core CPI y/y', freq: 'M', via: 'corecpi',
    target: { series: 'CPILFESL', tf: 'yoy', scale: 1, decimals: 1, unit: '%' }, usdOnBeat: 1,
  },
  {
    id: 'corepce', match: /^core pce price index m\/m/i, label: 'Core PCE m/m', freq: 'M',
    target: { series: 'PCEPILFE', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['mean3'], naive: 'mean6', usdOnBeat: 1,
    predictors: [
      { series: 'CPILFESL', tf: 'pct', name: 'Core CPI (same month)' },
      { series: 'PPIFES', tf: 'pct', name: 'Core PPI (same month)' },
    ],
  },
  {
    id: 'ppi', match: /^ppi m\/m/i, label: 'PPI m/m', freq: 'M',
    target: { series: 'PPIFIS', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['mean3'], naive: 'mean6', usdOnBeat: 1,
    predictors: [
      { series: 'DCOILWTICO', tf: 'pct', name: 'Crude oil change' },
      { series: 'CPIAUCSL', tf: 'pct', name: 'CPI (same month)' },
    ],
  },
  {
    id: 'coreppi', match: /^core ppi m\/m/i, label: 'Core PPI m/m', freq: 'M',
    target: { series: 'PPIFES', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1', 'mean6'], naive: 'mean6', usdOnBeat: 1,
    predictors: [{ series: 'CPILFESL', tf: 'pct', name: 'Core CPI (same month)' }],
  },
  {
    id: 'retail', match: /^retail sales m\/m/i, label: 'Retail Sales m/m', freq: 'M',
    target: { series: 'RSAFS', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1', 'mean6'], naive: 'mean6', usdOnBeat: 1,
    predictors: [
      { series: 'GASREGW', tf: 'pct', name: 'Gasoline price change' },
      { series: 'TOTALSA', tf: 'pct', name: 'Vehicle sales change' },
    ],
  },
  {
    id: 'coreretail', match: /^core retail sales m\/m/i, label: 'Core Retail Sales m/m', freq: 'M',
    target: { series: 'RSFSXMV', tf: 'pct', scale: 1, decimals: 1, unit: '%' },
    ar: ['lag1', 'mean6'], naive: 'mean6', usdOnBeat: 1,
    predictors: [{ series: 'GASREGW', tf: 'pct', name: 'Gasoline price change' }],
  },
  {
    id: 'jolts', lagPeriods: 2, match: /^jolts job openings/i, label: 'JOLTS Job Openings', freq: 'M',
    target: { series: 'JTSJOL', tf: 'level', scale: 0.001, decimals: 2, unit: 'M' },
    ar: ['lag1'], naive: 'lag1', usdOnBeat: 1,
    predictors: [{ series: 'IHLIDXUS', tf: 'pct', name: 'Indeed job postings change' }],
  },
  {
    id: 'claims', match: /^unemployment claims/i, label: 'Unemployment Claims', freq: 'W',
    target: { series: 'ICSA', tf: 'level', scale: 0.001, decimals: 0, unit: 'K' },
    ar: ['lag1', 'mean4'], naive: 'lag1', usdOnBeat: -1, predictors: [],
  },
  {
    id: 'gdp', match: /^advance gdp q\/q/i, label: 'Advance GDP q/q', freq: 'Q',
    target: { series: 'A191RL1Q225SBEA', tf: 'level', scale: 1, decimals: 1, unit: '%' },
    ar: [], naive: 'lag1', usdOnBeat: 1,
    predictors: [{ series: 'GDPNOW', tf: 'level', name: 'Atlanta Fed GDPNow' }],
  },
  {
    id: 'philly', sameMonth: true, match: /^philly fed manufacturing/i, label: 'Philly Fed Manufacturing', freq: 'M',
    target: { series: 'GACDFSA066MSFRBPHI', tf: 'level', scale: 1, decimals: 1, unit: '' },
    ar: ['lag1', 'mean3'], naive: 'lag1', usdOnBeat: 1,
    predictors: [{ series: 'GACDISA066MSFRBNY', tf: 'level', name: 'Empire State (same month)' }],
  },
  {
    id: 'empire', sameMonth: true, match: /^empire state manufacturing/i, label: 'Empire State Manufacturing', freq: 'M',
    target: { series: 'GACDISA066MSFRBNY', tf: 'level', scale: 1, decimals: 1, unit: '' },
    ar: ['lag1', 'mean3'], naive: 'lag1', usdOnBeat: 1, predictors: [],
  },
];

// Events with no number to forecast (rate decisions, speeches, statements).
const NON_NUMERIC = /fomc|speaks|testif|press conference|minutes|president|election|treasury sec/i;

// Numeric events we deliberately do NOT model, with the honest reason.
const NO_DATA = [
  [/ism (manufacturing|services)/i, 'ISM history is not available from any free data source, so no model can be trained.'],
  [/flash (manufacturing|services)/i, 'S&P flash PMI history is paywalled, so no model can be trained.'],
  [/consumer (sentiment|confidence)/i, 'No free first-print history for this survey, so no model can be trained.'],
  [/prelim gdp|final gdp/i, 'GDP revisions are small and not predictable from public leading data.'],
];

export function classify(title) {
  const m = MODELS.find((x) => x.match.test(title));
  if (m) return { kind: 'model', model: m };
  if (NON_NUMERIC.test(title)) {
    return { kind: 'non-numeric', reason: 'No number to forecast. Direction depends on tone versus what rates already price. See the Fed and rates panel for current pricing.' };
  }
  const nd = NO_DATA.find(([re]) => re.test(title));
  return { kind: 'no-model', reason: nd ? nd[1] : 'No model built for this event yet.' };
}
