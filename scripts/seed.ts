import crypto from 'node:crypto';
import { query, closeDb } from '../packages/db/src/index.js';
import { uploadBufferToS3, DOCUMENTS_BUCKET } from '../packages/s3/src/index.js';

const MAKES = ['Freightliner', 'Kenworth', 'Peterbilt', 'Volvo', 'International', 'Mack'];
const MODELS: Record<string, string> = {
  Freightliner: 'Cascadia',
  Kenworth: 'T680',
  Peterbilt: '579',
  Volvo: 'VNL 860',
  International: 'LT625',
  Mack: 'Anthem',
};
const STATES = ['IL', 'TX', 'CA', 'OH', 'GA', 'IN', 'PA', 'FL', 'MO', 'WI'];
const TERMINALS = ['Chicago Hub', 'Dallas Yard', 'Atlanta North', 'Columbus East', 'Laredo South'];

const DEFAULT_MODULES = [
  {
    slug: 'auto-liability-insurance',
    name: 'Auto Liability Insurance',
    description: 'COI & proof of auto liability coverage',
    category: 'insurance',
    iconKey: 'shield-check',
    colorHex: '#2563EB',
    sortOrder: 1,
    isRequired: true,
    hasExpiration: true,
    scope: 'both',
    leadDays: [60, 30, 14, 7, 1, 0, -7],
  },
  {
    slug: 'cargo-insurance',
    name: 'Motor Truck Cargo Insurance',
    description: 'Cargo coverage certificate for DOT & shippers',
    category: 'insurance',
    iconKey: 'lock',
    colorHex: '#4F46E5',
    sortOrder: 2,
    isRequired: true,
    hasExpiration: true,
    scope: 'fleet',
    leadDays: [60, 30, 14, 7, 1, 0],
  },
  {
    slug: 'irp-cab-card',
    name: 'IRP Cab Card / Registration',
    description: 'Apportioned registration cab card per power unit',
    category: 'registration',
    iconKey: 'id-card',
    colorHex: '#059669',
    sortOrder: 3,
    isRequired: true,
    hasExpiration: true,
    scope: 'vehicle',
    leadDays: [60, 30, 14, 7, 1, 0, -7],
  },
  {
    slug: 'ifta-license',
    name: 'IFTA License & Decals',
    description: 'International Fuel Tax Agreement license copy',
    category: 'permits',
    iconKey: 'fuel',
    colorHex: '#D97706',
    sortOrder: 4,
    isRequired: true,
    hasExpiration: true,
    scope: 'fleet',
    leadDays: [60, 30, 14, 7, 1, 0],
  },
  {
    slug: 'dot-annual-inspection',
    name: 'DOT Annual Inspection',
    description: 'Federal FMCSA annual vehicle inspection report',
    category: 'safety',
    iconKey: 'clipboard-check',
    colorHex: '#DC2626',
    sortOrder: 5,
    isRequired: true,
    hasExpiration: true,
    scope: 'vehicle',
    leadDays: [45, 30, 14, 7, 1, 0, -7],
  },
  {
    slug: 'hvut-2290',
    name: 'IRS Form 2290 (HVUT)',
    description: 'Heavy Vehicle Use Tax stamped Schedule 1',
    category: 'permits',
    iconKey: 'receipt',
    colorHex: '#7C3AED',
    sortOrder: 6,
    isRequired: true,
    hasExpiration: true,
    scope: 'vehicle',
    leadDays: [60, 30, 14, 7, 1, 0],
  },
  {
    slug: 'state-permits',
    name: 'State & Oversize Permits',
    description: 'KY, NY HUT, NM, OR, and special trip permits',
    category: 'permits',
    iconKey: 'map-pin',
    colorHex: '#0891B2',
    sortOrder: 7,
    isRequired: false,
    hasExpiration: true,
    scope: 'vehicle',
    leadDays: [30, 14, 7, 1, 0],
  },
  {
    slug: 'eld-manual',
    name: 'ELD Cab Card & Manual',
    description: 'FMCSA ELD instruction sheet & malfunction guide',
    category: 'eld_dot',
    iconKey: 'radio',
    colorHex: '#0F172A',
    sortOrder: 8,
    isRequired: true,
    hasExpiration: false,
    scope: 'fleet',
    leadDays: [],
  },
  {
    slug: 'hazmat-certificate',
    name: 'HazMat Safety Permit',
    description: 'PHMSA HazMat registration & special permit',
    category: 'safety',
    iconKey: 'flame',
    colorHex: '#EA580C',
    sortOrder: 9,
    isRequired: false,
    hasExpiration: true,
    scope: 'fleet',
    leadDays: [60, 30, 14, 7, 1, 0],
  },
];

