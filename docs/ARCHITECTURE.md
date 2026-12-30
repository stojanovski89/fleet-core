# stoneBridgeOne — System Architecture

**stoneBridgeOne** is a multi-tenant, container-isolated cloud platform uniting **two independent fleet applications** — **`Permit Vault`** and **`Drop Bridge`** — behind a single custom-domain portal and Android driver app, governed by a separate **`stoneBridgeOne Control`** monitoring plane and Jenkins provisioning engine.

## System Topology

```mermaid
flowchart TB
    subgraph ClientPlane["Client Data Plane (Custom Domains)"]
        C1["Client 1 Browser\nexpress.stonebridgeone.local"]
        C2["Client 2 Browser\nportal.apexfreight.local"]
        MOB["stoneBridgeOne Android App\n(Permit Vault + Drop Bridge Scanner)"]

        PORTAL["Unified Client Portal (:5174)\nBranded Login + TOTP MFA + App Launcher"]
        GW["Hardened API Gateway (:8080)\n- Host -> Tenant Resolver\n- RS256 Auth + Domain Binding\n- App Entitlement Gate (403)\n- Signed X-SB-Context"]

        C1 & C2 --> PORTAL --> GW
        MOB --> GW

        GW --> AUTH["auth-service (:8081)\nRS256 JWKS + TOTP MFA + OIDC"]
        GW -->|"Requires: permit_vault"| PV["Permit Vault Services\nfleet (:8082) + docs (:8083)\nconfig (:8084) + reminders (:8085)"]
        GW -->|"Requires: drop_bridge"| DB["Drop Bridge Service\ntrips-service (:8086)\nDriver Scanner + Dispatch + Accounting"]
    end

    subgraph ControlPlane["Separate Admin & Monitoring Service (Private / VPN)"]
        CTL["stoneBridgeOne Control (:5173)\nPlatform Admin Login + Stack Monitor"]
        OPS["ops-service (:8087)\nControl Plane API (Platform JWT / Jenkins HMAC)"]
        JENK["Jenkins Provisioner (:8090)\nPer-Client Container Stacks & Entitlements"]

        CTL --> OPS
        JENK -->|"HMAC-SHA256 Signed"| OPS
    end

    subgraph Data["Zero-Trust Storage Layer"]
        PG[("PostgreSQL 16 + RLS\n(SET LOCAL app.current_tenant_id)")]
        S3[("MinIO / Amazon S3\ntenants/<slug>/permit_vault/...\ntenants/<slug>/drop_bridge/...")]
    end

    AUTH & PV & DB & OPS --> PG
    PV & DB --> S3
```

## Core Applications

1. **`Permit Vault` (Compliance & Regulatory Document Management)**
   - **Web Portal:** Manage 1,000+ power units, upload permits/registrations/insurance into isolated S3 prefixes, define dynamic categories & icons, monitor automated expiration alerts, enforce **49 CFR § 390.32 Paper-Required Guardrails** (HazMat & State Oversize/Overweight), and issue **PIN-locked Tamper-Evident Roadside Verification Passes**.
   - **Android App:** Offline-first Unit Readiness Cockpit hiding empty optional categories, highlighting missing mandatory credentials, and rendering native offline PDF/image viewers.

2. **`Drop Bridge` (Driver Delivery Scanner + Dispatch + Accounting)**
   - **Android App (Driver Side):** Active trip list, route navigation, battery-smart `GeofencingClient` auto check-in/out (`0.5 mi` radius / `5 min` pass-by dwell wait), in-cab camera BOL/POD/lumper scanner & upload, and live pay breakdown.
   - **Web Portal (Office Side):**
     - **Dispatch View:** Create/assign trips, monitor geofence arrivals & detention, run **Pre-Dispatch Compliance Gate** checks against `Permit Vault`, and view live driver-uploaded delivery paperwork.
     - **Accounting View:** Review & approve/reject driver-scanned BOLs/PODs, track accounting workflow status (`pending_docs` → `pending_review` → `verified` → `ready_to_bill` → `settled`), assemble 1-click Settlement Packets, and export CSV for accounting tools.

3. **`stoneBridgeOne Control` (Separate Admin & Monitoring Service)**
   - Isolated from client data domains; authenticates exclusively against `platform_admins` with TOTP MFA.
   - Monitors live health of all core services and per-client isolated container stacks, onboards clients & custom domains, toggles `permit_vault` and `drop_bridge` entitlements, scales S3 quotas/CPU/RAM, and audits Jenkins jobs.
