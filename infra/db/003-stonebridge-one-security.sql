-- stoneBridgeOne — V3 Security, Custom Domains, Per-Client Isolated Containers,
-- App Entitlements (Permit Vault & Drop Bridge), TOTP MFA, Roadside Pass & PostgreSQL RLS

-- 1. Upgrade organizations for stoneBridgeOne isolated container stacks & custom domains
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS portal_domain TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS container_project TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS container_network TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS dedicated_db_name TEXT;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS entitlement_version INT NOT NULL DEFAULT 1;
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'active'
  CHECK (status IN ('provisioning', 'active', 'suspended', 'decommissioned'));

UPDATE organizations
SET container_project = COALESCE(container_project, 'sb1-' || slug),
    container_network = COALESCE(container_network, 'sb1-net-' || slug),
    dedicated_db_name = COALESCE(dedicated_db_name, 'sb1_' || REPLACE(slug, '-', '_'))
WHERE container_project IS NULL;

-- 2. Custom Domains per Client (verified Host-header -> tenant binding)
CREATE TABLE IF NOT EXISTS tenant_domains (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  domain TEXT UNIQUE NOT NULL, -- e.g. portal.apexfreight.com or express.stonebridgeone.local
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  verification_token TEXT NOT NULL DEFAULT encode(gen_random_bytes(16), 'hex'),
  verified_at TIMESTAMPTZ,
  tls_status TEXT NOT NULL DEFAULT 'pending' CHECK (tls_status IN ('pending', 'active', 'failed')),
  sso_enforced BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_tenant_domains_org ON tenant_domains(org_id);
CREATE INDEX IF NOT EXISTS idx_tenant_domains_domain ON tenant_domains(LOWER(domain));

-- 3. Per-Client App Entitlements & Isolated Container Stack Endpoints
-- Controlled by Jenkins (`Jenkinsfile.tenant-provision`) and stoneBridgeOne Control
CREATE TABLE IF NOT EXISTS tenant_entitlements (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  app_key TEXT NOT NULL CHECK (app_key IN ('permit_vault', 'drop_bridge')),
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('inactive', 'trial', 'active', 'suspended')),
  plan_tier TEXT NOT NULL DEFAULT 'standard',
  deployment_mode TEXT NOT NULL DEFAULT 'dedicated_container' CHECK (deployment_mode IN ('dedicated_container', 'shared')),
  container_stack_name TEXT,
  service_endpoints_json JSONB NOT NULL DEFAULT '{}'::jsonb, -- e.g. {"trips":"http://sb1-apex-trips:8086"}
  limits_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  activated_by TEXT NOT NULL DEFAULT 'system',
  activated_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (org_id, app_key)
);
CREATE INDEX IF NOT EXISTS idx_tenant_entitlements_org ON tenant_entitlements(org_id, status);

-- 4. Upgrade tenant users: scrypt password hash, TOTP MFA, lockout, per-app RBAC, tenant-scoped email
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_secret TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS totp_enabled BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE users ADD COLUMN IF NOT EXISTS app_roles TEXT[] NOT NULL DEFAULT ARRAY['permit_vault_viewer', 'drop_bridge_driver']::TEXT[];
ALTER TABLE users ADD COLUMN IF NOT EXISTS failed_login_attempts INT NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS locked_until TIMESTAMPTZ;

-- Expand allowed user roles to support Drop Bridge Dispatch & Accounting cleanly
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_role_check' AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users DROP CONSTRAINT users_role_check;
  END IF;
END $$;
ALTER TABLE users ADD CONSTRAINT users_role_check
  CHECK (role IN ('super_admin', 'tenant_admin', 'fleet_manager', 'compliance_officer', 'dispatcher', 'accountant', 'driver'));

-- Replace global unique email with tenant-scoped unique(org_id, email)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'users_email_key' AND conrelid = 'users'::regclass
  ) THEN
    ALTER TABLE users DROP CONSTRAINT users_email_key;
  END IF;
END $$;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_org_email_unique ON users (org_id, LOWER(email));

