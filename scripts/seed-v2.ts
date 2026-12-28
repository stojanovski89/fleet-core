import { query, closeDb } from '../packages/db/src/index.js';
import { calculateDriverPay } from '../packages/shared/src/index.js';

async function seedV2() {
  console.log('Seeding Fleet Core V2 (2nd client tenant + realistic trips, bonus miles, % pay)...');

  // Ensure primary tenant has V2 defaults
  const primaryRes = await query<{ id: string }>(
    `UPDATE organizations
     SET s3_prefix = COALESCE(s3_prefix, 'tenants/' || slug || '/'),
         s3_quota_gb = GREATEST(s3_quota_gb, 50)
     WHERE slug = 'fleet-core-express'
     RETURNING id`,
  );
  const orgId = primaryRes.rows[0]?.id;
  if (!orgId) throw new Error('Primary org fleet-core-express not found');

  // Add second independent client fleet (Apex Freight LLC)
  await query(
    `INSERT INTO organizations (
       name, slug, accent_color, s3_prefix, s3_quota_gb, service_tier,
       memory_limit_mb, cpu_limit_millicores, enable_permit_book, enable_trips_bol,
       geofence_radius_miles, geofence_dwell_minutes, geofence_checkout_debounce_minutes, geofence_battery_mode
     ) VALUES (
       'Apex Freight LLC', 'apex-freight', '#06B6D4', 'tenants/apex-freight/', 150, 'dedicated',
       2048, 2000, TRUE, TRUE, 0.5, 5, 3, 'low_power'
     ) ON CONFLICT (slug) DO NOTHING`,
  );

  // Recalculate real S3 bytes stored
  await query(
    `UPDATE organizations o SET s3_used_bytes = (
       COALESCE((SELECT SUM(file_size_bytes) FROM documents d WHERE d.org_id = o.id), 0) +
       COALESCE((SELECT SUM(file_size_bytes) FROM bol_documents b WHERE b.org_id = o.id), 0)
     )`,
  );

  const sampleTrips = [
    {
      loadNumber: 'FC-8401',
      customerName: 'Midwest Logistics Corp',
      status: 'in_transit',
      unitNumber: '1001',
      driverEmail: 'driver1001@fleetcore.local',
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
      loadNumber: 'FC-8402',
      customerName: 'Sunbelt Foods Inc',
      status: 'assigned',
      unitNumber: '1002',
      driverEmail: 'driver1002@fleetcore.local',
      driverName: 'Elena Ortiz',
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
      loadNumber: 'FC-8403',
      customerName: 'Great Lakes Steel',
      status: 'completed',
      unitNumber: '1003',
      driverEmail: 'driver1003@fleetcore.local',
      driverName: 'Devon Brooks',
      pickupName: 'Gary Steel Mill Gate 4',
      pickupAddress: 'Gary, IN 46402',
      pickupLat: 41.6134,
      pickupLng: -87.3371,
      deliveryName: 'Detroit Assembly Yard',
      deliveryAddress: 'Detroit, MI 48209',
      deliveryLat: 42.3149,
      deliveryLng: -83.1059,
      routeMiles: 258,
      bonusMiles: 42,
      bonusReason: 'Oversize escort waiting bonus',
      payModel: 'per_mile' as const,
      ratePerMile: 0.72,
      loadRevenue: 1950,
      driverPercent: 0,
      flatRate: 0,
      accessorialPay: 100,
    },
  ];

  for (const t of sampleTrips) {
    const totalPay = calculateDriverPay(t);
    await query(
      `INSERT INTO trips (
         org_id, load_number, customer_name, status, unit_number, driver_email, driver_name,
         pickup_name, pickup_address, pickup_lat, pickup_lng,
         delivery_name, delivery_address, delivery_lat, delivery_lng,
         route_miles, bonus_miles, bonus_reason, pay_model, rate_per_mile,
         load_revenue, driver_percent, flat_rate, accessorial_pay, total_driver_pay,
         pickup_checkin_at, pickup_checkout_at, pickup_checkin_source,
         delivery_checkin_at, delivery_checkout_at, delivery_checkin_source, detention_minutes
       ) VALUES (
         $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24,$25,
         CASE WHEN $4 IN ('in_transit','completed') THEN NOW() - INTERVAL '6 hours' ELSE NULL END,
         CASE WHEN $4 IN ('in_transit','completed') THEN NOW() - INTERVAL '4 hours' ELSE NULL END,
         CASE WHEN $4 IN ('in_transit','completed') THEN 'geofence_auto' ELSE NULL END,
         CASE WHEN $4 = 'completed' THEN NOW() - INTERVAL '1 hour' ELSE NULL END,
         CASE WHEN $4 = 'completed' THEN NOW() - INTERVAL '15 minutes' ELSE NULL END,
         CASE WHEN $4 = 'completed' THEN 'geofence_auto' ELSE NULL END,
         CASE WHEN $4 = 'completed' THEN 45 ELSE 0 END
       ) ON CONFLICT (org_id, load_number) DO NOTHING`,
      [
        orgId, t.loadNumber, t.customerName, t.status, t.unitNumber, t.driverEmail, t.driverName,
        t.pickupName, t.pickupAddress, t.pickupLat, t.pickupLng,
        t.deliveryName, t.deliveryAddress, t.deliveryLat, t.deliveryLng,
        t.routeMiles, t.bonusMiles, t.bonusReason, t.payModel, t.ratePerMile,
        t.loadRevenue, t.driverPercent, t.flatRate, t.accessorialPay, totalPay,
      ],
    );
  }

  console.log('V2 seed complete! Multi-tenant client + 3 sample trips (CPM+Bonus & % of Load) ready.');
  await closeDb();
}

seedV2().catch((err) => {
  console.error('V2 seed failed:', err);
  process.exit(1);
});
