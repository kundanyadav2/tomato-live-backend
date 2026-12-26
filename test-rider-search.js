const assert = require('node:assert/strict');
const db = require('./db');
const { findNearestRiders } = require('./rider-search');

async function main() {
  const lat = 11.001, lng = 78.002;
  const response = await fetch('http://localhost:3000/api/eval/actors', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ riders: 3, restaurants: 0, customers: 0, near: { lat, lng }, rider_capacity: 1 })
  });
  assert.equal(response.status, 200);
  const { riders } = await response.json();
  const [nearest, farther, offline] = riders;

  await db.query('UPDATE riders SET lat=$1, lng=$2, last_seen_at=NOW() WHERE id=$3', [lat, lng, nearest.id]);
  await db.query('UPDATE riders SET lat=$1, lng=$2, last_seen_at=NOW() WHERE id=$3', [lat + 0.01, lng, farther.id]);
  await db.query("UPDATE riders SET lat=$1, lng=$2, last_seen_at=NOW()-INTERVAL '61 seconds' WHERE id=$3", [lat, lng, offline.id]);

  const result = await findNearestRiders(lat, lng);
  const ids = result.map(r => r.id);
  assert.ok(ids.includes(nearest.id));
  assert.ok(ids.includes(farther.id));
  assert.ok(ids.indexOf(nearest.id) < ids.indexOf(farther.id));
  console.log('PASS: nearest rider ranked before farther rider');
  assert.ok(!ids.includes(offline.id));
  console.log('PASS: offline rider excluded');
}

main().catch(e => { console.error(e.message); process.exitCode = 1; }).finally(() => db.end());