function makeSamplePdf(title: string, unit: string, expires: string): Buffer {
  // Minimal valid PDF document so native PdfRenderer and browsers open it cleanly
  const text = `FLEET CORE PERMIT: ${title} | UNIT: ${unit} | EXP: ${expires}`;
  const pdf = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /Resources << /Font << /F1 4 0 R >> >> /MediaBox [0 0 612 792] /Contents 5 0 R >> endobj
4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj
5 0 obj << /Length ${text.length + 52} >> stream
BT /F1 14 Tf 50 720 Td (${text.replace(/[()\\]/g, '')}) Tj ET
endstream endobj
xref
0 6
0000000000 65535 f 
0000000009 00000 n 
0000000058 00000 n 
0000000115 00000 n 
0000000241 00000 n 
0000000309 00000 n 
trailer << /Size 6 /Root 1 0 R >>
startxref
${390 + text.length}
%%EOF`;
  return Buffer.from(pdf, 'utf-8');
}

function addDaysISO(offset: number): string {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
}

async function seed() {
  console.log('Seeding Fleet Core database (1,000 trucks + modules + permits)...');

  // 1. Organization
  const orgRes = await query<{ id: string }>(
    `INSERT INTO organizations (name, slug, primary_color, accent_color, sso_provider)
     VALUES ('Fleet Core Express Logistics', 'fleet-core-express', '#0F172A', '#2563EB', 'dev')
     ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name
     RETURNING id`,
  );
  const orgId = orgRes.rows[0].id;

  // 2. Demo Admin & Driver users
  await query(
    `INSERT INTO users (org_id, email, full_name, role)
     VALUES
       ($1, 'admin@fleetcore.local', 'Nikola Admin', 'super_admin'),
       ($1, 'compliance@fleetcore.local', 'Sarah Compliance', 'compliance_officer'),
       ($1, 'driver1001@fleetcore.local', 'Marcus Driver', 'driver')
     ON CONFLICT (org_id, LOWER(email)) DO NOTHING`,
    [orgId],
  );

  // 3. Dynamic Service Modules
  const moduleIds = new Map<string, string>();
  for (const mod of DEFAULT_MODULES) {
    const res = await query<{ id: string }>(
      `INSERT INTO service_modules (
         org_id, slug, name, description, category, icon_key, color_hex,
         sort_order, is_required, has_expiration, reminder_lead_days, scope
       )
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (org_id, slug) DO UPDATE SET name = EXCLUDED.name
       RETURNING id`,
      [
        orgId,
        mod.slug,
        mod.name,
        mod.description,
        mod.category,
        mod.iconKey,
        mod.colorHex,
        mod.sortOrder,
        mod.isRequired,
        mod.hasExpiration,
        mod.leadDays,
        mod.scope,
      ],
    );
    moduleIds.set(mod.slug, res.rows[0].id);
  }

  // 4. Bulk insert 1,000 trucks (units 1001..2000)
  const vehicleValues: unknown[] = [];
  const placeholders: string[] = [];
  let p = 1;
  for (let i = 0; i < 1000; i++) {
    const unitNum = String(1001 + i);
    const make = MAKES[i % MAKES.length];
    const model = MODELS[make];
    const state = STATES[i % STATES.length];
    const terminal = TERMINALS[i % TERMINALS.length];
    const status = i % 37 === 0 ? 'maintenance' : i % 83 === 0 ? 'inactive' : 'active';
    const vin = `1FUJGLDR${String(10000000 + i).padStart(9, '0')}`.slice(0, 17);
    const plate = `FC${state}${String(1000 + i)}`;
    placeholders.push(
      `($${p++},$${p++},$${p++},$${p++},$${p++},'tractor',$${p++},$${p++},$${p++},$${p++},$${p++})`,
    );
    vehicleValues.push(
      orgId,
      unitNum,
      vin,
      plate,
      state,
      make,
      model,
      2021 + (i % 6),
      terminal,
      status,
    );
  }

  await query(
    `INSERT INTO vehicles (
       org_id, unit_number, vin, plate_number, plate_state,
       vehicle_type, make, model, model_year, terminal, status
     ) VALUES ${placeholders.join(',')}
     ON CONFLICT (org_id, unit_number) DO NOTHING`,
    vehicleValues,
  );

  // 5. Reminder rule
  await query(
    `INSERT INTO reminder_rules (org_id, name, lead_days, channels, recipient_emails, enabled)
     VALUES ($1, 'Default Fleet Compliance Rule', ARRAY[60,30,14,7,1,0,-7], ARRAY['email','in_app'], ARRAY['compliance@fleetcore.local','admin@fleetcore.local'], TRUE)
     ON CONFLICT DO NOTHING`,
    [orgId],
  );

  // 6. Seed fleet-wide sample docs + per-truck sample docs for first 40 trucks
  const fleetDocConfigs = [
    { slug: 'cargo-insurance', title: 'Fleet Motor Truck Cargo COI 2026', offset: 14 },
    { slug: 'ifta-license', title: 'IFTA Master License 2026', offset: 29 },
    { slug: 'eld-manual', title: 'ELD Driver Instruction & Malfunction Sheet', offset: null as number | null },
    { slug: 'auto-liability-insurance', title: 'Fleet Auto Liability Policy', offset: 7 },
    { slug: 'hazmat-certificate', title: 'PHMSA HazMat Registration', offset: 120 },
  ];

  for (const cfg of fleetDocConfigs) {
    const modId = moduleIds.get(cfg.slug)!;
    const exp = cfg.offset === null ? null : addDaysISO(cfg.offset);
    const pdf = makeSamplePdf(cfg.title, 'FLEET', exp ?? 'NO EXPIRY');
    const checksum = crypto.createHash('sha256').update(pdf).digest('hex');
    const s3Key = `${orgId}/fleet/${cfg.slug}-v1.pdf`;
    try {
      await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, pdf, 'application/pdf');
    } catch {
      console.warn(`Warning: could not upload ${s3Key} to S3 (is MinIO running?). Metadata will still be seeded.`);
    }
    await query(
      `INSERT INTO documents (
         org_id, vehicle_id, service_module_id, title, document_number, issuing_authority,
         issued_date, expiration_date, s3_bucket, s3_key, original_filename, mime_type,
         file_size_bytes, sha256_checksum
       ) VALUES ($1,NULL,$2,$3,$4,'FMCSA / Carrier',$5,$6,$7,$8,$9,'application/pdf',$10,$11)`,
      [
        orgId,
        modId,
        cfg.title,
        `FLT-${cfg.slug.slice(0, 4).toUpperCase()}-2026`,
        addDaysISO(-330),
        exp,
        DOCUMENTS_BUCKET,
        s3Key,
        `${cfg.slug}.pdf`,
        pdf.byteLength,
        checksum,
      ],
    );
  }

  const sampleTrucks = await query<{ id: string; unit_number: string }>(
    `SELECT id, unit_number FROM vehicles WHERE org_id = $1 ORDER BY unit_number ASC LIMIT 40`,
    [orgId],
  );

  for (let i = 0; i < sampleTrucks.rows.length; i++) {
    const truck = sampleTrucks.rows[i];
    const expiryPattern = [-3, 1, 5, 7, 14, 28, 60, 180];
    const irpOffset = expiryPattern[i % expiryPattern.length];
    const dotOffset = expiryPattern[(i + 3) % expiryPattern.length];
    const hvutOffset = expiryPattern[(i + 5) % expiryPattern.length];

    const perTruckDocs = [
      { slug: 'irp-cab-card', title: `IRP Cab Card — Unit ${truck.unit_number}`, offset: irpOffset },
      { slug: 'dot-annual-inspection', title: `DOT Annual Inspection — Unit ${truck.unit_number}`, offset: dotOffset },
      { slug: 'hvut-2290', title: `IRS 2290 Schedule 1 — Unit ${truck.unit_number}`, offset: hvutOffset },
    ];

    for (const d of perTruckDocs) {
      const modId = moduleIds.get(d.slug)!;
      const exp = addDaysISO(d.offset);
      const pdf = makeSamplePdf(d.title, truck.unit_number, exp);
      const checksum = crypto.createHash('sha256').update(pdf).digest('hex');
      const s3Key = `${orgId}/vehicles/${truck.unit_number}/${d.slug}-v1.pdf`;
      if (i < 5) {
        try {
          await uploadBufferToS3(DOCUMENTS_BUCKET, s3Key, pdf, 'application/pdf');
        } catch {
          // ignore if MinIO not running
        }
      }
      await query(
        `INSERT INTO documents (
           org_id, vehicle_id, service_module_id, title, document_number, issuing_authority,
           issued_date, expiration_date, s3_bucket, s3_key, original_filename, mime_type,
           file_size_bytes, sha256_checksum
         ) VALUES ($1,$2,$3,$4,$5,'State DOT / IRS',$6,$7,$8,$9,$10,'application/pdf',$11,$12)`,
        [
          orgId,
          truck.id,
          modId,
          d.title,
          `${d.slug.slice(0, 3).toUpperCase()}-${truck.unit_number}`,
          addDaysISO(-300),
          exp,
          DOCUMENTS_BUCKET,
          s3Key,
          `${d.slug}-${truck.unit_number}.pdf`,
          pdf.byteLength,
          checksum,
        ],
      );
    }
  }

  console.log('Seed complete! 1,000 trucks, 9 dynamic service modules, and sample expiring permits created.');
  await closeDb();
}

seed().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
