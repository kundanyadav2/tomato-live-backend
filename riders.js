const express = require('express');
const db = require('./db');
const { authenticate, authorize } = require('./auth');

const router = express.Router();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.post('/:id/location', authenticate, authorize('rider'), async (req, res, next) => {
  try {
    const { id } = req.params;
    const { lat, lng } = req.body || {};

    if (!uuid.test(id)) {
      return res.status(400).json({ error: 'Invalid rider ID' });
    }
    if (req.user.id !== id) {
      return res.status(403).json({ error: 'Cannot update another rider' });
    }
    if (!Number.isFinite(lat) || !Number.isFinite(lng) ||
        lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return res.status(400).json({ error: 'Invalid coordinates' });
    }

    const result = await db.query(
      `UPDATE riders
       SET lat = $1, lng = $2, last_seen_at = NOW()
       WHERE id = $3
       RETURNING id, lat, lng, last_seen_at`,
      [lat, lng, id]
    );
    if (!result.rowCount) {
      return res.status(404).json({ error: 'Rider not found' });
    }
    res.json(result.rows[0]);
  } catch (error) {
    next(error);
  }
});

router.get('/:id/offers', authenticate, authorize('rider'), async (req, res, next) => {
  if (req.user.id !== req.params.id) return res.status(403).json({ error: 'Forbidden' });
  try {
    const { rows } = await db.query(`SELECT id AS offer_id, order_id
      FROM offers WHERE rider_id=$1 AND status='PENDING'
      AND expires_at > clock_timestamp() ORDER BY expires_at`, [req.params.id]);
    res.json({ offers: rows });
  } catch (error) { next(error); }
});

router.post('/:id/offers/:offerId/accept', authenticate, authorize('rider'), async (req, res, next) => {
  const { id, offerId } = req.params;
  if (!uuid.test(id) || !uuid.test(offerId)) return res.status(400).json({ error: 'Invalid ID' });
  if (req.user.id !== id) return res.status(403).json({ error: 'Forbidden' });
  let client;
  try {
    client = await db.connect();
    await client.query('BEGIN');
    const fail = async (status, message) => {
      await client.query('ROLLBACK');
      return res.status(status).json({ error: message });
    };
    const { rows: found } = await client.query('SELECT order_id FROM offers WHERE id=$1 AND rider_id=$2', [offerId,id]);
    if (!found.length) return await fail(404, 'Offer not found');
    const orderId = found[0].order_id;
    const { rows: orders } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [orderId]);
    const order = orders[0];
    if (!order || order.status !== 'READY' || order.rider_id) return await fail(409, 'Order unavailable');

    const { rows: riders } = await client.query('SELECT capacity FROM riders WHERE id=$1 FOR UPDATE', [id]);
    if (!riders.length) return await fail(404, 'Rider not found');
    const { rows: counts } = await client.query(`SELECT COUNT(*) AS active FROM orders
      WHERE rider_id=$1 AND status IN ('READY','PICKED_UP')`, [id]);
    if (Number(counts[0].active) >= riders[0].capacity) return await fail(409, 'Rider capacity full');

    const accepted = await client.query(`UPDATE offers SET status='ACCEPTED'
      WHERE id=$1 AND rider_id=$2 AND status='PENDING' AND expires_at > clock_timestamp()
      RETURNING id`, [offerId,id]);
    if (!accepted.rowCount) return await fail(409, 'Offer expired or unavailable');

    await client.query('UPDATE orders SET rider_id=$1, updated_at=NOW() WHERE id=$2', [id,orderId]);
    await client.query('COMMIT');
    res.json({ order_id: orderId, rider_id: id, status: 'ACCEPTED' });
  } catch (error) {
    if (client) await client.query('ROLLBACK');
    next(error);
  } finally {
    if (client) client.release();
  }
});

module.exports = router;