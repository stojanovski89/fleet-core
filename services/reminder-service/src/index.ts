import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { checkDbHealth, withPlatformTx, withTenantTx } from '@fleet-core/db';
import {
  computeDaysUntilExpiry,
  requireTenantContext,
  type AlertSeverity,
  type TenantRequestContext,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json());

const PORT = Number(process.env.REMINDER_SERVICE_PORT || 8085);
const CRON_EXPR = process.env.REMINDER_CRON || '0 7 * * *';
const EMAIL_FROM = process.env.EMAIL_FROM || 'alerts@stonebridgeone.local';

const transporter = nodemailer.createTransport({
  host: process.env.SMTP_HOST || 'localhost',
  port: Number(process.env.SMTP_PORT || 1025),
  secure: false,
});

function pickMilestone(daysUntil: number, leadDays: number[]): number | null {
  const sorted = [...leadDays].sort((a, b) => a - b);
  for (const m of sorted) {
    if (daysUntil <= m) return m;
  }
  return null;
}

function severityForDays(daysUntil: number): AlertSeverity {
  if (daysUntil < 0) return 'expired';
  if (daysUntil <= 7) return 'critical';
  if (daysUntil <= 30) return 'warning';
  return 'info';
}

async function runExpirationScanForOrg(orgId: string, orgName: string): Promise<{ scanned: number; created: number; emailed: number }> {
  return withTenantTx(orgId, async (client) => {
    const rulesRes = await client.query<{ recipient_emails: string[]; channels: string[] }>(
      `SELECT recipient_emails, channels FROM reminder_rules WHERE org_id = $1 AND enabled = TRUE LIMIT 1`,
      [orgId],
    );
    const recipients = rulesRes.rows[0]?.recipient_emails || [];
    const channels = rulesRes.rows[0]?.channels || ['in_app', 'email'];

    const docsRes = await client.query(
      `SELECT
         d.id, d.org_id, d.vehicle_id, v.unit_number,
         d.service_module_id, m.name AS module_name,
         m.reminder_lead_days, d.title, d.expiration_date
       FROM documents d
       JOIN service_modules m ON m.id = d.service_module_id
       LEFT JOIN vehicles v ON v.id = d.vehicle_id
       WHERE d.org_id = $1 AND d.is_current = TRUE AND d.expiration_date IS NOT NULL`,
      [orgId],
    );

    let created = 0;
    let emailed = 0;

    for (const doc of docsRes.rows) {
      const expStr =
        typeof doc.expiration_date === 'string'
          ? doc.expiration_date.slice(0, 10)
          : doc.expiration_date.toISOString().slice(0, 10);
      const days = computeDaysUntilExpiry(expStr);
      if (days === null) continue;

      const leadDays: number[] =
        Array.isArray(doc.reminder_lead_days) && doc.reminder_lead_days.length > 0
          ? doc.reminder_lead_days
          : [60, 30, 14, 7, 1, 0, -7];

      const milestone = pickMilestone(days, leadDays);
      if (milestone === null) continue;

      const severity = severityForDays(days);
      const unitLabel = doc.unit_number ? `Unit ${doc.unit_number}` : 'Fleet-Wide';
      const title =
        days < 0
          ? `EXPIRED: ${doc.module_name} (${unitLabel})`
          : days === 0
            ? `EXPIRES TODAY: ${doc.module_name} (${unitLabel})`
            : `Expiring in ${days}d: ${doc.module_name} (${unitLabel})`;
      const message = `"${doc.title}" for ${unitLabel} expires on ${expStr} (${days < 0 ? `${Math.abs(days)} day(s) overdue` : `${days} day(s) remaining`}).`;

      for (const channel of channels) {
        const inserted = await client.query(
          `INSERT INTO reminder_alerts (
             org_id, document_id, vehicle_id, service_module_id,
             milestone_days, days_until_expiry, severity, title, message, channel, status
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sent')
           ON CONFLICT (document_id, milestone_days, channel) DO NOTHING
           RETURNING id`,
          [orgId, doc.id, doc.vehicle_id, doc.service_module_id, milestone, days, severity, title, message, channel],
        );

        if (inserted.rowCount && inserted.rowCount > 0) {
          created++;
          if (channel === 'email' && recipients.length > 0) {
            try {
              await transporter.sendMail({
                from: EMAIL_FROM,
                to: recipients.join(', '),
                subject: `[stoneBridgeOne Permit Vault — ${orgName}] ${title}`,
                text: `${message}\n\nOpen Permit Vault in your stoneBridgeOne portal to upload a renewed document.`,
              });
              emailed++;
            } catch {
              // Email server optional in local offline dev
            }
          }
        }
      }
    }

    return { scanned: docsRes.rowCount || 0, created, emailed };
  });
}

