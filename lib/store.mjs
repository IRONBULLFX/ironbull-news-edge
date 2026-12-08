import { getStore } from '@netlify/blobs';

// JSON key/value storage on Netlify Blobs (persists across deploys).
export function blobStore() {
  const s = getStore({ name: 'news-edge', consistency: 'strong' });
  return {
    get: (k) => s.get(k, { type: 'json' }),
    set: (k, v) => s.setJSON(k, v),
  };
}

// Optional private access code. If ACCESS_CODE is set in Netlify, requests must send it.
export function allowed(req) {
  const code = process.env.ACCESS_CODE;
  return !code || req.headers.get('x-access-code') === code;
}
