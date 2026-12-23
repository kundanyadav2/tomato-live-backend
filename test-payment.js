require('dotenv').config({ quiet: true });
const assert = require('node:assert/strict');
const { randomUUID, createHmac } = require('node:crypto');
const base = 'http://localhost:3000';

async function post(path, body, headers = {}) {
    const response = await fetch(base + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...headers },
        body: JSON.stringify(body)
    });
    return { status: response.status, data: await response.json() };
}

async function main() {
    const actors = await post('/api/eval/actors', {
        riders: 1, restaurants: 1, customers: 1,
        near: { lat: 28.67, lng: 77.45 }, rider_capacity: 2
    });
    assert.equal(actors.status, 200);
    const customer = actors.data.customers[0];
    const restaurant = actors.data.restaurants[0];
    const order = await post('/api/orders', {
        restaurant_id: restaurant.id, total: 250,
        dropoff_lat: 28.68, dropoff_lng: 77.46
    }, { Authorization: `Bearer ${customer.token}`, 'Idempotency-Key': randomUUID() });
    assert.equal(order.status, 201);
    const orderId = order.data.id;
    const path = `/api/orders/${orderId}/status`;
    const auth = { Authorization: `Bearer ${restaurant.token}` };

    assert.equal((await post(path, { status: 'ACCEPTED' }, auth)).status, 409);
    console.log('PASS: Unpaid order rejected');

    const event = { id: randomUUID(), type: 'payment.succeeded', data: { order_id: orderId, amount: 250 } };
    const timestamp = Math.floor(Date.now()/1000);
    const signature = createHmac('sha256', process.env.PAYMENT_WEBHOOK_SECRET)
        .update(`${timestamp}.${JSON.stringify(event)}`).digest('hex');
    const fake = { 'X-Signature': `t=${timestamp},v1=${'0'.repeat(64)}` };
    const valid = { 'X-Signature': `t=${timestamp},v1=${signature}` };

    assert.equal((await post('/api/payments/webhook', event, fake)).status, 401);
    console.log('PASS: Forged payment rejected');
    assert.equal((await post('/api/payments/webhook', event, valid)).status, 200);
    console.log('PASS: Valid payment accepted');
    assert.equal((await post('/api/payments/webhook', event, valid)).status, 409);
    console.log('PASS: Replay rejected');
    assert.equal((await post(path, { status: 'DELIVERED' }, auth)).status, 409);
    console.log('PASS: Illegal transition rejected');
    assert.equal((await post(path, { status: 'ACCEPTED' }, auth)).status, 200);
    assert.equal((await post(path, { status: 'READY' }, auth)).status, 200);
    console.log('PASS: PLACED -> ACCEPTED -> READY');
    console.log('All payment tests passed');
}
main().catch(error => {
    console.error('TEST FAILED:', error.message);
    process.exitCode = 1;
});