import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';

const app = express();
app.use(cors());
app.use(express.json({ limit: '5mb' }));

const PORT = Number(process.env.FLEET_SERVICE_PORT || 8082);

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({ service: 'fleet-service', db: dbOk ? 'connected' : 'error' });
});

async function getDefaultOrgId(): Promise<string> {
  const res = await query<{ id: string }>(`SELECT id FROM organizations LIMIT 1`);
  if (!res.rowCount) throw new Error('Organization not seeded');
  return res.rows[0].id;
}

// Dashboard KPI summary across 1,000+ vehicles
app.get('/api/fleet/summary', async (_req, res) => {
  const orgId = await getDefaultOrgId();
  const [vehiclesRes, docsRes, modulesRes, alertsRes] = await Promise.all([
    query(
      `SELECT
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE status = 'active')::int AS active,
         COUNT(*) FILTER (WHERE status = 'maintenance')::int AS maintenance,
         COUNT(*) FILTER (WHERE status = 'inactive')::int AS inactive
       FROM vehicles WHERE org_id = $1`,
      [orgId],
    ),
    query(
      `SELECT
         COUNT(*)::int AS total_docs,
         COUNT(*) FILTER (WHERE expiration_date < CURRENT_DATE)::int AS expired,
         COUNT(*) FILTER (WHERE expiration_date >= CURRENT_DATE AND expiration_date <= CURRENT_DATE + 7)::int AS expiring_7d,
         COUNT(*) FILTER (WHERE expiration_date >= CURRENT_DATE AND expiration_date <= CURRENT_DATE + 30)::int AS expiring_30d,
         COUNT(*) FILTER (WHERE expiration_date > CURRENT_DATE + 30 OR expiration_date IS NULL)::int AS compliant
       FROM documents WHERE org_id = $1 AND is_current = TRUE`,
      [orgId],
    ),
    query(
      `SELECT COUNT(*)::int AS total_modules,
              COUNT(*) FILTER (WHERE enabled_in_mobile = TRUE)::int AS mobile_modules
       FROM service_modules WHERE org_id = $1`,
      [orgId],
    ),
    query(
      `SELECT COUNT(*)::int AS open_alerts
       FROM reminder_alerts WHERE org_id = $1 AND status = 'sent'`,
      [orgId],
    ),
  ]);

  const docStats = docsRes.rows[0];
  const complianceRate =
    docStats.total_docs > 0
      ? Math.round(((docStats.total_docs - docStats.expired) / docStats.total_docs) * 1000) / 10
      : 100;

  res.json({
    vehicles: vehiclesRes.rows[0],
    documents: docStats,
    modules: modulesRes.rows[0],
    alerts: alertsRes.rows[0],
    complianceRate,
  });
});

// Paginated, searchable truck list engineered for 1,000+ units
app.get('/api/vehicles', async (req, res) => {
  const orgId = await getDefaultOrgId();
  const search = String(req.query.search || '').trim();
  const status = String(req.query.status || '').trim();
  const terminal = String(req.query.terminal || '').trim();
  const page = Math.max(1, Number(req.query.page || 1));
  const pageSize = Math.min(200, Math.max(1, Number(req.query.pageSize || 50)));
  const offset = (page - 1) * pageSize;

  const where: string[] = ['v.org_id = $1'];
  const params: unknown[] = [orgId];
  let idx = 2;

  if (search) {
    where.push(`(v.unit_number ILIKE $${idx} OR COALESCE(v.vin,'') ILIKE $${idx} OR COALESCE(v.plate_number,'') ILIKE $${idx})`);
    params.push(`%${search}%`);
    idx++;
  }
  if (status) {
    where.push(`v.status = $${idx}`);
    params.push(status);
    idx++;
  }
  if (terminal) {
    where.push(`v.terminal = $${idx}`);
    params.push(terminal);
    idx++;
  }

  const whereSql = where.join(' AND ');
  const countRes = await query<{ total: number }>(
    `SELECT COUNT(*)::int AS total FROM vehicles v WHERE ${whereSql}`,
    params,
  );

  const listRes = await query(
    `SELECT
       v.id, v.org_id AS "orgId", v.unit_number AS "unitNumber",
       v.vin, v.plate_number AS "plateNumber", v.plate_state AS "plateState",
       v.vehicle_type AS "vehicleType", v.make, v.model, v.model_year AS "modelYear",
       v.terminal, v.status, v.assigned_driver_email AS "assignedDriverEmail",
       v.updated_at AS "updatedAt",
       COUNT(d.id)::int AS "documentCount",
       COUNT(d.id) FILTER (WHERE d.expiration_date >= CURRENT_DATE AND d.expiration_date <= CURRENT_DATE + 30)::int AS "expiringSoonCount",
       COUNT(d.id) FILTER (WHERE d.expiration_date < CURRENT_DATE)::int AS "expiredCount"
     FROM vehicles v
     LEFT JOIN documents d ON d.vehicle_id = v.id AND d.is_current = TRUE
     WHERE ${whereSql}
     GROUP BY v.id
     ORDER BY v.unit_number ASC
     LIMIT $${idx} OFFSET $${idx + 1}`,
    [...params, pageSize, offset],
  );

  res.json({
    items: listRes.rows,
    page,
    pageSize,
    total: countRes.rows[0].total,
    totalPages: Math.ceil(countRes.rows[0].total / pageSize),
  });
});

