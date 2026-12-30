import { closeDb, withPlatformTx } from '../packages/db/src/index.js';
import {
  calculateDriverPay,
  classifyPaperRequirement,
  hashPassword,
  signDocumentDigest,
} from '../packages/shared/src/index.js';

async function seedV2() {
  console.log('Seeding stoneBridgeOne V3 (Platform Admin, 2 isolated clients, custom domains, entitlements & Drop Bridge loads)...');

  await withPlatformTx(async (client) => {
    // 1. Seed Platform Admin for stoneBridgeOne Control (isolated from client users!)
    await client.query(
      `INSERT INTO platform_admins (email, full_name, password_hash, role, active)
       VALUES ('admin@stonebridgeone.internal', 'stoneBridgeOne Control Owner', $1, 'platform_owner', TRUE)
       ON CONFLICT (email) DO NOTHING`,
      [hashPassword('Admin!SB1Control2026')],
    );

    // 2. Client 1: Primary Express client — BOTH Permit Vault + Drop Bridge ACTIVE
    const primaryRes = await client.query<{ id: string }>(
      `UPDATE organizations
       SET name = 'StoneBridge Express Logistics',
           portal_domain = 'express.stonebridgeone.local',
           container_project = 'sb1-fleet-core-express',
           container_network = 'sb1-net-fleet-core-express',
           s3_prefix = COALESCE(s3_prefix, 'tenants/' || slug || '/'),
           s3_quota_gb = GREATEST(s3_quota_gb, 100),
           service_tier = 'dedicated'
       WHERE slug = 'fleet-core-express'
       RETURNING id`,
    );
    const org1Id = primaryRes.rows[0]?.id;
    if (!org1Id) throw new Error('Primary org fleet-core-express not found. Run npm run seed first.');

    await client.query(
      `INSERT INTO tenant_domains (org_id, domain, is_primary, verified_at, tls_status)
       VALUES ($1, 'express.stonebridgeone.local', TRUE, NOW(), 'active')
       ON CONFLICT (domain) DO NOTHING`,
      [org1Id],
    );

    await client.query(
      `INSERT INTO tenant_entitlements (org_id, app_key, status, deployment_mode, container_stack_name, activated_by, activated_at)
       VALUES
         ($1, 'permit_vault', 'active', 'dedicated_container', 'sb1-fleet-core-express', 'seed-v3', NOW()),
         ($1, 'drop_bridge',  'active', 'dedicated_container', 'sb1-fleet-core-express', 'seed-v3', NOW())
       ON CONFLICT (org_id, app_key) DO UPDATE SET status = 'active', updated_at = NOW()`,
      [org1Id],
    );

    const demoPass = hashPassword('Client!SB1Demo2026');
    const org1Users = [
      ['admin@express.local', 'Alex Mercer (Org Admin)', 'tenant_admin'],
      ['dispatch@express.local', 'Jordan Lee (Dispatcher)', 'dispatcher'],
      ['accounting@express.local', 'Maya Chen (Accountant)', 'accountant'],
      ['compliance@express.local', 'Sarah Compliance', 'compliance_officer'],
      ['driver1001@express.local', 'Marcus Driver', 'driver'],
    ];
    for (const [email, fullName, role] of org1Users) {
      await client.query(
        `INSERT INTO users (org_id, email, full_name, role, password_hash, active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (org_id, LOWER(email)) DO UPDATE SET password_hash = EXCLUDED.password_hash, role = EXCLUDED.role`,
        [org1Id, email, fullName, role, demoPass],
      );
    }

    // 3. Client 2: Apex Freight LLC — Drop Bridge ACTIVE, Permit Vault INACTIVE (ready for Jenkins activation demo!)
    const org2Res = await client.query<{ id: string }>(
      `INSERT INTO organizations (
         name, slug, portal_domain, container_project, container_network, dedicated_db_name,
         accent_color, s3_prefix, s3_quota_gb, service_tier,
         memory_limit_mb, cpu_limit_millicores, enable_permit_book, enable_trips_bol,
         geofence_radius_miles, geofence_dwell_minutes, geofence_checkout_debounce_minutes, geofence_battery_mode
       ) VALUES (
         'Apex Freight LLC', 'apex-freight', 'portal.apexfreight.local',
         'sb1-apex-freight', 'sb1-net-apex-freight', 'sb1_apex_freight',
         '#0EA5E9', 'tenants/apex-freight/', 150, 'dedicated',
         2048, 2000, FALSE, TRUE, 0.5, 5, 3, 'low_power'
       )
       ON CONFLICT (slug) DO UPDATE SET portal_domain = EXCLUDED.portal_domain
       RETURNING id`,
    );
    const org2Id = org2Res.rows[0].id;

    await client.query(
      `INSERT INTO tenant_domains (org_id, domain, is_primary, verified_at, tls_status)
       VALUES ($1, 'portal.apexfreight.local', TRUE, NOW(), 'active')
       ON CONFLICT (domain) DO NOTHING`,
      [org2Id],
    );

    await client.query(
      `INSERT INTO tenant_entitlements (org_id, app_key, status, deployment_mode, container_stack_name, activated_by, activated_at)
       VALUES
         ($1, 'drop_bridge',  'active',   'dedicated_container', 'sb1-apex-freight', 'seed-v3', NOW()),
         ($1, 'permit_vault', 'inactive', 'dedicated_container', 'sb1-apex-freight', 'seed-v3', NULL)
       ON CONFLICT (org_id, app_key) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()`,
      [org2Id],
    );

    const apexPass = hashPassword('Apex!SB1Demo2026');
    for (const [email, fullName, role] of [
      ['admin@apexfreight.local', 'Taylor Brooks (Apex Admin)', 'tenant_admin'],
      ['accounting@apexfreight.local', 'Chris Rivera (Apex Accounting)', 'accountant'],
      ['driver@apexfreight.local', 'Sam Carter (Apex Driver)', 'driver'],
    ]) {
      await client.query(
        `INSERT INTO users (org_id, email, full_name, role, password_hash, active)
         VALUES ($1, $2, $3, $4, $5, TRUE)
         ON CONFLICT (org_id, LOWER(email)) DO UPDATE SET password_hash = EXCLUDED.password_hash`,
        [org2Id, email, fullName, role, apexPass],
      );
    }

    // 4. Backfill 49 CFR § 390.32 Paper-Required flags & cryptographic signatures on existing documents
    const docsRes = await client.query<{
      id: string;
      org_id: string;
      title: string;
      sha256_checksum: string;
      mod_slug: string;
      mod_name: string;
    }>(
      `SELECT d.id, d.org_id, d.title, d.sha256_checksum, m.slug AS mod_slug, m.name AS mod_name
       FROM documents d JOIN service_modules m ON m.id = d.service_module_id
       WHERE d.document_signature IS NULL`,
    );
    for (const doc of docsRes.rows) {
      const reg = classifyPaperRequirement({
        moduleSlug: doc.mod_slug,
        moduleName: doc.mod_name,
        title: doc.title,
      });
      const sig = signDocumentDigest(doc.org_id, doc.id, doc.sha256_checksum);
      await client.query(
        `UPDATE documents SET
           paper_required = $2,
           paper_requirement_reason = $3,
           regulatory_category = $4,
           document_signature = $5
         WHERE id = $1`,
        [doc.id, reg.paperRequired, reg.reason, reg.regulatoryCategory, sig],
      );
    }

    // 5. Seed sample Drop Bridge trips for BOTH Client 1 & Client 2 (strictly isolated!)
    const sampleTrips = [
      {
        orgId: org1Id,
        loadNumber: 'DB-8401',
        customerName: 'Midwest Logistics Corp',
        status: 'in_transit',
        accountingStatus: 'pending_review',
        unitNumber: '1001',
        driverEmail: 'driver1001@express.local',
        driverName: 'Marcus Driver',
        pickupName: 'Chicago Intermodal Hub',
        pickupAddress: 'Chicago, IL 60638',
        pickupLat: 41.7897,
        pickupLng: -87.7755,
        deliveryName: 'Columbus Distribution Ctr',
        deliveryAddress: 'Columbus, OH 43228',
        deliveryLat: 39.9612,
        deliveryLng: -83.1288,
        routeMiles: 300,
        bonusMiles: 200,
        bonusReason: 'Winter detour & priority wait bonus',
        payModel: 'per_mile' as const,
        ratePerMile: 0.68,
        loadRevenue: 2450,
        driverPercent: 0,
        flatRate: 0,
        accessorialPay: 75,
      },
      {
        orgId: org1Id,
        loadNumber: 'DB-8402',
        customerName: 'Sunbelt Foods Inc',
        status: 'completed',
        accountingStatus: 'verified',
        unitNumber: '1002',
        driverEmail: 'driver1001@express.local',
        driverName: 'Marcus Driver',
        pickupName: 'Dallas Cold Storage',
        pickupAddress: 'Dallas, TX 75241',
        pickupLat: 32.6581,
        pickupLng: -96.7623,
        deliveryName: 'Atlanta Market Terminal',
        deliveryAddress: 'Atlanta, GA 30315',
        deliveryLat: 33.6601,
        deliveryLng: -84.3822,
        routeMiles: 781,
        bonusMiles: 0,
        bonusReason: null,
        payModel: 'percent_of_load' as const,
        ratePerMile: 0,
        loadRevenue: 3400,
        driverPercent: 26,
        flatRate: 0,
        accessorialPay: 0,
      },
      {
        orgId: org2Id,
        loadNumber: 'APX-101',
        customerName: 'Summit Industrial Supply',
        status: 'in_transit',
        accountingStatus: 'pending_docs',
        unitNumber: 'A-501',
        driverEmail: 'driver@apexfreight.local',
        driverName: 'Sam Carter',
        pickupName: 'Indianapolis Freight Park',
        pickupAddress: 'Indianapolis, IN 46241',
        pickupLat: 39.7392,
        pickupLng: -86.2654,
        deliveryName: 'Nashville Cross-Dock',
        deliveryAddress: 'Nashville, TN 37210',
        deliveryLat: 36.1447,
        deliveryLng: -86.7429,
        routeMiles: 288,
        bonusMiles: 12,
        bonusReason: 'Tight appointment bonus',
        payModel: 'percent_of_load' as const,
        ratePerMile: 0,
        loadRevenue: 1850,
        driverPercent: 28,
        flatRate: 0,
        accessorialPay: 50,
      },
    ];

    for (const t of sampleTrips) {
      const totalPay = calculateDriverPay(t);
      await client.query(
        `INSERT INTO trips (
           org_id, load_number, customer_name, status, accounting_status,
           unit_number, driver_email, driver_name,
           pickup_name, pickup_address, pickup_lat, pickup_lng,
           delivery_name, delivery_address, delivery_lat, delivery_lng,
           route_miles, bonus_miles, bonus_reason, pay_model, rate_per_mile,
           load_revenue, driver_percent, flat_rate, accessorial_pay, total_driver_pay
         ) VALUES (
           $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,$26
         ) ON CONFLICT (org_id, load_number) DO NOTHING`,
        [
          t.orgId, t.loadNumber, t.customerName, t.status, t.accountingStatus,
          t.unitNumber, t.driverEmail, t.driverName,
          t.pickupName, t.pickupAddress, t.pickupLat, t.pickupLng,
          t.deliveryName, t.deliveryAddress, t.deliveryLat, t.deliveryLng,
          t.routeMiles, t.bonusMiles, t.bonusReason, t.payModel, t.ratePerMile,
          t.loadRevenue, t.driverPercent, t.flatRate, t.accessorialPay, totalPay,
        ],
      );
    }

    await client.query(
      `UPDATE organizations o SET s3_used_bytes = (
         COALESCE((SELECT SUM(file_size_bytes) FROM documents d WHERE d.org_id = o.id), 0) +
         COALESCE((SELECT SUM(file_size_bytes) FROM bol_documents b WHERE b.org_id = o.id), 0)
       )`,
    );
  });

  console.log('stoneBridgeOne V3 seed complete!');
  console.log('  stoneBridgeOne Control (:5173): admin@stonebridgeone.internal / Admin!SB1Control2026');
  console.log('  Client 1 (express.stonebridgeone.local — Permit Vault + Drop Bridge): admin@express.local / Client!SB1Demo2026');
  console.log('  Client 2 (portal.apexfreight.local     — Drop Bridge ONLY):           admin@apexfreight.local / Apex!SB1Demo2026');
  await closeDb();
}

seedV2().catch((err) => {
  console.error('stoneBridgeOne V3 seed failed:', err);
  process.exit(1);
});
