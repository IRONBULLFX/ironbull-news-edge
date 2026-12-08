import { blobStore, allowed } from '../../lib/store.mjs';

// Fast read of the latest snapshot produced by the engine.
export default async (req) => {
  if (!allowed(req)) return new Response('{"error":"access"}', { status: 401, headers: { 'content-type': 'application/json' } });
  const store = blobStore();
  const snap = await store.get('snapshot');
  if (snap) snap.backtest = await store.get('backtest');
  return new Response(JSON.stringify(snap || { empty: true }), {
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
};

export const config = { path: '/api/state' };
