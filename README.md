# Fleet Core

Multi-service, AWS-ready **Digital Permit Book** platform for fleets of **1,000+ trucks**:

- **Backend Microservices** (`services/`): Gateway, Auth/SSO, Fleet, Document Vault (S3), Dynamic Service & Icon Config, Expiration Reminder Engine
- **Admin Portal** (`apps/admin-portal`): React + TypeScript + Tailwind dashboard to manage 1,000+ vehicles, bulk upload permits, configure custom services/icons dynamically, and monitor expiration alerts
- **Android Driver App** (`apps/android`): Native Kotlin + Jetpack Compose app with SSO + offline PIN/biometric login, truck number selector, dynamic icon-driven permit book, and offline PDF/image DOT inspection viewer
- **AWS Infrastructure** (`infra/terraform/main.tf`): S3 buckets, Cognito User Pool (OIDC), RDS PostgreSQL 16, EventBridge scheduler, SNS topic, ECS cluster
- **Local Cloud Stack** (`docker-compose.yml`): PostgreSQL 16 + MinIO (S3) + Mailpit (SES preview) + all microservices + Admin Portal

## Quick Start (Backend + Admin Portal)

```bash
cp .env.example .env
docker compose up --build
```

- Admin Portal: `http://localhost:5173`
- API Gateway: `http://localhost:8080`
- MinIO (S3 Console): `http://localhost:9001` (`fleetcore` / `fleetcore_minio_secret`)
- Mailpit (Email Alerts Preview): `http://localhost:8025`

Seed **1,000 realistic trucks** (`1001`–`2000`), dynamic permit/insurance modules, expiring documents, and reminder rules:

```bash
npm install
npm run seed
```

## Build the Android APK

```bash
cd apps/android
./gradlew assembleDebug
```

Output APK: `apps/android/app/build/outputs/apk/debug/app-debug.apk`

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full architecture diagram and AWS deployment notes.