-- 5. Separate Platform Admins (stoneBridgeOne Control — isolated from client tenant users!)
CREATE TABLE IF NOT EXISTS platform_admins (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  email TEXT UNIQUE NOT NULL,
  full_name TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  totp_secret TEXT,
  totp_enabled BOOLEAN NOT NULL DEFAULT FALSE,
  role TEXT NOT NULL DEFAULT 'sre_operator' CHECK (role IN ('platform_owner', 'sre_operator', 'security_auditor')),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  failed_login_attempts INT NOT NULL DEFAULT 0,
  locked_until TIMESTAMPTZ,
  last_login_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 6. Rotating Refresh Tokens with Reuse Detection
CREATE TABLE IF NOT EXISTS refresh_tokens (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
  user_id UUID NOT NULL,
  token_type TEXT NOT NULL DEFAULT 'tenant' CHECK (token_type IN ('tenant', 'platform')),
  token_hash TEXT UNIQUE NOT NULL,
  family_id UUID NOT NULL,
  revoked BOOLEAN NOT NULL DEFAULT FALSE,
  replaced_by_hash TEXT,
  expires_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_family ON refresh_tokens(family_id);
CREATE INDEX IF NOT EXISTS idx_refresh_tokens_user ON refresh_tokens(user_id, revoked);

-- 7. Upgrade Permit Vault documents for 49 CFR 390.32 Paper-Required Guardrail & Tamper-Evident Signatures
ALTER TABLE documents ADD COLUMN IF NOT EXISTS paper_required BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS paper_requirement_reason TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS document_signature TEXT;
ALTER TABLE documents ADD COLUMN IF NOT EXISTS regulatory_category TEXT DEFAULT 'fmcsa_electronic';

-- 8. Upgrade Drop Bridge trips & BOL documents for Accounting Review & Settlement Workflow
ALTER TABLE trips ADD COLUMN IF NOT EXISTS accounting_status TEXT NOT NULL DEFAULT 'pending_docs'
  CHECK (accounting_status IN ('pending_docs', 'pending_review', 'verified', 'ready_to_bill', 'settled', 'disputed'));
ALTER TABLE trips ADD COLUMN IF NOT EXISTS accounting_reviewed_by TEXT;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS accounting_reviewed_at TIMESTAMPTZ;
ALTER TABLE trips ADD COLUMN IF NOT EXISTS accounting_notes TEXT;

ALTER TABLE bol_documents ADD COLUMN IF NOT EXISTS review_status TEXT NOT NULL DEFAULT 'pending'
  CHECK (review_status IN ('pending', 'approved', 'rejected'));
ALTER TABLE bol_documents ADD COLUMN IF NOT EXISTS reviewed_by TEXT;
ALTER TABLE bol_documents ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMPTZ;
ALTER TABLE bol_documents ADD COLUMN IF NOT EXISTS review_notes TEXT;

-- 9. Tamper-Evident Roadside Verification Passes (PIN-locked, QR-verifiable, time-boxed)
CREATE TABLE IF NOT EXISTS roadside_passes (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
  vehicle_id UUID REFERENCES vehicles(id) ON DELETE CASCADE,
  unit_number TEXT,
  pass_code TEXT UNIQUE NOT NULL,
  pin_hash TEXT NOT NULL,
  document_ids UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  manifest_sha256 TEXT NOT NULL,
  manifest_signature TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  created_by UUID REFERENCES users(id) ON DELETE SET NULL,
  verified_count INT NOT NULL DEFAULT 0,
  last_verified_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_roadside_passes_org ON roadside_passes(org_id, expires_at DESC);

-- 10. Backfill Permit Vault & Drop Bridge entitlements for existing organizations
INSERT INTO tenant_entitlements (org_id, app_key, status, plan_tier, deployment_mode, container_stack_name, activated_by, activated_at)
SELECT
  id,
  'permit_vault',
  CASE WHEN COALESCE(enable_permit_book, TRUE) THEN 'active' ELSE 'inactive' END,
  'standard',
  'dedicated_container',
  'sb1-' || slug,
  'migration-003',
  CASE WHEN COALESCE(enable_permit_book, TRUE) THEN NOW() ELSE NULL END
FROM organizations
ON CONFLICT (org_id, app_key) DO NOTHING;

INSERT INTO tenant_entitlements (org_id, app_key, status, plan_tier, deployment_mode, container_stack_name, activated_by, activated_at)
SELECT
  id,
  'drop_bridge',
  CASE WHEN COALESCE(enable_trips_bol, TRUE) THEN 'active' ELSE 'inactive' END,
  'standard',
  'dedicated_container',
  'sb1-' || slug,
  'migration-003',
  CASE WHEN COALESCE(enable_trips_bol, TRUE) THEN NOW() ELSE NULL END
FROM organizations
ON CONFLICT (org_id, app_key) DO NOTHING;

-- 11. PostgreSQL Row-Level Security (RLS) Defense-in-Depth Policies
-- Every tenant-scoped table enforces org_id = current_setting('app.current_tenant_id', true)::uuid
-- unless the Control Plane explicitly sets app.platform_admin = 'true' inside withPlatformTx().
DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'users',
    'vehicles',
    'service_modules',
    'documents',
    'reminder_rules',
    'reminder_alerts',
    'trips',
    'bol_documents',
    'geofence_events',
    'audit_logs',
    'roadside_passes'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation_policy ON %I USING (
         COALESCE(current_setting(''app.platform_admin'', true), ''false'') = ''true''
         OR org_id::text = current_setting(''app.current_tenant_id'', true)
       ) WITH CHECK (
         COALESCE(current_setting(''app.platform_admin'', true), ''false'') = ''true''
         OR org_id::text = current_setting(''app.current_tenant_id'', true)
       )',
      tbl
    );
  END LOOP;
END $$;
