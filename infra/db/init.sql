-- Fleet Core — PostgreSQL Schema (Local & Amazon RDS PostgreSQL 16)
CREATE EXTENSION IF NOT EXISTS "pgcrypto";

-- Organizations (multi-tenant ready)
CREATE TABLE IF NOT EXISTS organizations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  logo_url TEXT,
  primary_color TEXT NOT NULL DEFAULT '#0F172A',
  accent_color TEXT NOT NULL DEFAULT '#2563EB',
  sso_provider TEXT NOT NULL DEFAULT 'dev', -- 'cognito' | 'oidc' | 'entra' | 'google' | 'dev'
  sso_issuer_url TEXT,
  sso_client_id TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Users & Roles
CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('super_admin', 'fleet_manager', 'compliance_officer', 'driver')),
  external_sso_sub TEXT,
  default_truck_id UUID,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Registered Android devices for offline token & biometric sync
CREATE TABLE IF NOT EXISTS devices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_identifier TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android',
  app_version TEXT,
  push_token TEXT,
  offline_key_id TEXT NOT NULL,
  last_sync_at TIMESTAMPTZ,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(user_id, device_identifier)
);

-- Fleet Vehicles (scaled for 1,000+ trucks/trailers)
CREATE TABLE IF NOT EXISTS vehicles (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  unit_number TEXT NOT NULL,
  vin TEXT,
  plate_number TEXT,
  plate_state TEXT,
  vehicle_type TEXT NOT NULL DEFAULT 'tractor' CHECK (vehicle_type IN ('tractor', 'trailer', 'straight_truck', 'van')),
  make TEXT,
  model TEXT,
  model_year INT,
  terminal TEXT,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'maintenance', 'inactive', 'decommissioned')),
  assigned_driver_email TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(org_id, unit_number)
);
CREATE INDEX IF NOT EXISTS idx_vehicles_org_unit ON vehicles(org_id, unit_number);
CREATE INDEX IF NOT EXISTS idx_vehicles_status ON vehicles(org_id, status);

-- Dynamic Services / Categories / Options with Custom Icons (pushed live to Android)
CREATE TABLE IF NOT EXISTS service_modules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  category TEXT NOT NULL DEFAULT 'permits' CHECK (category IN ('permits', 'insurance', 'registration', 'safety', 'eld_dot', 'custom')),
  icon_key TEXT NOT NULL DEFAULT 'file-text',     -- built-in icon key fallback
  custom_icon_s3_key TEXT,                        -- optional uploaded SVG/PNG in S3
  custom_icon_url TEXT,
  color_hex TEXT NOT NULL DEFAULT '#2563EB',
  sort_order INT NOT NULL DEFAULT 0,
  is_required BOOLEAN NOT NULL DEFAULT FALSE,
  has_expiration BOOLEAN NOT NULL DEFAULT TRUE,
  reminder_lead_days INT[] NOT NULL DEFAULT ARRAY[60, 30, 14, 7, 1, 0, -7],
  enabled_in_mobile BOOLEAN NOT NULL DEFAULT TRUE,
  scope TEXT NOT NULL DEFAULT 'vehicle' CHECK (scope IN ('vehicle', 'fleet', 'both')),
  metadata_schema JSONB NOT NULL DEFAULT '[]'::jsonb, -- admin-defined custom fields
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(org_id, slug)
);
CREATE INDEX IF NOT EXISTS idx_service_modules_order ON service_modules(org_id, sort_order);

-- Documents & Permits stored in Amazon S3 / MinIO
CREATE TABLE IF NOT EXISTS documents (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE, -- NULL when fleet-wide
  service_module_id UUID NOT NULL REFERENCES service_modules(id) ON DELETE RESTRICT,
  title TEXT NOT NULL,
  document_number TEXT,
  issuing_authority TEXT,
  issued_date DATE,
  expiration_date DATE,
  s3_bucket TEXT NOT NULL,
  s3_key TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  file_size_bytes BIGINT NOT NULL DEFAULT 0,
  sha256_checksum TEXT NOT NULL,
  version INT NOT NULL DEFAULT 1,
  is_current BOOLEAN NOT NULL DEFAULT TRUE,
  custom_metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  uploaded_by UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_documents_vehicle ON documents(org_id, vehicle_id, is_current);
CREATE INDEX IF NOT EXISTS idx_documents_expiration ON documents(org_id, expiration_date) WHERE is_current = TRUE;
CREATE INDEX IF NOT EXISTS idx_documents_module ON documents(org_id, service_module_id);

-- Expiration Reminder Rules
CREATE TABLE IF NOT EXISTS reminder_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  service_module_id UUID REFERENCES service_modules(id) ON DELETE CASCADE, -- NULL = all modules
  name TEXT NOT NULL,
  lead_days INT[] NOT NULL DEFAULT ARRAY[30, 14, 7, 1, 0],
  channels TEXT[] NOT NULL DEFAULT ARRAY['email', 'in_app'],
  recipient_emails TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  enabled BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Dispatched Alert Log (deduplicates reminders per doc + milestone day)
CREATE TABLE IF NOT EXISTS reminder_alerts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  document_id UUID NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  service_module_id UUID REFERENCES service_modules(id) ON DELETE SET NULL,
  milestone_days INT NOT NULL, -- e.g. 30, 14, 7, 1, 0, -7
  days_until_expiry INT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('info', 'warning', 'critical', 'expired')),
  title TEXT NOT NULL,
  message TEXT NOT NULL,
  channel TEXT NOT NULL, -- 'in_app' | 'email' | 'sms' | 'push'
  status TEXT NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'failed', 'acknowledged')),
  acknowledged_at TIMESTAMPTZ,
  acknowledged_by UUID REFERENCES users(id) ON DELETE SET NULL,
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE(document_id, milestone_days, channel)
);
CREATE INDEX IF NOT EXISTS idx_reminder_alerts_status ON reminder_alerts(org_id, status, sent_at DESC);

-- Audit Log for compliance tracking
CREATE TABLE IF NOT EXISTS audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity_type TEXT NOT NULL,
  entity_id TEXT,
  details JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
