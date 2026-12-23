const express = require('express');
const crypto = require('crypto');
const db = require('./db');
const router = express.Router();

router.post('/webhook', async (req, res) => {
    const secret = process.env.PAYMENT_WEBHOOK_SECRET;
    if (!secret) return res.status(503).json({ error: 'Payment webhook not configured' });
    const signature = req.get('X-Signature') || '';
    const match = signature.match(/^t=(\d+),\s*v1=([a-fA-F0-9]{64})$/);
    if (!match || !Buffer.isBuffer(req.rawBody)) {
        return res.status(401).json({ error: 'Invalid signature' });
    }
    const timestamp = Number(match[1]);
    if (!Number.isSafeInteger(timestamp) || Math.abs(Date.now()/1000 - timestamp) > 300) {
        return res.status(401).json({ error: 'Expired signature' });
    }
    const expected = crypto.createHmac('sha256', secret)
        .update(match[1] + '.').update(req.rawBody).digest();
    if (!crypto.timingSafeEqual(expected, Buffer.from(match[2], 'hex'))) {
        return res.status(401).json({ error: 'Invalid signature' });
    }
    const { id, type, data } = req.body || {};
    if (typeof id !== 'string' || !id || id.length > 200 || type !== 'payment.succeeded' ||
        !data || typeof data.order_id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(data.order_id) ||
        typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount <= 0) {
        return res.status(400).json({ error: 'Invalid event' });
    }
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const { rows } = await client.query('SELECT * FROM orders WHERE id=$1 FOR UPDATE', [data.order_id]);
        const order = rows[0];
        if (!order || Number(order.total) !== data.amount) {
            await client.query('ROLLBACK');
            return res.status(400).json({ error: 'Order or amount mismatch' });
        }
        const inserted = await client.query(
            'INSERT INTO payment_events (id,order_id,amount) VALUES ($1,$2,$3) ON CONFLICT (id) DO NOTHING RETURNING id',
            [id,data.order_id,data.amount]
        );
        if (!inserted.rows.length || order.paid || order.status !== 'PLACED') {
            await client.query('ROLLBACK');
            return res.status(409).json({ error: 'Payment already processed or order invalid' });
        }
        await client.query('UPDATE orders SET paid=TRUE,updated_at=NOW() WHERE id=$1', [order.id]);
        await client.query('COMMIT');
        res.json({ received: true });
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
});

module.exports = router;