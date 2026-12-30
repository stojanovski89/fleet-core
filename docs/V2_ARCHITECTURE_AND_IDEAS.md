# stoneBridgeOne — Multi-Tenant Isolation, Security & Jenkins Operations

## 1. Per-Client Isolated Container Stacks (Zero Shared Blast Radius)
Every client runs in **their own isolated container project** (`sb1-<tenant-slug>`), isolated Docker network (`sb1-net-<tenant-slug>`), dedicated PostgreSQL database container, and IAM-scoped S3 prefix (`tenants/<slug>/`):

- **If Client 1 buys `Drop Bridge` ONLY:** Jenkins deploys `infra/docker/docker-compose.tenant.yml` with `--profile drop-bridge` ONLY. `Permit Vault` containers are not started (zero compute cost, zero attack surface).
- **If Client 1 later buys `Permit Vault`:** Jenkins runs `Jenkinsfile.tenant-provision` with `ENABLE_PERMIT_VAULT=true`, spinning up Client 1's isolated `Permit Vault` containers and updating `tenant_entitlements` + container routing endpoints live.
- **Fault Isolation:** If Client 1 spikes memory or restarts, Client 2 (`sb1-client2` on `sb1-net-client2`) is 100% unaffected.

## 2. Unique Compliance Differentiators
- **49 CFR § 390.32 Paper-Required Guardrail:** Automatically flags HazMat shipping papers (PHMSA 49 CFR Part 172) and State Oversize/Overweight permits as requiring physical paper in the cab, protecting fleets from roadside fines.
- **Tamper-Evident Roadside Verification Pass:** Every Permit Vault file's SHA-256 hash is server-signed; drivers generate a time-boxed, PIN-locked pass that officers can verify without browsing the driver's phone.
- **Pre-Dispatch Compliance Gate:** In `Drop Bridge`, dispatching a truck checks `Permit Vault` automatically to catch expired or missing required credentials before the truck rolls.
- **Smart Cockpit Visibility:** On Android, optional unattached categories stay hidden while missing required credentials appear in a compact readiness bar.

## 3. Jenkins Automation Jobs (`infra/jenkins/`)
All pipelines authenticate to `ops-service` using **HMAC-SHA256 (`X-SB-Timestamp` + `X-SB-Signature`)** and pass parameters safely via `withEnv` (zero shell injection):

| Job Name | File | Purpose |
|---|---|---|
| `sb1-tenant-provision` | `Jenkinsfile.tenant-provision` | Provision per-client isolated containers & activate/deactivate `permit_vault` and/or `drop_bridge` live with smoke tests |
| `sb1-monitor` | `Jenkinsfile.monitor` | Monitors service health, per-client stack status, CPU/RAM/disk & S3 quota thresholds |
| `sb1-service-control` | `Jenkinsfile.service-control` | Start / Stop / Restart individual or all containers in a specific client's isolated stack |
| `sb1-scale-resources` | `Jenkinsfile.scale-resources` | Resize Memory (`MB`), CPU (`millicores`), replicas, & AWS RDS sizing via Terraform |
| `sb1-s3-upgrade` | `Jenkinsfile.s3-upgrade` | Upgrade a client's S3 quota (`GB`), recalculate live bytes, & enable Intelligent-Tiering |
| `sb1-geofence-config` | `Jenkinsfile.geofence-config` | Reconfigure geofence radius (`0.5 mi`), pass-by dwell wait (`5 min`), checkout debounce (`3 min`), and battery mode |
