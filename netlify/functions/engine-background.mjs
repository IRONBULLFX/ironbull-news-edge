import { run } from '../../lib/pipeline.mjs';
import { blobStore, allowed } from '../../lib/store.mjs';

// Background function (up to 15 minutes): fetches data, fits models, logs and scores calls.
export default async (req) => {
  if (!allowed(req)) return;
  try {
    const out = await run({ store: blobStore() });
    console.log(out.skipped ? 'skipped (ran <3 min ago)' : `ok: ${out.events.length} events`);
  } catch (e) {
    console.error('engine failed', e);
  }
};