app.get('/api/vehicles/:id', async (req, res) => {
  const result = await query(
    `SELECT
       id, org_id AS "orgId", unit_number AS "unitNumber",
       vin, plate_number AS "plateNumber", plate_state AS "plateState",
       vehicle_type AS "vehicleType", make, model, model_year AS "modelYear",
       terminal, status, assigned_driver_email AS "assignedDriverEmail",
       updated_at AS "updatedAt"
     FROM vehicles WHERE id = $1`,
    [req.params.id],
  );
  if (!result.rowCount) {
    res.status(404).json({ error: 'Vehicle not found' });
    return;
  }
  res.json({ vehicle: result.rows[0] });
});

const VehicleCreateSchema = z.object({
  unitNumber: z.string().min(1),
  vin: z.string().optional().nullable(),
  plateNumber: z.string().optional().nullable(),
  plateState: z.string().optional().nullable(),
  vehicleType: z.enum(['tractor', 'trailer', 'straight_truck', 'van']).default('tractor'),
  make: z.string().optional().nullable(),
  model: z.string().optional().nullable(),
  modelYear: z.number().int().min(1980).max(2035).optional().nullable(),
  terminal: z.string().optional().nullable(),
  status: z.enum(['active', 'maintenance', 'inactive', 'decommissioned']).default('active'),
  assignedDriverEmail: z.string().email().optional().nullable(),
});

app.post('/api/vehicles', async (req, res) => {
  const parsed = VehicleCreateSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid vehicle', details: parsed.error.flatten() });
    return;
  }
  const orgId = await getDefaultOrgId();
  const v = parsed.data;
  const result = await query(
    `INSERT INTO vehicles (
       org_id, unit_number, vin, plate_number, plate_state,
       vehicle_type, make, model, model_year, terminal, status, assigned_driver_email
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
     ON CONFLICT (org_id, unit_number) DO UPDATE SET
       vin = EXCLUDED.vin, plate_number = EXCLUDED.plate_number,
       plate_state = EXCLUDED.plate_state, make = EXCLUDED.make,
       model = EXCLUDED.model, model_year = EXCLUDED.model_year,
       terminal = EXCLUDED.terminal, status = EXCLUDED.status, updated_at = NOW()
     RETURNING id, unit_number AS "unitNumber", status`,
    [
      orgId, v.unitNumber, v.vin ?? null, v.plateNumber ?? null, v.plateState ?? null,
      v.vehicleType, v.make ?? null, v.model ?? null, v.modelYear ?? null,
      v.terminal ?? null, v.status, v.assignedDriverEmail ?? null,
    ],
  );
  res.status(201).json({ vehicle: result.rows[0] });
});

// Bulk import for onboarding 1,000+ trucks from CSV/JSON
app.post('/api/vehicles/bulk-import', async (req, res) => {
  const BulkSchema = z.object({ vehicles: z.array(VehicleCreateSchema).min(1).max(5000) });
  const parsed = BulkSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid bulk payload', details: parsed.error.flatten() });
    return;
  }
  const orgId = await getDefaultOrgId();
  let imported = 0;
  for (const v of parsed.data.vehicles) {
    await query(
      `INSERT INTO vehicles (
         org_id, unit_number, vin, plate_number, plate_state,
         vehicle_type, make, model, model_year, terminal, status
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (org_id, unit_number) DO UPDATE SET
         vin = EXCLUDED.vin, plate_number = EXCLUDED.plate_number,
         status = EXCLUDED.status, updated_at = NOW()`,
      [
        orgId, v.unitNumber, v.vin ?? null, v.plateNumber ?? null, v.plateState ?? null,
        v.vehicleType, v.make ?? null, v.model ?? null, v.modelYear ?? null,
        v.terminal ?? null, v.status,
      ],
    );
    imported++;
  }
  res.json({ imported });
});

app.delete('/api/vehicles/:id', async (req, res) => {
  await query(`DELETE FROM vehicles WHERE id = $1`, [req.params.id]);
  res.json({ deleted: true });
});

app.listen(PORT, () => {
  console.log(`[fleet-service] listening on :${PORT}`);
});
