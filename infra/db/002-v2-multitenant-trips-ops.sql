-- Fleet Core V2 Migration: Multi-Tenant S3 Quotas, Jenkins Ops Control,
-- Geofence Auto Check-In/Out, Loads/Trips, BOL Scanner, Driver Pay & Accounting

-- 1. Upgrade organizations table for multi-tenant isolation, S3 quotas & geofence config
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS s3_prefix TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS s3_quota_gb NUMERIC(10,2) NOT NULL DEFAULT 50.00;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS s3_used_bytes BIGINT NOT NULL DEFAULT 0;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS service_tier TEXT NOT NULL DEFAULT 'shared';
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS memory_limit_mb INT NOT NULL DEFAULT 1024;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS cpu_limit_millicores INT NOT NULL DEFAULT 1000;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS enable_permit_book BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS enable_trips_bol BOOLEAN NOT NULL DEFAULT TRUE;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS geofence_radius_miles NUMERIC(6,3) NOT NULL DEFAULT 0.500;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS geofence_dwell_minutes INT NOT NULL DEFAULT 5;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS geofence_checkout_debounce_minutes INT NOT NULL DEFAULT 3;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS geofence_battery_mode TEXT NOT NULL DEFAULT 'balanced';

UPDATE organizations SET s3_prefix = 'tenants/' || slug || '/' WHERE s3_prefix IS NULL;

-- 2. Trips / Loads (Service 2: TMS-style Dispatch, Route, Driver Pay & Bonus Miles)
CREATE TABLE IF NOT EXISTS trips (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  load_number TEXT NOT NULL,
  reference_number TEXT,
  customer_name TEXT,
  status TEXT NOT NULL DEFAULT 'assigned' CHECK (
    status IN ('planned','assigned','en_route_pickup','at_pickup','in_transit','at_delivery','delivered','completed','cancelled')
  ),
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE SET NULL,
  unit_number TEXT,
  driver_email TEXT,
  driver_name TEXT,

  -- Pickup & Delivery locations (Google Maps ready)
  pickup_name TEXT NOT NULL,
  pickup_address TEXT NOT NULL,
  pickup_lat DOUBLE PRECISION,
  pickup_lng DOUBLE PRECISION,
  pickup_scheduled_at TIMESTAMPTZ,
  delivery_name TEXT NOT NULL,
  delivery_address TEXT NOT NULL,
  delivery_lat DOUBLE PRECISION,
  delivery_lng DOUBLE PRECISION,
  delivery_scheduled_at TIMESTAMPTZ,

  -- Miles & Pay Engine (CPM + Bonus Miles OR % of Load)
  route_miles NUMERIC(10,2) NOT NULL DEFAULT 0,
  bonus_miles NUMERIC(10,2) NOT NULL DEFAULT 0,
  bonus_reason TEXT,
  pay_model TEXT NOT NULL DEFAULT 'per_mile' CHECK (pay_model IN ('per_mile','percent_of_load','flat')),
  rate_per_mile NUMERIC(10,4) NOT NULL DEFAULT 0.6500,
  load_revenue NUMERIC(12,2) NOT NULL DEFAULT 0,
  driver_percent NUMERIC(5,2) NOT NULL DEFAULT 25.00,
  flat_rate NUMERIC(12,2) NOT NULL DEFAULT 0,
  accessorial_pay NUMERIC(12,2) NOT NULL DEFAULT 0,
  total_driver_pay NUMERIC(12,2) NOT NULL DEFAULT 0,

  -- Auto Check-In / Check-Out timestamps (Geofencing)
  pickup_checkin_at TIMESTAMPTZ,
  pickup_checkout_at TIMESTAMPTZ,
  pickup_checkin_source TEXT,
  delivery_checkin_at TIMESTAMPTZ,
  delivery_checkout_at TIMESTAMPTZ,
  delivery_checkin_source TEXT,
  detention_minutes INT NOT NULL DEFAULT 0,

  notes TEXT,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(org_id, load_number)
);
CREATE INDEX IF NOT EXISTS idx_trips_org_status ON trips(org_id, status);
CREATE INDEX IF NOT EXISTS idx_trips_driver ON trips(org_id, driver_email);

-- 3. Scanned BOL / POD / Receipt Documents (stored in tenant's isolated S3 prefix)
CREATE TABLE IF NOT EXISTS bol_documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  doc_type TEXT NOT NULL DEFAULT 'bol' CHECK (doc_type IN ('bol','pod','rate_con','lumper','scale_ticket','other')),
  title TEXT NOT NULL,
  s3_bucket TEXT NOT NULL,
  s3_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  sha256_checksum TEXT NOT NULL,
  uploaded_by_email TEXT,
  uploaded_via TEXT NOT NULL DEFAULT 'admin_portal', -- 'admin_portal' | 'android_scanner'
  offline_queued BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_bol_trip ON bol_documents(trip_id);
CREATE INDEX IF NOT EXISTS idx_bol_org ON bol_documents(org_id);

-- 4. Geofence Auto Check-In / Check-Out Event Log (audits dwell time & battery telemetry)
CREATE TABLE IF NOT EXISTS geofence_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  trip_id UUID NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  stop_type TEXT NOT NULL CHECK (stop_type IN ('pickup','delivery')),
  event_type TEXT NOT NULL CHECK (event_type IN ('ENTER','DWELL_CHECKIN','EXIT_CHECKOUT','IGNORED_PASSBY')),
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  distance_miles NUMERIC(8,3),
  dwell_minutes_observed NUMERIC(8,2),
  radius_threshold_miles NUMERIC(6,3),
  dwell_threshold_minutes INT,
  battery_percent INT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_geofence_trip ON geofence_events(trip_id, created_at DESC);

-- 5. Jenkins / Ops Scaling & S3 Quota Upgrade Audit Log
CREATE TABLE IF NOT EXISTS ops_events (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id) ON DELETE SET NULL,
  source TEXT NOT NULL DEFAULT 'jenkins', -- 'jenkins' | 'admin_portal' | 'auto_scaler'
  action TEXT NOT NULL, -- 'service_restart' | 'scale_memory' | 's3_quota_upgrade' | 'geofence_config_update' | 'tenant_created'
  target TEXT NOT NULL,
  previous_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  new_value JSONB NOT NULL DEFAULT '{}'::jsonb,
  triggered_by TEXT DEFAULT 'ops-admin',
  status TEXT NOT NULL DEFAULT 'applied',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
