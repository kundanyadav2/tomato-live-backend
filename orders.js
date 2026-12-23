const express = require('express');
const { createHash } = require('crypto');
const db = require('./db');
const { authenticate, authorize } = require('./auth');
const router = express.Router();

const uuid = v => typeof v === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
const coord = (v, max) => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= max;
const orderJSON = row => ({
    id: row.id, status: row.status, total: Number(row.total),
    customer_id: row.customer_id, restaurant_id: row.restaurant_id,
    rider_id: row.rider_id, paid: row.paid,
    pickup_lat: row.pickup_lat, pickup_lng: row.pickup_lng,
    dropoff_lat: row.dropoff_lat, dropoff_lng: row.dropoff_lng,
    updated_at: row.updated_at
});

router.post('/', authenticate, authorize('customer'), async (req, res) => {
    const key = req.get('Idempotency-Key');
    const { restaurant_id, total } = req.body || {};
    if (!key || key.length > 200 || !uuid(restaurant_id) ||
        typeof total !== 'number' || !Number.isFinite(total) || total <= 0 || total > 9999999999) {
        return res.status(400).json({ error: 'Invalid order or missing Idempotency-Key' });
    }
    const { rows: restaurants } = await db.query(
        "SELECT lat, lng FROM users WHERE id=$1 AND role='restaurant'", [restaurant_id]
    );
    if (!restaurants.length) return res.status(404).json({ error: 'Restaurant not found' });
    const pickup_lat = req.body.pickup_lat ?? req.body.pickup?.lat ?? restaurants[0].lat;
    const pickup_lng = req.body.pickup_lng ?? req.body.pickup?.lng ?? restaurants[0].lng;
    const dropoff_lat = req.body.dropoff_lat ?? req.body.dropoff?.lat ?? req.body.delivery_location?.lat;
    const dropoff_lng = req.body.dropoff_lng ?? req.body.dropoff?.lng ?? req.body.delivery_location?.lng;
    if (!coord(pickup_lat,90) || !coord(pickup_lng,180) || !coord(dropoff_lat,90) || !coord(dropoff_lng,180)) {
        return res.status(400).json({ error: 'Invalid pickup or dropoff coordinates' });
    }
    const amount = Math.round(total * 100) / 100;
    if (amount <= 0) return res.status(400).json({ error: 'Invalid total' });
    const hash = createHash('sha256').update(JSON.stringify([
        restaurant_id, amount, pickup_lat, pickup_lng, dropoff_lat, dropoff_lng
    ])).digest('hex');
    const { rows } = await db.query(
        `INSERT INTO orders (customer_id,restaurant_id,total,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,idempotency_key,request_hash)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         ON CONFLICT (customer_id,idempotency_key) DO NOTHING RETURNING *`,
        [req.user.id,restaurant_id,amount,pickup_lat,pickup_lng,dropoff_lat,dropoff_lng,key,hash]
    );
    if (rows.length) return res.status(201).json(orderJSON(rows[0]));
    const existing = await db.query('SELECT * FROM orders WHERE customer_id=$1 AND idempotency_key=$2', [req.user.id,key]);
    if (existing.rows[0].request_hash !== hash) {
        return res.status(409).json({ error: 'Idempotency key reused with different data' });
    }
    res.json(orderJSON(existing.rows[0]));
});

function canView(user, order) {
    return user.role === 'admin' || user.id === order.customer_id ||
        user.id === order.restaurant_id || user.id === order.rider_id;
}

router.get('/:id', authenticate, async (req, res) => {
    if (!uuid(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
    const { rows } = await db.query('SELECT * FROM orders WHERE id=$1', [req.params.id]);
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Order not found' });
    if (!canView(req.user, order)) return res.status(403).json({ error: 'Access denied' });
    res.json(orderJSON(order));
});

router.post('/:id/status', authenticate, async (req, res) => {
    if (!uuid(req.params.id)) return res.status(400).json({ error: 'Invalid order ID' });
    const { status } = req.body || {};
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [req.params.id]);
        const order = rows[0];
        if (!order || !canView(req.user, order)) {
            await client.query('ROLLBACK');
            return res.status(order ? 403 : 404).json({ error: order ? 'Access denied' : 'Order not found' });
        }
        const role = req.user.role;
        const current = order.status;
        const allowed = (current === 'PLACED' && status === 'ACCEPTED' && role === 'restaurant' && order.paid) ||
            (current === 'ACCEPTED' && status === 'READY' && role === 'restaurant') ||
            (current === 'READY' && status === 'PICKED_UP' && role === 'rider' && order.rider_id === req.user.id) ||
            (current === 'PICKED_UP' && status === 'DELIVERED' && role === 'rider' && order.rider_id === req.user.id) ||
            (current === 'PLACED' && status === 'CANCELLED' && ['customer','restaurant','admin'].includes(role));
        if (!allowed) {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'Invalid status transition or payment pending' });
        }
        const updated = await client.query('UPDATE orders SET status=$1, updated_at=NOW() WHERE id=$2 RETURNING *', [status,order.id]);
        await client.query('COMMIT');
        res.json(orderJSON(updated.rows[0]));
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
});

module.exports = router;