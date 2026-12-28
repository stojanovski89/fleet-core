import express from 'express';
import cors from 'cors';
import cron from 'node-cron';
import nodemailer from 'nodemailer';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';
import { computeDaysUntilExpiry, type AlertSeverity } from '@fleet-core/shared';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.REMINDER_SERVICE_PORT || 8085);
const CRON_EXPR = process.env.REMINDER_CRON || '0 7 * * *';
const EMAIL_FROM = process.env.EMAIL_FROM || 'alerts@fleetcore.local';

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

async function runExpirationScan(): Promise<{ scanned: number; created: number; emailed: number }> {
  const orgRes = await query<{ id: string }>(`SELECT id FROM organizations LIMIT 1`);
  if (!orgRes.rowCount) return { scanned: 0, created: 0, emailed: 0 };
  const orgId = orgRes.rows[0].id;

  const rulesRes = await query<{ recipient_emails: string[]; channels: string[] }>(
    `SELECT recipient_emails, channels FROM reminder_rules WHERE org_id = $1 AND enabled = TRUE LIMIT 1`,
    [orgId],
  );
  const recipients = rulesRes.rows[0]?.recipient_emails || ['compliance@fleetcore.local'];
  const channels = rulesRes.rows[0]?.channels || ['in_app', 'email'];

  const docsRes = await query(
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
      const inserted = await query(
        `INSERT INTO reminder_alerts (
           org_id, document_id, vehicle_id, service_module_id,
           milestone_days, days_until_expiry, severity, title, message, channel, status
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,'sent')
         ON CONFLICT (document_id, milestone_days, channel) DO NOTHING
         RETURNING id`,
        [
          orgId, doc.id, doc.vehicle_id, doc.service_module_id,
          milestone, days, severity, title, message, channel,
        ],
      );

      if (inserted.rowCount && inserted.rowCount > 0) {
        created++;
        if (channel === 'email' && recipients.length > 0) {
          try {
            await transporter.sendMail({
              from: EMAIL_FROM,
              to: recipients.join(', '),
              subject: `[Fleet Core] ${title}`,
              text: `${message}\n\nOpen Fleet Core Admin Portal to upload a renewed document.`,
            });
            emailed++;
          } catch {
            // Email server optional in offline dev; alert stays recorded in-app
          }
        }
      }
    }
  }

  return { scanned: docsRes.rowCount || 0, created, emailed };
}

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'reminder-service',
    db: dbOk ? 'connected' : 'error',
    cronSchedule: CRON_EXPR,
  });
});

app.get('/api/reminders/alerts', async (req, res) => {
  const status = String(req.query.status || '').trim();
  const severity = String(req.query.severity || '').trim();
  const where: string[] = ['1=1'];
  const params: unknown[] = [];
  let idx = 1;
  if (status) {
    where.push(`a.status = $${idx++}`);
    params.push(status);
  }
  if (severity) {
    where.push(`a.severity = $${idx++}`);
    params.push(severity);
  }

  const result = await query(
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
  res.json({ items: result.rows });
});

app.post('/api/reminders/alerts/:id/acknowledge', async (req, res) => {
  await query(
    `UPDATE reminder_alerts SET status = 'acknowledged', acknowledged_at = NOW() WHERE id = $1`,
    [req.params.id],
  );
  res.json({ acknowledged: true });
});

app.post('/api/reminders/run-scan', async (_req, res) => {
  const summary = await runExpirationScan();
  res.json({ ok: true, ...summary, scannedAt: new Date().toISOString() });
});

app.get('/api/reminders/rules', async (_req, res) => {
  const result = await query(
    `SELECT id, name, service_module_id AS "serviceModuleId",
            lead_days AS "leadDays", channels, recipient_emails AS "recipientEmails", enabled
     FROM reminder_rules ORDER BY created_at DESC`,
  );
  res.json({ items: result.rows });
});

app.post('/api/reminders/rules', async (req, res) => {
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
  const orgRes = await query<{ id: string }>(`SELECT id FROM organizations LIMIT 1`);
  const d = parsed.data;
  const result = await query(
    `INSERT INTO reminder_rules (org_id, name, lead_days, channels, recipient_emails, enabled)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING id, name`,
    [orgRes.rows[0].id, d.name, d.leadDays, d.channels, d.recipientEmails, d.enabled],
  );
  res.status(201).json({ rule: result.rows[0] });
});

// Automatic daily cron scan (in production AWS, EventBridge can also POST /api/reminders/run-scan)
if (cron.validate(CRON_EXPR)) {
  cron.schedule(CRON_EXPR, () => {
    runExpirationScan().catch((err) => console.error('[reminder-service] cron error:', err));
  });
}

app.listen(PORT, () => {
  console.log(`[reminder-service] listening on :${PORT} (cron="${CRON_EXPR}")`);
});
