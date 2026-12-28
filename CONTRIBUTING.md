# Contributing to Fleet Core

Thanks for helping improve **Fleet Core**!

## Project Layout
- `services/` — Node.js/TypeScript microservices (`gateway`, `auth-service`, `fleet-service`, `document-service`, `config-service`, `reminder-service`)
- `packages/` — Shared TypeScript types, DB helper, and S3 helper
- `apps/admin-portal/` — React + Vite + Tailwind Admin Portal
- `apps/android/` — Native Kotlin + Jetpack Compose Android app
- `infra/` — PostgreSQL schema (`infra/db/init.sql`), Dockerfiles, and AWS Terraform (`infra/terraform/main.tf`)
- `scripts/seed.ts` — Seeds 1,000 sample trucks, service modules, and expiring permits

## Local Setup
1. Copy `.env.example` to `.env`.
2. Run `docker compose up --build -d` (starts Postgres, MinIO S3, Mailpit, all 6 microservices, and Admin Portal at `http://localhost:5173`).
3. Seed sample data:
   ```bash
   docker cp scripts/seed.ts fleet-core-document-service-1:/app/scripts/seed.ts
   docker exec fleet-core-document-service-1 npx tsx /app/scripts/seed.ts
   ```
4. For Android development, open `apps/android/` in Android Studio or run `./gradlew assembleDebug` (you'll get a local `local.properties` automatically).

## Workflow
1. Create a branch from `main` (e.g. `feat/driver-cdl-module` or `fix/gateway-timeout`).
2. Keep secrets out of commits (`.env`, keystores, AWS credentials, `local.properties`).
3. Open a Pull Request describing what changed and how you tested it.
