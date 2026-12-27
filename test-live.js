require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const crypto = require('node:crypto');

const base = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function api(method, path, { token, body, headers = {}, expected = [200, 201] } = {}) {
  const requestHeaders = { ...headers };
  if (token) requestHeaders.Authorization = 'Bearer ' + token;
  if (body !== undefined) requestHeaders['Content-Type'] = 'application/json';
  const response = await fetch(base + path, {
    method,
    headers: requestHeaders,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    signal: AbortSignal.timeout(90000)
  });
  assert(expected.includes(response.status),
    method + ' ' + path + ': unexpected HTTP ' + response.status);
  const text = await response.text();
  return text ? JSON.parse(text) : {};
}

async function webhook(orderId, amount, eventId, forged = false, expected = [200, 201]) {
  const raw = JSON.stringify({
    id: eventId, type: 'payment.succeeded',
    data: { order_id: orderId, amount }
  });
  const t = Math.floor(Date.now() / 1000);
  const signature = forged ? '0'.repeat(64) :
    crypto.createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
      .update(t + '.' + raw).digest('hex');
  return api('POST', '/api/payments/webhook', {
    body: raw, headers: { 'X-Signature': 't=' + t + ',v1=' + signature }, expected
  });
}

async function status(order, token, value, expected = [200, 201]) {
  return api('POST', '/api/orders/' + order.id + '/status', {
    token, body: { status: value }, expected
  });
}

async function locate(rider, lat, lng) {
  return api('POST', '/api/riders/' + rider.id + '/location', {
    token: rider.token, body: { lat, lng }
  });
}

async function findOffer(order, riders) {
  const until = Date.now() + 25000;
  while (Date.now() < until) {
    const lists = await Promise.all(riders.map(r => api('GET',
      '/api/riders/' + r.id + '/offers', { token: r.token })));
    for (let i = 0; i < riders.length; i++) {
      const offer = lists[i].offers.find(x => x.order_id === order.id);
      if (offer) return { rider: riders[i], id: offer.offer_id || offer.id };
    }
    await sleep(700);
  }
  throw Error('Timed out waiting for this order offer');
}

async function getOrder(order, token) {
  return api('GET', '/api/orders/' + order.id, { token });
}