// Multi-tenant cron scan: iterates ONLY over active organizations with Permit Vault enabled!
async function runAllTenantsExpirationScan() {
  const activeOrgs = await withPlatformTx(async (client) => {
    const r = await client.query<{ id: string; name: string }>(
      `SELECT o.id, o.name
       FROM organizations o
       JOIN tenant_entitlements te ON te.org_id = o.id
       WHERE o.status = 'active' AND te.app_key = 'permit_vault' AND te.status IN ('active', 'trial')`,
    );
    return r.rows;
  });

  let scanned = 0;
  let created = 0;
  let emailed = 0;
  for (const org of activeOrgs) {
    const res = await runExpirationScanForOrg(org.id, org.name);
    scanned += res.scanned;
    created += res.created;
    emailed += res.emailed;
  }
  return { tenantsScanned: activeOrgs.length, scanned, created, emailed };
}

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'reminder-service',
    app: 'Permit Vault',
    db: dbOk ? 'connected' : 'error',
    cronSchedule: CRON_EXPR,
  });
});

const permitVaultGuard = requireTenantContext({ requiredApp: 'permit_vault' });
const permitVaultWriteGuard = requireTenantContext({
  requiredApp: 'permit_vault',
  allowedRoles: ['tenant_admin', 'fleet_manager', 'compliance_officer'],
});

app.get('/api/reminders/alerts', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const status = String(req.query.status || '').trim();
  const severity = String(req.query.severity || '').trim();
  const where: string[] = ['a.org_id = $1'];
  const params: unknown[] = [ctx.orgId];
  let idx = 2;
  if (status) {
    where.push(`a.status = $${idx++}`);
    params.push(status);
  }
  if (severity) {
    where.push(`a.severity = $${idx++}`);
    params.push(severity);
  }

  const items = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT
         a.id, a.document_id AS "documentId", a.vehicle_id AS "vehicleId",
         v.unit_number AS "unitNumber", m.name AS "serviceModuleName",
         a.milestone_days AS "milestoneDays", a.days_until_expiry AS "daysUntilExpiry",
         a.severity, a.title, a.message, a.channel, a.status,
         a.sent_at AS "sentAt", a.acknowledged_at AS "acknowledgedAt"
       FROM reminder_alerts a
       LEFT JOIN vehicles v ON v.id = a.vehicle_id
       LEFT JOIN service_modules m ON m.id = a.service_module_id
       WHERE ${where.join(' AND ')}
       ORDER BY a.days_until_expiry ASC, a.sent_at DESC
       LIMIT 200`,
      params,
    );
    return result.rows;
  });
  res.json({ items });
});

app.post('/api/reminders/alerts/:id/acknowledge', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  await withTenantTx(ctx.orgId, async (client) => {
    await client.query(
      `UPDATE reminder_alerts SET status = 'acknowledged', acknowledged_at = NOW(), acknowledged_by = $3
       WHERE id = $1 AND org_id = $2`,
      [req.params.id, ctx.orgId, ctx.sub],
    );
  });
  res.json({ acknowledged: true });
});

app.post('/api/reminders/run-scan', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const summary = await runExpirationScanForOrg(ctx.orgId, ctx.orgSlug);
  res.json({ ok: true, ...summary, scannedAt: new Date().toISOString() });
});

app.get('/api/reminders/rules', permitVaultGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const items = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `SELECT id, name, service_module_id AS "serviceModuleId",
              lead_days AS "leadDays", channels, recipient_emails AS "recipientEmails", enabled
       FROM reminder_rules WHERE org_id = $1 ORDER BY created_at DESC`,
      [ctx.orgId],
    );
    return result.rows;
  });
  res.json({ items });
});

app.post('/api/reminders/rules', permitVaultWriteGuard, async (req: any, res) => {
  const ctx: TenantRequestContext = req.tenantCtx;
  const Schema = z.object({
    name: z.string().min(2),
    leadDays: z.array(z.number().int()).default([30, 14, 7, 1, 0]),
    channels: z.array(z.enum(['in_app', 'email', 'sms', 'push'])).default(['in_app', 'email']),
    recipientEmails: z.array(z.string().email()).default([]),
    enabled: z.boolean().default(true),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid reminder rule' });
    return;
  }
  const d = parsed.data;
  const rule = await withTenantTx(ctx.orgId, async (client) => {
    const result = await client.query(
      `INSERT INTO reminder_rules (org_id, name, lead_days, channels, recipient_emails, enabled)
       VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name`,
      [ctx.orgId, d.name, d.leadDays, d.channels, d.recipientEmails, d.enabled],
    );
    return result.rows[0];
  });
  res.status(201).json({ rule });
});

if (cron.validate(CRON_EXPR)) {
  cron.schedule(CRON_EXPR, () => {
    runAllTenantsExpirationScan().catch((err) => console.error('[reminder-service] cron error:', err));
  });
}

app.listen(PORT, () => {
  console.log(`[reminder-service] Permit Vault Expiry Engine listening on :${PORT} (cron="${CRON_EXPR}")`);
});
