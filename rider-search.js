const db = require('./db');

async function findNearestRiders(lat, lng, orderId = null, client = db) {
  const result = await client.query(`
    SELECT r.id, r.capacity, r.lat, r.lng,
      ST_SetSRID(ST_MakePoint(r.lng, r.lat), 4326)::geography
      <-> ST_SetSRID(ST_MakePoint($2::double precision, $1::double precision), 4326)::geography
      AS distance_m
    FROM riders r
    WHERE r.lat IS NOT NULL AND r.lng IS NOT NULL
      AND r.last_seen_at > NOW() - INTERVAL '60 seconds'
      AND (
        SELECT COUNT(*) FROM orders o
        WHERE o.rider_id = r.id AND o.status IN ('READY', 'PICKED_UP')
      ) < r.capacity
      AND ($3::uuid IS NULL OR NOT EXISTS (
        SELECT 1 FROM offers f
        WHERE f.order_id = $3 AND f.rider_id = r.id
      ))
    ORDER BY distance_m, r.id
    LIMIT 20
  `, [lat, lng, orderId]);
  return result.rows;
}

module.exports = { findNearestRiders };