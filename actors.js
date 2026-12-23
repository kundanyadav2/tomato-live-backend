const express = require('express');
const { randomUUID } = require('crypto');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { createToken } = require('./auth');
const router = express.Router();

router.post('/actors', async (req, res) => {
    if (process.env.EVAL_ENABLED !== 'true') {
        return res.status(404).json({ error: 'Not found' });
    }
    const { riders, restaurants, customers, near, rider_capacity = 1 } = req.body || {};
    if (![riders, restaurants, customers].every(n => Number.isInteger(n) && n >= 0 && n <= 500) ||
        !Number.isInteger(rider_capacity) || rider_capacity < 1 || rider_capacity > 10 ||
        !near || !Number.isFinite(near.lat) || !Number.isFinite(near.lng) ||
        Math.abs(near.lat) > 90 || Math.abs(near.lng) > 180) {
        return res.status(400).json({ error: 'Invalid actor configuration' });
    }
    const client = await db.connect();
    try {
        await client.query('BEGIN');
        const passwordHash = await bcrypt.hash(randomUUID(), 10);
        const result = { riders: [], restaurants: [], customers: [] };
        for (const [role, count, key] of [
            ['rider', riders, 'riders'],
            ['restaurant', restaurants, 'restaurants'],
            ['customer', customers, 'customers']
        ]) {
            if (count === 0) continue;
            const { rows } = await client.query(
                `INSERT INTO users (name, email, password_hash, role, lat, lng)
                 SELECT $1, gen_random_uuid()::text || '@eval.invalid', $2, $1, $3, $4
                 FROM generate_series(1, $5::int)
                 RETURNING id, role`,
                [role, passwordHash, near.lat, near.lng, count]
            );
            if (role === 'rider') {
                await client.query(
                    `INSERT INTO riders (id, capacity, lat, lng, last_seen_at)
                     SELECT id, $2, $3, $4, NOW() FROM unnest($1::uuid[]) AS ids(id)`,
                    [rows.map(u => u.id), rider_capacity, near.lat, near.lng]
                );
            }
            result[key] = rows.map(user => ({
                id: user.id,
                token: createToken(user),
                ...(role === 'rider' ? { capacity: rider_capacity } : {})
            }));
        }
        await client.query('COMMIT');
        res.json(result);
    } catch (error) {
        await client.query('ROLLBACK');
        console.error('Actor creation failed:', error.code || error.name);
        res.status(500).json({ error: 'Unable to create actors' });
    } finally {
        client.release();
    }
});

module.exports = router;