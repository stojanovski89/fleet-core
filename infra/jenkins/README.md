# stoneBridgeOne — Jenkins Per-Client Provisioning & Ops Pipelines

All pipelines live in `infra/jenkins/`, pass parameters strictly through `withEnv` (zero shell injection), and authenticate to `stoneBridgeOne Control` (`ops-service`) using **HMAC-SHA256** (`X-SB-Timestamp` + `X-SB-Signature`) backed by Jenkins credential ID **`sb1-ops-hmac-secret`**.

| Pipeline | File | Purpose |
|---|---|---|
| **`sb1-tenant-provision`** | `Jenkinsfile.tenant-provision` | Spins up isolated per-client container stacks (`sb1-<slug>`) with **ONLY** the apps bought (`--profile drop-bridge` and/or `--profile permit-vault`) and syncs live entitlements |
| **`sb1-monitor`** | `Jenkinsfile.monitor` | Checks core + per-client container stack health, CPU/RAM/disk & S3 quotas every 15m |
| **`sb1-service-control`** | `Jenkinsfile.service-control` | Start / stop / restart an individual client's isolated stack without affecting other clients |
| **`sb1-scale-resources`** | `Jenkinsfile.scale-resources` | Resize `MEMORY_LIMIT_MB`, `CPU_LIMIT_MILLICORES`, replicas & AWS RDS sizing via Terraform |
| **`sb1-s3-upgrade`** | `Jenkinsfile.s3-upgrade` | Upgrade a client's isolated S3 prefix quota (`GB`) & recalculate live byte usage |
| **`sb1-geofence-config`** | `Jenkinsfile.geofence-config` | Reconfigure Drop Bridge geofence radius, pass-by dwell wait, checkout debounce & battery mode live |

## Example: Activate Permit Vault Later for a Drop-Bridge-Only Client
1. Day 1: Run `sb1-tenant-provision` with `TENANT_SLUG=apex-freight`, `ENABLE_DROP_BRIDGE=true`, `ENABLE_PERMIT_VAULT=false`.
2. Day 90: Re-run `sb1-tenant-provision` with `ENABLE_PERMIT_VAULT=true` — Jenkins spins up `apex-freight`'s isolated `Permit Vault` containers, auto-bootstraps default credential modules, flushes the Gateway cache, and unlocks **Permit Vault** in the client's portal and Android app with zero downtime.
