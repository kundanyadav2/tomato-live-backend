CREATE TABLE IF NOT EXISTS users (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL,
    email TEXT UNIQUE NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('customer', 'restaurant', 'rider', 'admin'))
);

CREATE TABLE IF NOT EXISTS riders (
    id UUID PRIMARY KEY REFERENCES users(id),
    capacity INTEGER NOT NULL DEFAULT 1 CHECK (capacity > 0)
);

CREATE TABLE IF NOT EXISTS orders (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    customer_id UUID NOT NULL REFERENCES users(id),
    restaurant_id UUID NOT NULL REFERENCES users(id),
    rider_id UUID REFERENCES riders(id),
    status TEXT NOT NULL DEFAULT 'PLACED'
        CHECK (status IN ('PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED')),
    total NUMERIC(12,2) NOT NULL CHECK (total > 0),
    paid BOOLEAN NOT NULL DEFAULT FALSE,
    pickup_lat DOUBLE PRECISION NOT NULL,
    pickup_lng DOUBLE PRECISION NOT NULL,
    dropoff_lat DOUBLE PRECISION NOT NULL,
    dropoff_lng DOUBLE PRECISION NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (customer_id, idempotency_key)
);

CREATE TABLE IF NOT EXISTS offers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    order_id UUID NOT NULL REFERENCES orders(id),
    rider_id UUID NOT NULL REFERENCES riders(id),
    status TEXT NOT NULL DEFAULT 'PENDING'
        CHECK (status IN ('PENDING', 'ACCEPTED', 'EXPIRED', 'REJECTED')),
    expires_at TIMESTAMPTZ NOT NULL,
    UNIQUE (order_id, rider_id)
);

CREATE UNIQUE INDEX IF NOT EXISTS one_pending_offer
    ON offers(order_id) WHERE status = 'PENDING';

CREATE INDEX IF NOT EXISTS orders_rider_status
    ON orders(rider_id, status);

CREATE TABLE IF NOT EXISTS payment_events (
    id TEXT PRIMARY KEY,
    order_id UUID NOT NULL REFERENCES orders(id),
    amount NUMERIC(12,2) NOT NULL CHECK (amount > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE users ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE riders ADD COLUMN IF NOT EXISTS lat DOUBLE PRECISION;
ALTER TABLE riders ADD COLUMN IF NOT EXISTS lng DOUBLE PRECISION;
ALTER TABLE riders ADD COLUMN IF NOT EXISTS last_seen_at TIMESTAMPTZ;

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE INDEX IF NOT EXISTS riders_location_gix
ON riders USING GIST ((ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography))
WHERE lat IS NOT NULL AND lng IS NOT NULL;

CREATE INDEX IF NOT EXISTS riders_last_seen_idx
ON riders (last_seen_at);