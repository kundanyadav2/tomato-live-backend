const express = require('express');
const db = require('./db');
const { authenticate } = require('./auth');
const router = express.Router();

function distance(lat1,lng1,lat2,lng2) {
  const rad = n => n*Math.PI/180;
  const a = Math.sin(rad(lat2-lat1)/2)**2 +
    Math.cos(rad(lat1))*Math.cos(rad(lat2))*Math.sin(rad(lng2-lng1)/2)**2;
  return 6371000*2*Math.asin(Math.sqrt(Math.min(1,a)));
}

async function snapshot(id) {
  const { rows } = await db.query(`SELECT o.*, r.lat AS rider_lat,
    r.lng AS rider_lng, r.last_seen_at,
    (r.last_seen_at > NOW()-INTERVAL '60 seconds') AS online
    FROM orders o LEFT JOIN riders r ON r.id=o.rider_id WHERE o.id=$1`, [id]);
  return rows[0];
}

function eventData(o) {
  let eta = null;
  const location = o.rider_lat != null && o.rider_lng != null
    ? { lat:o.rider_lat, lng:o.rider_lng, online:!!o.online, last_seen_at:o.last_seen_at } : null;
  if (o.status==='DELIVERED') eta=0;
  else if (location && location.online && ['READY','PICKED_UP'].includes(o.status)) {
    const meters = o.status==='PICKED_UP'
      ? distance(location.lat,location.lng,o.dropoff_lat,o.dropoff_lng)
      : distance(location.lat,location.lng,o.pickup_lat,o.pickup_lng) +
        distance(o.pickup_lat,o.pickup_lng,o.dropoff_lat,o.dropoff_lng);
    eta = Math.ceil(meters/(25000/3600));
  }
  return { order_id:o.id, status:o.status, rider_id:o.rider_id,
    rider_location:location, eta_seconds:eta, updated_at:new Date().toISOString() };
}

router.get('/:id/track', authenticate, async (req,res,next) => {
  const id=req.params.id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id))
    return res.status(400).json({error:'Invalid order ID'});
  let order;
  try { order=await snapshot(id); }
  catch(error) { return next(error); }
  if (!order) return res.status(404).json({error:'Order not found'});
  if (req.user.role!=='admin' && ![order.customer_id,order.restaurant_id,order.rider_id].includes(req.user.id))
    return res.status(403).json({error:'Forbidden'});

  res.set({'Content-Type':'text/event-stream','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
  res.flushHeaders();
  let closed=false, timer;
  res.on('close',()=>{closed=true;clearTimeout(timer);});
  async function send(current) {
    if (closed) return;
    try {
      if (!current) current=await snapshot(id);
      if (closed) return;
      if (!current || (req.user.role!=='admin' && ![current.customer_id,current.restaurant_id,current.rider_id].includes(req.user.id))) return res.end();
      res.write(`data: ${JSON.stringify(eventData(current))}\n\n`);
      if (['DELIVERED','CANCELLED'].includes(current.status)) return res.end();
      timer=setTimeout(()=>send(),2000);
    } catch(error) { console.error('Tracking:',error.code||error.message); res.end(); }
  }
  send(order);
});

module.exports=router;