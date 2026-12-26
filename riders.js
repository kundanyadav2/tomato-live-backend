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

module.exports = router;