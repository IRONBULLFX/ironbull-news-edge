import { runBacktest } from '../../lib/backtest.mjs';
import { blobStore, allowed } from '../../lib/store.mjs';

// Runs only when the Backtest button is pressed. Uses about 30 Firecrawl credits.
export default async (req) => {
  if (!allowed(req)) return;
  try {
    const out = await runBacktest({ store: blobStore() });
    console.log(out.ok ? `backtest ok: ${out.releases} releases from ${out.fetched} results` : JSON.stringify(out));
  } catch (e) {
    console.error('backtest failed', e);
  }
};
