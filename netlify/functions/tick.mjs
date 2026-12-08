// Hourly trigger. Runs at :25 so calls are refreshed 5 minutes before :30 releases.
export default async () => {
  const base = process.env.URL;
  if (!base) return;
  await fetch(`${base}/.netlify/functions/engine-background`, {
    method: 'POST',
    headers: { 'x-access-code': process.env.ACCESS_CODE || '' },
  });
};

export const config = { schedule: '25 * * * *' };