async function main() {
  assert(process.env.PAYMENT_WEBHOOK_SECRET, 'Local payment secret is missing');
  const health = await api('GET', '/health');
  assert.equal(health.status, 'ok');
  const docs = await api('GET', '/docs/openapi.json');
  assert(docs.paths['/api/orders/{id}/track']);
  console.log('PASS deployed health and OpenAPI');

  const lat = 20 + Math.random() * 3, lng = 73 + Math.random() * 3;
  const actors = await api('POST', '/api/eval/actors', {
    body: {
      riders: 2, restaurants: 1, customers: 2,
      near: { lat, lng }, rider_capacity: 1
    }
  });
  const [near, far] = actors.riders;
  const restaurant = actors.restaurants[0];
  const [customer, stranger] = actors.customers;
  const orderBody = {
    restaurant_id: restaurant.id, total: 250,
    pickup_lat: lat, pickup_lng: lng,
    dropoff_lat: lat + 0.03, dropoff_lng: lng
  };
  async function create(key) {
    return api('POST', '/api/orders', {
      token: customer.token, body: orderBody,
      headers: { 'Idempotency-Key': key }
    });
  }

  const key = crypto.randomUUID();
  const order = await create(key);
  assert.equal(order.status, 'PLACED');
  assert.equal((await create(key)).id, order.id);
  await api('GET', '/api/orders/' + order.id, {
    token: stranger.token, expected: [403, 404]
  });
  console.log('PASS order idempotency and access control');

  await status(order, restaurant.token, 'ACCEPTED', [400, 409]);
  const paymentId = crypto.randomUUID();
  await webhook(order.id, 250, paymentId, true, [401, 403]);
  await webhook(order.id, 250, paymentId);
  await webhook(order.id, 250, paymentId, false, [409]);
  await status(order, restaurant.token, 'ACCEPTED');
  console.log('PASS forged/replayed webhook and payment-gated order');

  const support = await api('POST', '/api/support/ask', {
    token: customer.token,
    body: { order_id: order.id, question: 'Why is my order delayed?' }
  });
  assert.equal(support.source, 'gemini');
  assert(support.tool_calls.includes('get_order_status'));
  assert.equal(support.status, 'ACCEPTED');
  assert(support.delay_category);
  await api('POST', '/api/support/ask', {
    token: stranger.token,
    body: { order_id: order.id, question: 'Where is the order?' },
    expected: [403, 404]
  });
  console.log('PASS live AI tool call and support authorization');

  await Promise.all([
    locate(near, lat, lng),
    locate(far, lat + 0.015, lng)
  ]);
  await status(order, restaurant.token, 'READY');
  const first = await findOffer(order, [near, far]);
  assert.equal(first.rider.id, near.id);
  const acceptPath = '/api/riders/' + first.rider.id + '/offers/' + first.id + '/accept';
  const results = await Promise.all([1, 2].map(async () => {
    const res = await fetch(base + acceptPath, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + first.rider.token },
      signal: AbortSignal.timeout(30000)
    });
    return res.status;
  }));
  assert.equal(results.filter(x => x >= 200 && x < 300).length, 1);
  assert(results.includes(409));
  assert.equal((await getOrder(order, customer.token)).rider_id, first.rider.id);
  console.log('PASS nearest dispatch and simultaneous acceptance');

  const second = await create(crypto.randomUUID());
  await webhook(second.id, 250, crypto.randomUUID());
  await status(second, restaurant.token, 'ACCEPTED');
  await Promise.all([
    locate(near, lat, lng),
    locate(far, lat + 0.015, lng)
  ]);
  await status(second, restaurant.token, 'READY');
  const next = await findOffer(second, [near, far]);
  assert.equal(next.rider.id, far.id);
  await api('POST', '/api/riders/' + next.rider.id + '/offers/' + next.id + '/accept', {
    token: next.rider.token
  });
  console.log('PASS rider capacity across two distinct orders');

  await status(order, near.token, 'PICKED_UP');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45000);
  try {
    const response = await fetch(base + '/api/orders/' + order.id + '/track', {
      headers: { Authorization: 'Bearer ' + customer.token },
      signal: controller.signal
    });
    assert.equal(response.status, 200);
    assert(response.headers.get('content-type').includes('text/event-stream'));
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    async function nextEvent(predicate) {
      while (true) {
        let split;
        while ((split = buffer.indexOf('\n\n')) !== -1) {
          const block = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const data = block.split('\n').find(line => line.startsWith('data:'));
          if (!data) continue;
          const event = JSON.parse(data.slice(5));
          if (predicate(event)) return event;
        }
        const { value, done } = await reader.read();
        if (done) throw Error('SSE closed before expected update');
        buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      }
    }
    const initial = await nextEvent(x => x.status === 'PICKED_UP' && x.eta_seconds > 0);
    await locate(near, lat + 0.025, lng);
    await nextEvent(x => x.eta_seconds < initial.eta_seconds &&
      x.status === 'PICKED_UP' && x.rider_location);
    await status(order, near.token, 'DELIVERED');
    const delivered = await nextEvent(x => x.status === 'DELIVERED');
    assert.equal(delivered.eta_seconds, 0);
    console.log('PASS live SSE movement, dynamic ETA and delivered status');
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  await status(second, far.token, 'PICKED_UP');
  await status(second, far.token, 'DELIVERED');
  console.log('ALL LIVE INTEGRATION TESTS PASSED');
}

main().catch(error => {
  console.error('FAIL:', error.message);
  process.exitCode = 1;
});