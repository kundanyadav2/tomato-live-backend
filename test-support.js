const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const base='http://localhost:3000';
async function call(path,method,token,body,extra={}) {
  const headers={'Content-Type':'application/json',...extra};
  if(token) headers.Authorization=`Bearer ${token}`;
  const r=await fetch(base+path,{method,headers,body:JSON.stringify(body)});
  return {status:r.status,data:await r.json()};
}
function ok(r){assert.ok(r.status>=200&&r.status<300,JSON.stringify(r));return r.data;}
async function main(){
  const actors=ok(await call('/api/eval/actors','POST',null,{riders:0,restaurants:1,customers:2,near:{lat:28.6,lng:77.2},rider_capacity:1}));
  const [customer,other]=actors.customers;
  const order=ok(await call('/api/orders','POST',customer.token,{restaurant_id:actors.restaurants[0].id,total:250,dropoff_lat:28.61,dropoff_lng:77.21},{'Idempotency-Key':crypto.randomUUID()}));
  const body={order_id:order.id,question:'Why is my order delayed?'};
  const reply=ok(await call('/api/support/ask','POST',customer.token,body));
  assert.equal(reply.status,'PLACED');
  assert.equal(reply.delay_category,'payment_pending');
  assert.equal(reply.source,'gemini','Model tool calling did not complete');
  assert.ok(reply.tool_calls.includes('get_order_status'));
  console.log('PASS: Gemini tool call used real order status');
  console.log('PASS: delay classified as payment_pending');
  console.log('AI answer:',reply.answer);
  const denied=await call('/api/support/ask','POST',other.token,body);
  assert.equal(denied.status,403);
  console.log('PASS: another customer cannot access this order');
  console.log('ALL SUPPORT TESTS PASSED');
}
main().catch(e=>{console.error(e.message);process.exitCode=1;});