const db = require('./db');
const { findNearestRiders } = require('./rider-search');

async function dispatchOne() {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const { rows: jobs } = await client.query(`
      SELECT order_id FROM dispatch_jobs
      WHERE run_at <= NOW() ORDER BY run_at
      LIMIT 1 FOR UPDATE SKIP LOCKED
    `);
    if (!jobs.length) {
      await client.query('COMMIT');
      return false;
    }
    const id = jobs[0].order_id;
    const { rows: orders } = await client.query(
      'SELECT * FROM orders WHERE id=$1 FOR UPDATE', [id]
    );
    const order = orders[0];
    if (!order || order.status !== 'READY' || order.rider_id) {
      await client.query('DELETE FROM dispatch_jobs WHERE order_id=$1', [id]);
      await client.query('COMMIT');
      return true;
    }

    await client.query(`UPDATE offers SET status='EXPIRED'
      WHERE order_id=$1 AND status='PENDING' AND expires_at <= clock_timestamp()`, [id]);
    const { rows: pending } = await client.query(`SELECT expires_at FROM offers
      WHERE order_id=$1 AND status='PENDING'`, [id]);
    if (pending.length) {
      await client.query('UPDATE dispatch_jobs SET run_at=$2 WHERE order_id=$1', [id, pending[0].expires_at]);
      await client.query('COMMIT');
      return true;
    }

    const candidates = await findNearestRiders(order.pickup_lat, order.pickup_lng, id, client);
    for (const candidate of candidates) {
      const { rows: locked } = await client.query(`SELECT capacity FROM riders
        WHERE id=$1 AND last_seen_at > clock_timestamp()-INTERVAL '60 seconds'
        FOR UPDATE SKIP LOCKED`, [candidate.id]);
      if (!locked.length) continue;
      const { rows: usage } = await client.query(`SELECT
        (SELECT COUNT(*) FROM orders WHERE rider_id=$1 AND status IN ('READY','PICKED_UP')) +
        (SELECT COUNT(*) FROM offers WHERE rider_id=$1 AND status='PENDING'
          AND expires_at > clock_timestamp()) AS used`, [candidate.id]);
      if (Number(usage[0].used) >= locked[0].capacity) continue;

      const { rows: offer } = await client.query(`INSERT INTO offers(order_id,rider_id,expires_at)
        VALUES($1,$2,clock_timestamp()+INTERVAL '30 seconds') RETURNING expires_at`, [id,candidate.id]);
      await client.query('UPDATE dispatch_jobs SET run_at=$2 WHERE order_id=$1', [id,offer[0].expires_at]);
      await client.query('COMMIT');
      return true;
    }

    await client.query("UPDATE dispatch_jobs SET run_at=clock_timestamp()+INTERVAL '2 seconds' WHERE order_id=$1", [id]);
    await client.query('COMMIT');
    return true;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

let activeUntil = 0;
let activeWorkers = 0;

function kickDispatchWorker() {
  // 60 seconds online window + 30 seconds offer expiry + buffer.
  activeUntil = Date.now() + 95000;
  while (activeWorkers < 4) {
    activeWorkers++;
    runDispatchLoop();
  }
}

async function runDispatchLoop() {
  if (Date.now() >= activeUntil) {
    activeWorkers--;
    return;
  }
  try {
    await dispatchOne();
  } catch (error) {
    console.error('Dispatch:', error.code || error.message);
  }
  setTimeout(runDispatchLoop, 250);
}

function startDispatchWorker() {
  kickDispatchWorker();
}

module.exports = { startDispatchWorker, kickDispatchWorker };