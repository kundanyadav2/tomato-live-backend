const express=require('express');
const db=require('./db');
const {authenticate}=require('./auth');
const router=express.Router();
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function getOrderFacts(id,user) {
  const {rows}=await db.query(`SELECT o.id,o.customer_id,o.restaurant_id,o.rider_id,o.status,o.paid,
    EXTRACT(EPOCH FROM (NOW()-o.updated_at))/60 AS minutes_since_update,
    (r.last_seen_at>NOW()-INTERVAL '60 seconds') AS rider_online
    FROM orders o LEFT JOIN riders r ON r.id=o.rider_id WHERE o.id=$1`,[id]);
  const o=rows[0];
  if(!o) return null;
  if(user.role!=='admin' && ![o.customer_id,o.restaurant_id,o.rider_id].includes(user.id)) return false;
  let category='none';
  if(o.status==='PLACED') category=o.paid?'restaurant_pending':'payment_pending';
  if(o.status==='ACCEPTED') category='restaurant_preparation';
  if(o.status==='READY') category=!o.rider_id?'waiting_for_rider':(!o.rider_online?'rider_offline':'awaiting_pickup');
  if(o.status==='PICKED_UP') category=o.rider_online?'in_transit':'rider_offline';
  if(o.status==='CANCELLED') category='cancelled';
  return {status:o.status,paid:o.paid,rider_assigned:!!o.rider_id,rider_online:!!o.rider_online,
    minutes_since_update:Math.round(Number(o.minutes_since_update)),delay_category:category};
}

async function gemini(messages,tools,toolChoice) {
  const response=await fetch('https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',{
    method:'POST',headers:{'Content-Type':'application/json',Authorization:`Bearer ${process.env.GEMINI_API_KEY}`},
    body:JSON.stringify({model:process.env.GEMINI_MODEL,messages,...(tools?{tools,tool_choice:toolChoice}:{})}),
    signal:AbortSignal.timeout(15000)
  });
  if(!response.ok) throw new Error('Gemini HTTP '+response.status);
  const data=await response.json();
  return data.choices[0].message;
}

router.post('/ask',authenticate,async(req,res,next)=>{
  try {
    const question=req.body?.question || req.body?.message;
    const id=req.body?.order_id || req.body?.orderId;
    if(typeof question!=='string'||!question.trim()||question.length>500||typeof id!=='string'||!uuid.test(id))
      return res.status(400).json({error:'Valid order_id and question required'});
    const initial=await getOrderFacts(id,req.user);
    if(initial===null) return res.status(404).json({error:'Order not found'});
    if(initial===false) return res.status(403).json({error:'Forbidden'});
    const fallback=()=>res.json({answer:`Your order status is ${initial.status}. Current stage: ${initial.delay_category.replaceAll('_',' ')}.`,
      status:initial.status,delay_category:initial.delay_category,source:'database_fallback',tool_calls:[]});
    if(!process.env.GEMINI_API_KEY) return fallback();
    // Send only the question category, not personal details, to the external model.
    const intent=/delay|late|why|wait|time/i.test(question)?'Explain the current delay or stage.':'Explain the current order status.';
    const tools=[{type:'function',function:{name:'get_order_status',description:'Read authorized order status and delay facts from PostgreSQL.',parameters:{type:'object',properties:{}}}}];
    const messages=[{role:'system',content:'You are Tomato Live support. Call get_order_status before answering. Use only returned facts. Never invent an ETA or a reason. Explain the current stage in one or two sentences.'},{role:'user',content:intent}];
    try {
      const first=await gemini(messages,tools,'required');
      const calls=first.tool_calls||[];
      if(calls.length!==1||calls[0].function?.name!=='get_order_status') return fallback();
      const facts=await getOrderFacts(id,req.user);
      if(!facts) return res.status(403).json({error:'Order unavailable'});
      messages.push(first);
      messages.push({role:'tool',tool_call_id:calls[0].id,content:JSON.stringify(facts)});
      const final=await gemini(messages,tools,'none');
      if(!final.content) return fallback();
      return res.json({answer:final.content,status:facts.status,delay_category:facts.delay_category,
        source:'gemini',tool_calls:['get_order_status']});
    } catch(error) { console.error('Support:',error.message);return fallback(); }
  }catch(error){next(error);}
});
module.exports=router;