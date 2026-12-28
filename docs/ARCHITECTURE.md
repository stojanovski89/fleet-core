# Fleet Core — Architecture Overview

Fleet Core is a cloud-native, multi-service **Digital Permit Book** platform engineered for fleets of **1,000+ commercial vehicles**. It separates backend concerns into independent services deployable on **Amazon Web Services (AWS)** while running identically locally via Docker Compose + MinIO (S3-compatible) + Mailpit (SES preview).

## System Architecture

```mermaid
flowchart LR
    Admin["Admin Portal (React + Vite)"] --> GW["API Gateway (:8080)"]
    Android["Android Driver App (Kotlin + Compose)"] --> GW

    GW --> Auth["auth-service (:8081)<br/>SSO / OIDC / Offline Tokens"]
    GW --> Fleet["fleet-service (:8082)<br/>1,000+ Trucks & CSV Import"]
    GW --> Docs["document-service (:8083)<br/>Permit Vault & S3 Presign"]
    GW --> Cfg["config-service (:8084)<br/>Dynamic Services & Icons"]
    GW --> Rem["reminder-service (:8085)<br/>Expiry Scheduler & Alerts"]

    Auth --> PG[("PostgreSQL / Amazon RDS")]
    Fleet --> PG
    Docs --> PG
    Cfg --> PG
    Rem --> PG

    Docs --> S3[("MinIO / Amazon S3<br/>Documents Bucket")]
    Cfg --> S3Icons[("MinIO / Amazon S3<br/>Icons Bucket")]
    Rem --> SES["Mailpit / Amazon SES<br/>+ SNS / FCM hooks"]
```

## Key Capabilities

1. **Dynamic Multi-Service Admin Portal**
   - Admins create new compliance services/options (e.g., *IFTA*, *IRP Cab Card*, *2290 HVUT*, *DOT Annual Inspection*, *State Oversize Permits*, *Cargo Insurance*, *Liability Insurance*, or any custom module).
   - Each service supports a **built-in icon key or uploaded custom SVG/PNG icon (stored in S3)**, brand color, category, required flag, expiration rules, reminder lead times, and custom metadata fields.
   - Changes sync straight into the Android app's home grid — **no APK rebuild required**.

2. **Cloud-Native Document & Permit Vault (Amazon S3)**
   - Uses presigned PUT/GET URLs so large PDFs/scans upload directly to S3 without choking API servers.
   - Versioned records with **SHA-256 checksums** so the Android app only re-downloads changed files and verifies integrity offline.

3. **Automated Expiration Reminder Engine**
   - Daily cron scan (`0 7 * * *` UTC) + manual trigger from the Admin Portal.
   - Configurable lead-time milestones (`60, 30, 14, 7, 1, 0, -7` days).
   - Deduplicated alert log (`UNIQUE(document_id, milestone_days, channel)`) preventing duplicate emails.
   - Supports **Amazon SES** (email) + **in-app bell feed** + ready hooks for **Amazon SNS** (SMS) and **FCM** (Android push).

4. **Offline-First Android App (Real APK)**
   - **SSO Login** via OIDC / Amazon Cognito (Authorization Code + PKCE in Custom Tabs), supporting Microsoft Entra ID, Google Workspace, and Okta.
   - **Offline Login**: After an initial online sign-in, drivers set a 4–6 digit offline PIN (stored as a salted PBKDF2 hash in encrypted storage) and can optionally enable **BiometricPrompt**. When cellular signal drops, drivers unlock directly into their cached fleet & permit book.
   - **Truck Number Selector**: Instant search across 1,000+ cached truck numbers with offline readiness indicators.
   - **Roadside DOT Inspection Mode**: Native `PdfRenderer` + image viewer working 100% offline with zero signal, high-contrast layout, and expiration badges.
