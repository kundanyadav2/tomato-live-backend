require('dotenv').config({ quiet: true });
const express = require('express');
const actors = require('./actors');
const users = require('./users');
const orders = require('./orders');
const payments = require('./payments');
const riders = require('./riders');
const { startDispatchWorker, kickDispatchWorker } = require('./dispatch');
const tracking = require('./tracking');
const support = require('./support');
const docs = require('./docs');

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
app.use((req, res, next) => {
  const path = req.originalUrl.split('?')[0];
  const relevant =
    path === '/api/eval/actors' ||
    (path.startsWith('/api/orders/') && path.endsWith('/status')) ||
    (path.startsWith('/api/riders/') &&
      (path.endsWith('/location') || path.endsWith('/accept')));

  if (req.method === 'POST' && relevant) {
    res.once('finish', () => {
      if (res.statusCode >= 200 && res.statusCode < 300) {
        kickDispatchWorker();
      }
    });
  }
  next();
});
app.get('/', (req, res) => res.redirect('/docs/'));
app.get('/health', (req, res) => {
    res.json({ status: 'ok' });
});
app.use('/api/eval', actors);
app.use('/api/auth', users);
app.use('/api/orders', tracking);
app.use('/api/orders', orders);
app.use('/api/payments', payments);
app.use('/api/support', support);
app.use('/docs', docs);
app.use('/api/riders', riders);
app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
        return res.status(400).json({ error: 'Invalid JSON' });
    }
    console.error(err.code || err.name);
    res.status(500).json({ error: 'Internal server error' });
});
app.listen(PORT, (err) => {
    if (err) {
        console.error('Server failed:', err.code || err.message);
        process.exit(1);
    }
    console.log('Server running on port ' + PORT);
    startDispatchWorker();
});