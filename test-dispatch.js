const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('./db');
const base = 'http://localhost:3000';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function request(path, method='GET', token, body, extra={}) {
  const headers = { 'Content-Type': 'application/json', ...extra };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(base+path, { method, headers, ...(body===undefined ? {} : {body: JSON.stringify(body)}) });
  const data = await res.json();
  return { status:res.status, data };
}
function ok(result) {
  assert.ok(result.status >= 200 && result.status < 300, JSON.stringify(result));
  return result.data;
}
async function location(rider, lat, lng) {
  ok(await request(`/api/riders/${rider.id}/location`,'POST',rider.token,{lat,lng}));
}
async function offerFor(rider, orderId, timeout=15000) {
  const until = Date.now()+timeout;
  while (Date.now()<until) {
    const { offers } = ok(await request(`/api/riders/${rider.id}/offers`,'GET',rider.token));
    const offer = offers.find(x => x.order_id===orderId);
    if (offer) return offer;
    await sleep(300);
  }
  throw new Error('Timed out waiting for offer');
}
function accept(rider, offer) {
  return request(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,'POST',rider.token);
}
async function main() {
  const lat=9.123456, lng=76.123456;
  const actors=ok(await request('/api/eval/actors','POST',null,{riders:3,restaurants:1,customers:1,near:{lat,lng},rider_capacity:1}));
  const [r1,r2,r3]=actors.riders;
  const restaurant=actors.restaurants[0], customer=actors.customers[0];
  const ping = () => Promise.all([location(r1,lat,lng),location(r2,lat+0.01,lng),location(r3,lat+0.02,lng)]);
  await ping();
  async function readyOrder() {
    const order=ok(await request('/api/orders','POST',customer.token,{restaurant_id:restaurant.id,total:250,pickup_lat:lat,pickup_lng:lng,dropoff_lat:lat+0.03,dropoff_lng:lng}, {'Idempotency-Key':crypto.randomUUID()}));
    const body={id:crypto.randomUUID(),type:'payment.succeeded',data:{order_id:order.id,amount:250}};
    const t=Math.floor(Date.now()/1000);
    const signature=crypto.createHmac('sha256',process.env.PAYMENT_WEBHOOK_SECRET).update(t+'.'+JSON.stringify(body)).digest('hex');
    ok(await request('/api/payments/webhook','POST',null,body,{'X-Signature':`t=${t},v1=${signature}`}));
    ok(await request(`/api/orders/${order.id}/status`,'POST',restaurant.token,{status:'ACCEPTED'}));
    ok(await request(`/api/orders/${order.id}/status`,'POST',restaurant.token,{status:'READY'}));
    return order.id;
  }
  const id1=await readyOrder();
  const first=await offerFor(r1,id1);
  console.log('PASS: nearest rider received offer');
  const race=await Promise.all([accept(r1,first),accept(r1,first)]);
  assert.equal(race.filter(x=>x.status===200).length,1);
  assert.equal(race.filter(x=>x.status===409).length,1);
  console.log('PASS: simultaneous acceptance assigns only once');

  await ping();
  const id2=await readyOrder();
  const second=await offerFor(r2,id2);
  console.log('PASS: full-capacity rider skipped');
  console.log('Waiting 31 seconds for offer expiry...');
  await sleep(31000);
  await ping();
  const late=await accept(r2,second);
  assert.equal(late.status,409);
  const third=await offerFor(r3,id2);
  ok(await accept(r3,third));
  console.log('PASS: expired offer rejected; next rider assigned');
  const {rows}=await db.query('SELECT id,rider_id FROM orders WHERE id=ANY($1::uuid[])',[[id1,id2]]);
  assert.equal(rows.find(x=>x.id===id1).rider_id,r1.id);
  assert.equal(rows.find(x=>x.id===id2).rider_id,r3.id);
  console.log('ALL DISPATCH TESTS PASSED');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.end());