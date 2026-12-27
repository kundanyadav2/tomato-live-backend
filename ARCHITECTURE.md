# Tomato Live – Architecture

## System overview

```mermaid
flowchart TD
    C[Customer] --> API[Express REST API]
    R[Restaurant] --> API
    D[Rider] --> API
    P[Mock payment provider] --> API
    API --> AUTH[JWT authentication and role checks]
    AUTH --> O[Order and rider services]
    API --> PAY[Signed payment verification]
    O --> PG[(PostgreSQL and PostGIS)]
    PAY --> PG
    PG --> Q[Persistent dispatch jobs]
    Q --> W[Background dispatch worker]
    W --> PG
    PG --> T[SSE tracking and ETA]
    T --> C
    API --> S[AI support]
    S --> PG
    S --> G[Gemini API]
```

## Data model

- users: customer, restaurant, rider and admin identities.
- riders: rider capacity, coordinates and latest heartbeat.
- orders: order participants, status, payment flag, idempotency data and coordinates.
- offers: order-to-rider offers, status and expiry timestamp.
- payment_events: unique received payment event IDs.
- dispatch_jobs: persistent order queue with scheduled processing time.

## Request and payment integrity

JWT authenticates users and route checks enforce roles and resource ownership. Order creation uses an idempotency key scoped to the customer and a request hash to reject conflicting retries.

A payment webhook is verified using HMAC-SHA256 over its timestamp and raw request body. Timestamp checks and unique payment event IDs protect against forged or replayed effects. Restaurants cannot accept unpaid orders.

## Dispatch and concurrency

When an order becomes READY, a database trigger creates a dispatch job. A background worker claims due jobs using FOR UPDATE SKIP LOCKED.

PostGIS ranks nearby riders, excluding stale locations and riders without available capacity. The worker locks the order and candidate rider, checks active orders and unexpired pending offers, and creates an offer with a 30-second deadline.

Acceptance uses a database transaction with order and rider row locks. It checks the offer expiry and rider capacity before assignment. Concurrent accept requests cannot successfully assign the same order twice. Expired offers are marked expired and dispatch attempts the next eligible rider.

## Live tracking

The authorized SSE endpoint streams order status, rider location and estimated arrival time. The server periodically reads current data and sends updates. Rider inactivity beyond 60 seconds is reflected in the online status. ETA is estimated using distance and assumed speed, not live traffic. The stream stops when tracking ends or the client disconnects.

## AI support

The support endpoint checks order access before retrieving limited order facts. Gemini can call an order-status tool to obtain actual database facts. The service classifies delays based on order state and rider availability. Customer names, email addresses and exact coordinates are not provided to the model. A clearly identified database fallback handles model failures.

## Deployment and trade-offs

PostgreSQL provides durable storage, atomic transactions and spatial search without an extra queue or Redis service. The dispatch worker runs with the API process, and queue state persists across process restarts. SSE connections consume server resources; the current design is intended as a functional assessment backend rather than a benchmarked production-scale system.

Secrets are provided using environment variables. The synthetic actor endpoint is controlled by EVAL_ENABLED and must not be enabled for ordinary production users.