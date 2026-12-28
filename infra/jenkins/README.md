# Fleet Core — Jenkins Automation & Ops Jobs

All 5 parameterized pipelines live here and talk straight to `ops-service` via the API Gateway (`http://gateway:8080` in Docker Compose or your AWS ALB URL in production):

1. **`Jenkinsfile.monitor`** — Health, container CPU/RAM/disk, and per-tenant S3 quota monitor (runs every 15 min).
2. **`Jenkinsfile.service-control`** — Start / stop / restart / status for any individual microservice (or all) per tenant stack.
3. **`Jenkinsfile.scale-resources`** — Increase `MEMORY_LIMIT_MB`, `CPU_LIMIT_MILLICORES`, `REPLICAS`, `RDS_INSTANCE_CLASS`, and `RDS_STORAGE_GB` (with Terraform plan support for AWS).
4. **`Jenkinsfile.s3-upgrade`** — Upgrade a client's isolated S3 prefix quota (`NEW_S3_QUOTA_GB`), storage class (`INTELLIGENT_TIERING`), and trigger live usage recalculation.
5. **`Jenkinsfile.geofence-config`** — Reconfigure `GEOFENCE_RADIUS_MILES` (default `0.5`), `DWELL_WAIT_MINUTES` (default `5`), `CHECKOUT_DEBOUNCE_MINUTES` (default `3`), and `BATTERY_MODE` (`balanced` / `low_power` / `high_accuracy`) live without rebuilding the Android APK.

## Optional Local Jenkins Container
Start Jenkins alongside Fleet Core using the `ops` Docker Compose profile:
```bash
docker compose --profile ops up -d jenkins
```
Then open `http://localhost:8090` and create Pipeline jobs pointing to `infra/jenkins/Jenkinsfile.*`.
