const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const db = require('./db');
const base = 'http://localhost:3000';
const sleep = ms => new Promise(r=>setTimeout(r,ms));
async function api(path,method='GET',token,body,extra={}) {
  const headers={'Content-Type':'application/json',...extra};
  if(token) headers.Authorization=`Bearer ${token}`;
  const r=await fetch(base+path,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})});
  const data=await r.json();
  assert.ok(r.ok,JSON.stringify(data));
  return data;
}
async function main() {
  const lat=13.123456,lng=79.123456;
  const a=await api('/api/eval/actors','POST',null,{riders:1,restaurants:1,customers:1,near:{lat,lng},rider_capacity:1});
  const rider=a.riders[0], restaurant=a.restaurants[0], customer=a.customers[0];
  const update=(x,y)=>api(`/api/riders/${rider.id}/location`,'POST',rider.token,{lat:x,lng:y});
  await update(lat,lng);
  const o=await api('/api/orders','POST',customer.token,{restaurant_id:restaurant.id,total:250,pickup_lat:lat,pickup_lng:lng,dropoff_lat:lat+0.03,dropoff_lng:lng},{'Idempotency-Key':crypto.randomUUID()});
  const body={id:crypto.randomUUID(),type:'payment.succeeded',data:{order_id:o.id,amount:250}};
  const t=Math.floor(Date.now()/1000);
  const sig=crypto.createHmac('sha256',process.env.PAYMENT_WEBHOOK_SECRET).update(t+'.'+JSON.stringify(body)).digest('hex');
  await api('/api/payments/webhook','POST',null,body,{'X-Signature':`t=${t},v1=${sig}`});
  await api(`/api/orders/${o.id}/status`,'POST',restaurant.token,{status:'ACCEPTED'});
  await api(`/api/orders/${o.id}/status`,'POST',restaurant.token,{status:'READY'});
  let offer;
  for(let i=0;i<50&&!offer;i++) {
    const data=await api(`/api/riders/${rider.id}/offers`,'GET',rider.token);
    offer=data.offers.find(x=>x.order_id===o.id);
    if(!offer) await sleep(300);
  }
  assert.ok(offer,'No dispatch offer');
  await api(`/api/riders/${rider.id}/offers/${offer.offer_id}/accept`,'POST',rider.token);
  await api(`/api/orders/${o.id}/status`,'POST',rider.token,{status:'PICKED_UP'});
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),15000);
  try {
    const res=await fetch(`${base}/api/orders/${o.id}/track`,{headers:{Authorization:`Bearer ${customer.token}`},signal:controller.signal});
    assert.equal(res.status,200);
    assert.ok(res.headers.get('content-type').includes('text/event-stream'));
    const reader=res.body.getReader();
    const decoder=new TextDecoder();
    let buffer='';
    async function nextEvent() {
      while(true) {
        const end=buffer.indexOf('\n\n');
        if(end!==-1) {
          const line=buffer.slice(0,end);buffer=buffer.slice(end+2);
          if(line.startsWith('data: ')) return JSON.parse(line.slice(6));
        } else {
          const chunk=await reader.read();
          assert.ok(!chunk.done,'Stream ended early');
          buffer+=decoder.decode(chunk.value,{stream:true});
        }
      }
    }
    const first=await nextEvent();
    assert.equal(first.status,'PICKED_UP');
    assert.equal(first.rider_location.lat,lat);
    assert.ok(first.eta_seconds>0);
    console.log('PASS: live SSE location and ETA');
    await update(lat+0.02,lng);
    let second;
    do { second=await nextEvent(); } while(second.rider_location.lat!==lat+0.02);
    assert.ok(second.eta_seconds<first.eta_seconds);
    console.log('PASS: rider movement updates location and ETA');
    await api(`/api/orders/${o.id}/status`,'POST',rider.token,{status:'DELIVERED'});
    let final;
    do { final=await nextEvent(); } while(final.status!=='DELIVERED');
    assert.equal(final.eta_seconds,0);
    console.log('PASS: delivered status and ETA zero');
    console.log('ALL TRACKING TESTS PASSED');
  } finally { clearTimeout(timer); controller.abort(); }
}
main().catch(e=>{console.error(e.message);process.exitCode=1;}).finally(()=>db.end());