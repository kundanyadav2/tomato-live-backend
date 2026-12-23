require('dotenv').config({ quiet: true });
const express = require('express');
const actors = require('./actors');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(express.json({
    limit: '100kb',
    verify: (req, res, buffer) => {
        if (req.originalUrl.startsWith('/api/payments/webhook')) {
            req.rawBody = Buffer.from(buffer);
        }
    }
}));

app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});

app.use('/api/eval', actors);

app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Invalid JSON' });
    }
    console.error(err.code || err.name);
    res.status(500).json({ error: 'Internal server error' });
});

app.listen(PORT, () => {
    console.log('Server running on port ' + PORT);
});