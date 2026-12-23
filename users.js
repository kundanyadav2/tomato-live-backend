const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('./db');
const { createToken, authenticate } = require('./auth');
const router = express.Router();

router.post('/register', async (req, res) => {
    const { name, email, password } = req.body || {};
    if (typeof name !== 'string' || !name.trim() || name.length > 100 ||
        typeof email !== 'string' || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ||
        typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ error: 'Invalid name, email or password' });
    }
    if (req.body.role && req.body.role !== 'customer') {
        return res.status(403).json({ error: 'Only customer self-registration is allowed' });
    }
    const hash = await bcrypt.hash(password, 10);
    try {
        const { rows } = await db.query(
            `INSERT INTO users (name, email, password_hash, role)
             VALUES ($1, $2, $3, 'customer') RETURNING id, role`,
            [name.trim(), email.toLowerCase(), hash]
        );
        res.status(201).json({ ...rows[0], token: createToken(rows[0]) });
    } catch (error) {
        if (error.code === '23505') {
            return res.status(409).json({ error: 'Email already registered' });
        }
        throw error;
    }
});

router.post('/login', async (req, res) => {
    const { email, password } = req.body || {};
    if (typeof email !== 'string' || typeof password !== 'string' || Buffer.byteLength(password) > 72) {
        return res.status(400).json({ error: 'Invalid credentials' });
    }
    const { rows } = await db.query(
        'SELECT id, role, password_hash FROM users WHERE email = $1',
        [email.toLowerCase()]
    );
    const user = rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) {
        return res.status(401).json({ error: 'Invalid credentials' });
    }
    res.json({ id: user.id, role: user.role, token: createToken(user) });
});

router.get('/me', authenticate, (req, res) => {
    res.json({ id: req.user.id, role: req.user.role });
});

module.exports = router;