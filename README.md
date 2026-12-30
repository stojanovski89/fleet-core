# stoneBridgeOne

**stoneBridgeOne** is a security-hardened, multi-tenant cloud platform that unifies two modular fleet applications under **one custom-domain portal & Android driver app** while running each client in **their own isolated container stack**:

1. **`Permit Vault`** *(Compliance & Documents)*
   - **Web Portal:** 1,000+ vehicle directory, S3-encrypted compliance uploads, dynamic document categories & icons, automated expiration alerts, **49 CFR § 390.32 Paper-Required Guardrail**, and **Tamper-Evident Roadside Verification Pass**.
   - **Android App:** Offline-first Unit Readiness Cockpit + PIN-locked, SHA-256 signed **Roadside Verification Pass**.
2. **`Drop Bridge`** *(Driver Delivery Scanner + Dispatch + Accounting)*
   - **Android App (Driver Side):** Assigned trips/loads, route navigation, battery-smart geofence auto check-in/out, **in-cab camera BOL/POD/lumper scanner & uploader**, and driver pay visibility.
   - **Web Portal (Office Side):** **Dispatch View** (load creation, live geofence arrivals, **Pre-Dispatch Compliance Gate** when `Permit Vault` is active, live driver-uploaded paperwork) + **Accounting & Settlements View** (review & verify driver uploads, approve loads for billing, calculate CPM/bonus/% pay, 1-click Settlement Packet, CSV export).
3. **`stoneBridgeOne Control`** *(Separate Admin & Monitoring Service — `:5173`)*
   - Independent internal portal & API (`platform_admins` auth + TOTP MFA) that monitors every client's isolated container stack, manages custom domains, toggles app entitlements, and runs HMAC-authenticated Jenkins provisioning pipelines.

## Security Architecture (Defense-in-Depth)
- **Asymmetric RS256 JWT + JWKS** (`/.well-known/jwks.json`) with **`HttpOnly` cookies** (no `localStorage` tokens) and **rotating refresh tokens** with family reuse detection.
- **TOTP MFA** (RFC 6238 — works with Google Authenticator, Microsoft Authenticator, Authy, 1Password) + brute-force lockout.
- **Custom-Domain Host Binding** (`hostOrgId === token.orgId`) — client-supplied `x-tenant-id` headers are stripped and ignored.
- **Zero-Trust Gateway → Microservice Signing** (`X-SB-Context` HMAC-SHA256) + **Entitlement Gates** (`403 MODULE_NOT_LICENSED`).
- **PostgreSQL Row-Level Security (RLS)** via `withTenantTx(orgId)` across all tenant tables.
- **Per-Client Isolated Container Stacks (`infra/docker/docker-compose.tenant.yml`)** — separate network, containers, DB, and S3 prefix per client (`--profile permit-vault` and/or `--profile drop-bridge`).

## Quick Start

```bash
cp .env.example .env
docker compose up --build
```

- **Unified Client Portal (`stoneBridgeOne`):** `http://localhost:5174`
- **Separate Admin Monitor (`stoneBridgeOne Control`):** `http://localhost:5173`
- **Hardened API Gateway:** `http://localhost:8080`
- **MinIO (S3 Console):** `http://localhost:9001` (`fleetcore` / `fleetcore_minio_secret`)
- **Mailpit (Email Alerts Preview):** `http://localhost:8025`

Seed Platform Admin, 2 isolated clients (**Client 1** with both `Permit Vault` + `Drop Bridge`, **Client 2** with **`Drop Bridge` ONLY**), 1,000 vehicles, compliance docs, and trips:

```bash
npm install
npm run seed
npm run seed:v2
```

## Per-Client Isolated Container Stack (Zero Shared Blast Radius)

```bash
# Client 2 bought Drop Bridge ONLY (Permit Vault containers are NOT started):
TENANT_SLUG=apex-freight TENANT_DOMAIN=portal.apexfreight.local \
  docker compose -p sb1-apex-freight -f infra/docker/docker-compose.tenant.yml --profile drop-bridge up -d

# Later, Client 2 adds Permit Vault (activates Permit Vault containers without touching any other client):
TENANT_SLUG=apex-freight TENANT_DOMAIN=portal.apexfreight.local \
  docker compose -p sb1-apex-freight -f infra/docker/docker-compose.tenant.yml --profile drop-bridge --profile permit-vault up -d
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for full architecture and Jenkins pipeline details.
