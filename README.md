# Tomato Live – Order Dispatch and Live Tracking Backend

A food delivery backend built with Node.js, Express, PostgreSQL and PostGIS.

## Features

- JWT authentication and role-based access for customers, restaurants and riders.
- Order lifecycle validation and idempotent order creation.
- Signed mock payment webhooks with replay protection.
- Rider location updates, nearest-rider search and 60-second offline detection.
- Asynchronous dispatch with 30-second offers, retry and atomic rider assignment.
- Live order tracking and estimated arrival time through Server-Sent Events (SSE).
- Gemini-powered support using authorized database order facts and delay classification.
- Interactive OpenAPI documentation at /docs.

## Technology stack

Node.js, Express, PostgreSQL, PostGIS, JWT, SSE, Gemini API, Swagger UI.

## Local setup

1. Clone this repository and install dependencies using `npm ci`.
2. Copy `.env.example` to a private `.env` file and configure the environment variables.
3. Use a PostgreSQL database with PostGIS support.
4. Apply the database schema using this command:

   `node -e "const db=require('./db'); db.query(require('fs').readFileSync('schema.sql','utf8')).then(()=>console.log('Schema updated successfully')).catch(e=>{console.error(e.message);process.exitCode=1}).finally(()=>db.end())"`

5. Start the backend using `npm start`.
6. Open http://localhost:3000/docs for interactive API documentation.

Never commit real database URLs, JWT secrets, payment secrets or API keys. The evaluation actor endpoint is enabled only through EVAL_ENABLED.

## Main API endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | /health | Server health |
| POST | /api/auth/register | Register customer |
| POST | /api/auth/login | Get JWT |
| GET | /api/auth/me | Current user |
| POST | /api/eval/actors | Generate test actors when enabled |
| POST | /api/orders | Create order with Idempotency-Key |
| GET | /api/orders/:id | Read authorized order |
| POST | /api/orders/:id/status | Change order status |
| POST | /api/payments/webhook | Verify signed mock payment |
| POST | /api/riders/:id/location | Update rider coordinates |
| GET | /api/riders/:id/offers | List active offers |
| POST | /api/riders/:id/offers/:offerId/accept | Accept valid offer |
| GET | /api/orders/:id/track | Live SSE tracking |
| POST | /api/support/ask | Order support |
| GET | /docs | Swagger UI |

## Order and dispatch flow

PLACED → successful payment → ACCEPTED → READY → rider offer → rider assignment → PICKED_UP → DELIVERED.

Illegal transitions are rejected. A READY order is queued for background dispatch. PostgreSQL row locks protect order assignment and rider capacity. A rider who has not sent a location update for 60 seconds is excluded from nearest-rider search. An unaccepted offer expires after 30 seconds, allowing another rider to be tried.

## Testing

Start the backend in one terminal and run the following in a separate terminal against a dedicated test database with EVAL_ENABLED=true:

- `node test-payment.js`
- `node test-location.js`
- `node test-rider-search.js`
- `node test-dispatch.js`
- `node test-tracking.js`
- `node test-support.js`

These local tests cover payment integrity, location updates, rider selection, dispatch acceptance and expiry, SSE tracking, and AI support authorization. Gemini credentials are required for the AI integration test.

## Design notes

- PostgreSQL is the source of truth. PostGIS is used for spatial indexing and distance queries.
- Persistent PostgreSQL dispatch jobs avoid a separate message broker.
- ETA is an approximation based on distance and estimated speed, not road traffic.
- AI support receives limited order facts rather than personal customer details. A database-based fallback is available when the model cannot respond.

See ARCHITECTURE.md for the system design, and /docs for the interactive API contract.


## Live deployment

- Base URL: https://tomato-live-backend-crog.onrender.com
- Health: https://tomato-live-backend-crog.onrender.com/health
- Swagger UI: https://tomato-live-backend-crog.onrender.com/docs/

The backend is hosted on Render with a separate PostgreSQL evaluation database on Neon. Render Free can take approximately one minute to wake after inactivity. The database and dispatch jobs persist across server restarts.

## Live verification

On 27 December 2026, all seven live integration checks passed against the deployed backend:

1. Health and OpenAPI
2. Order idempotency and access control
3. Forged/replayed webhook rejection and payment gating
4. Gemini tool call and support authorization
5. Nearest-rider dispatch and simultaneous acceptance
6. Rider capacity across two orders
7. SSE rider movement, ETA updates and delivered status

To rerun with the appropriate private payment test secret configured locally:

`node test-live.js https://tomato-live-backend-crog.onrender.com`

Tests create synthetic actors and orders; run them against an isolated evaluation database. The live integration test is not a high-load benchmark.


## Test logins and evaluation actors

No shared personal credentials or hard-coded passwords are required. For customer registration, use POST /api/auth/register with a unique synthetic email and a test password, then log in through POST /api/auth/login.

For evaluation, POST /api/eval/actors creates fresh customer, restaurant and rider test identities and returns their IDs and JWTs. This is available on the deployed assessment instance.

Example request body:

    {"riders":2,"restaurants":1,"customers":2,"near":{"lat":28.61,"lng":77.23},"rider_capacity":1}

In Swagger UI, use the Authorize button to enter the relevant actor's JWT. Use the returned actor IDs in subsequent requests. Send signed payment events using the evaluator's configured webhook secret; never publish that secret. For a complete synthetic flow, see test-live.js.

## Feature status

- Authentication, order state transitions and idempotency: implemented and tested.
- Signed mock payment and replay protection: implemented and tested.
- Rider location, proximity search and offline filtering: implemented and tested.
- Async dispatch, offer expiry and atomic acceptance: implemented and tested locally; dispatch and capacity verified live.
- SSE tracking and ETA: implemented and tested live.
- Gemini grounded support and delay classification: implemented and tested live.
- Deployment and OpenAPI documentation: live and accessible without signing in.

The optional large-scale performance benchmark is not claimed as completed. See [AI_USAGE.md](AI_USAGE.md) for AI assistance and verification details.