// Downloads the raw OpenF1 data for one race into data-raw/<session>/ (git-ignored).
// Usage: node scripts/fetch-race.mjs [session_key]
// OpenF1's free tier allows a few requests per second, so requests are spaced and retried on 429.
import fs from 'node:fs';
import path from 'node:path';

const SESSION = Number(process.argv[2] || 11436); // 2026 Abu Dhabi GP race
const API = 'https://api.openf1.org/v1';
const OUT = path.join(import.meta.dirname, '..', 'data-raw', String(SESSION));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function get(endpoint, params) {
  const qs = Object.entries({ session_key: SESSION, ...params })
    .map(([k, v]) => (k.endsWith('>') || k.endsWith('<') ? `${k}${v}` : `${k}=${encodeURIComponent(v)}`))
    .join('&');
  const url = `${API}/${endpoint}?${qs}`;
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = await fetch(url);
    if (r.status === 429) { await sleep(5000 * (attempt + 1)); continue; }
    if (r.status === 404) { await sleep(2100); return []; } // OpenF1 answers 404 for a window with no rows
    if (!r.ok) throw new Error(`${r.status} ${url}`);
    await sleep(2100); // stay under the free-tier per-minute limit
    return r.json();
  }
  throw new Error(`rate limited: ${url}`);
}

function save(name, data) {
  fs.writeFileSync(path.join(OUT, name), JSON.stringify(data));
  console.log(`${name}: ${Array.isArray(data) ? data.length + ' rows' : 'ok'}`);
}

fs.mkdirSync(OUT, { recursive: true });
const session = (await get('sessions', {}))[0];
save('session.json', session);
for (const ep of ['drivers', 'laps', 'pit', 'stints', 'race_control', 'overtakes', 'weather', 'team_radio', 'position', 'intervals']) {
  if (fs.existsSync(path.join(OUT, `${ep}.json`))) continue;
  save(`${ep}.json`, await get(ep, {}));
}

// Location and car telemetry are large, so fetch them per driver in 30-minute windows.
const drivers = JSON.parse(fs.readFileSync(path.join(OUT, 'drivers.json'), 'utf8'));
const start = new Date(new Date(session.date_start).getTime() - 5 * 60e3);
const end = new Date(session.date_end);
const windows = [];
for (let t = start.getTime(); t < end.getTime(); t += 30 * 60e3) windows.push([new Date(t), new Date(Math.min(t + 30 * 60e3, end.getTime()))]);
for (const ep of ['location', 'car_data']) {
  for (const d of drivers) {
    const file = `${ep}_${d.driver_number}.json`;
    if (fs.existsSync(path.join(OUT, file))) continue;
    const rows = [];
    for (const [a, b] of windows) rows.push(...(await get(ep, { driver_number: d.driver_number, 'date>': a.toISOString(), 'date<': b.toISOString() })));
    save(file, rows);
  }
}
console.log('done');
