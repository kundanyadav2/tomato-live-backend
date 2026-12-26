const assert = require('node:assert/strict');
const db = require('./db');
const base = 'http://localhost:3000';

async function main() {
  const actors = await fetch(`${base}/api/eval/actors`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ riders: 1, restaurants: 0, customers: 0, near: { lat: 28.6, lng: 77.2 }, rider_capacity: 1 })
  });
  assert.equal(actors.status, 200, 'Actor creation failed');
  const { riders } = await actors.json();
  const rider = riders[0];
  const url = `${base}/api/riders/${rider.id}/location`;
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${rider.token}` };
  const valid = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ lat: 28.6139, lng: 77.209 }) });
  assert.equal(valid.status, 200);
  console.log('PASS: valid location');
  const invalid = await fetch(url, { method: 'POST', headers, body: JSON.stringify({ lat: 91, lng: 77.209 }) });
  assert.equal(invalid.status, 400);
  console.log('PASS: invalid coordinates rejected');
  const { rows } = await db.query('SELECT lat, lng, last_seen_at FROM riders WHERE id = $1', [rider.id]);
  assert.equal(rows[0].lat, 28.6139);
  assert.equal(rows[0].lng, 77.209);
  assert.ok(rows[0].last_seen_at);
  console.log('PASS: location saved in PostgreSQL');
}

main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.end());