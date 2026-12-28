# Fleet Core V2 — Architecture, Design Decisions & Recommendations

## 1. One Android App vs. Two Separate Apps?
**Recommendation: ONE unified Android app (`Fleet Core Driver`) with 2 modular hubs inside it**, controlled per client/fleet by feature flags (`enable_permit_book` and `enable_trips_bol`).

| Factor | 1 Unified App (Recommended) | 2 Separate Apps |
|---|---|---|
| Driver UX | Single SSO + offline PIN login, single truck selector | Drivers must install, log in, and switch between 2 apps |
| Battery / Geofencing | **1** OS-level `GeofencingClient` registration | 2 apps competing for Android background/location quotas |
| Multi-tenant Sales | Turn *Permit Book* or *Trips & BOL* on/off per client from Admin Portal | Separate APK builds & release cycles per customer |
| Offline Storage | Shared Room DB & WorkManager sync queue | Duplicated caching & sync logic |

**Best layout:** Bottom navigation bar with 3 crisp tabs: **Permits** | **Trips & BOL** | **Pay & Profile**. (Clients who only buy Permit Book only see Permits!)

---

## 2. Unattached Permit Icons: Hide or Show?
**Recommendation: Hybrid Smart Visibility** (clean, original, zero clutter, zero compliance blind spots):
- **Optional / unattached services** (e.g., HazMat Permit, State Oversize Trip Permit when none is uploaded for Truck #1001): **Hidden from the main driver grid** so drivers only see real, usable papers!
- **Required DOT documents that are missing** (e.g., missing IRP Cab Card or Annual Inspection): shown as a **compact warning banner / collapsible "Missing Required (1)" chip** at the top of Permits so neither the driver nor safety team misses a roadside violation.
- Every attached document renders as a **realistic mini-certificate card** (subtle colored header band, document number, expiration countdown ring, and verified offline checkmark) — completely original to Fleet Core.

---

## 3. Multi-Tenant Fleet / Client Isolation (Same S3 Bucket, Isolated Spaces)
Every fleet/client (`organizations` row) is completely independent:
- **PostgreSQL Isolation:** Every table (`vehicles`, `documents`, `service_modules`, `trips`, `bol_documents`, `geofence_events`, `ops_events`) is strictly scoped by `org_id`. Switching active client in the Admin Portal scopes **every view & API call** to that tenant via the `x-tenant-id` header (or JWT `orgId`).
- **Amazon S3 Prefix Isolation:** All files for a client live strictly under:
  - `s3://fleet-core-documents/tenants/<org-slug>/vehicles/<unit>/<file>.pdf`
  - `s3://fleet-core-documents/tenants/<org-slug>/loads/<load-number>/bol/<file>`
  - In AWS production, attach an **IAM session policy** scoped to `arn:aws:s3:::fleet-core-documents/tenants/${orgSlug}/*` so one client can never read another client's files.
- **Upgradable S3 Quotas:** Each tenant has `s3_quota_gb` and live `s3_used_bytes`. When usage approaches threshold (or a client upgrades their plan), the **S3 Quota Upgrade** service + Jenkins job bumps the quota immediately (and on AWS can enable S3 Intelligent-Tiering / EBS or RDS storage expansion via Terraform variables).
- **Dedicated vs. Shared Compute:** Tenants start `shared` on the core cluster, or flip to `dedicated` (`cpu_limit_millicores`, `memory_limit_mb`, dedicated ECS service via Jenkins + Terraform workspace!).

---

## 4. Battery-Friendly Auto Check-In / Auto Check-Out (Geofencing)
Continuous GPS polling drains a truck driver's phone in hours. Instead, Fleet Core uses **Android Play Services `GeofencingClient`** (OS hardware-batched Wi-Fi/cell/low-power location):
1. **Default Radius:** `0.5 miles` (`804.67 meters`) around pickup and delivery lat/lng — **configurable via Jenkins!**
2. **Pass-By Protection (Dwell Wait):** Uses `GEOFENCE_TRANSITION_DWELL` with **`loiteringDelay = dwellMinutes * 60_000`** (default **`5 minutes`** — **configurable via Jenkins!**). If a driver simply passes the shipper on the highway in 30 seconds, Android **ignores** it and logs `IGNORED_PASSBY`.
3. **Auto Check-Out:** Once checked in, `GEOFENCE_TRANSITION_EXIT` starts a confirmation debounce (default **`3 minutes`** — **configurable via Jenkins!**) before recording `delivery_checkout_at` / `pickup_checkout_at` and computing **detention minutes** for accounting.
4. **Live Reconfiguration:** Running the Jenkins job **`fleet-core-geofence-config`** pushes new parameters to `PUT /api/ops/tenants/:id/geofence` — Android picks them up on its next sync with **zero app rebuild**.

---

## 5. Jenkins Jobs Included (`infra/jenkins/`)
| Job Name | File | Purpose |
|---|---|---|
| `fleet-core-monitor` | `Jenkinsfile.monitor` | Checks all microservices, Postgres, S3/MinIO, container RAM/CPU/disk & tenant S3 quota alerts |
| `fleet-core-service-control` | `Jenkinsfile.service-control` | Start / Stop / Restart individual or all services (per tenant stack or global) |
| `fleet-core-scale-resources` | `Jenkinsfile.scale-resources` | Increase/adjust container Memory (`MB`), CPU (`millicores`), replicas, & RDS/machine size (Terraform plan/apply) |
| `fleet-core-s3-upgrade` | `Jenkinsfile.s3-upgrade` | Upgrade a client's S3 storage quota (`GB`), recalculate live usage, & toggle S3 lifecycle tiering |
| `fleet-core-geofence-config` | `Jenkinsfile.geofence-config` | Reconfigure `GEOFENCE_RADIUS_MILES`, `DWELL_WAIT_MINUTES`, `CHECKOUT_DEBOUNCE_MINUTES`, and `BATTERY_MODE` |
