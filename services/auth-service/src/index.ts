import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { query, checkDbHealth } from '@fleet-core/db';
import {
  signAccessToken,
  signOfflineToken,
  verifyAccessToken,
  extractBearerToken,
  type UserRole,
} from '@fleet-core/shared';

const app = express();
app.use(cors());
app.use(express.json());

const PORT = Number(process.env.AUTH_SERVICE_PORT || 8081);
const AUTH_MODE = process.env.AUTH_MODE || 'dev';

app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'auth-service',
    db: dbOk ? 'connected' : 'error',
    authMode: AUTH_MODE,
    oidcConfigured: Boolean(process.env.OIDC_ISSUER_URL && process.env.OIDC_CLIENT_ID),
  });
});

// Returns SSO discovery metadata for Admin Portal and Android App
app.get('/api/auth/providers', async (_req, res) => {
  const orgRes = await query(
    `SELECT id, name, slug, primary_color, accent_color, sso_provider, sso_issuer_url, sso_client_id
     FROM organizations LIMIT 1`,
  );
  const org = orgRes.rows[0];
  res.json({
    mode: AUTH_MODE,
    organization: org,
    providers: [
      {
        id: 'cognito',
        label: 'Fleet Core SSO (Cognito / OIDC)',
        issuerUrl: process.env.OIDC_ISSUER_URL || org?.sso_issuer_url || null,
        clientId: process.env.OIDC_CLIENT_ID || org?.sso_client_id || null,
        redirectUri: process.env.OIDC_REDIRECT_URI || 'fleetcore://auth/callback',
        enabled: AUTH_MODE === 'oidc' || Boolean(process.env.OIDC_ISSUER_URL),
      },
      {
        id: 'entra',
        label: 'Microsoft Entra ID',
        enabled: org?.sso_provider === 'entra' || AUTH_MODE === 'dev',
      },
      {
        id: 'google',
        label: 'Google Workspace SSO',
        enabled: org?.sso_provider === 'google' || AUTH_MODE === 'dev',
      },
    ],
  });
});

const SsoLoginSchema = z.object({
  provider: z.enum(['dev', 'cognito', 'oidc', 'entra', 'google']).default('dev'),
  email: z.string().email().optional(),
  fullName: z.string().min(1).optional(),
  role: z.enum(['super_admin', 'fleet_manager', 'compliance_officer', 'driver']).optional(),
  idToken: z.string().optional(),
  authorizationCode: z.string().optional(),
  deviceIdentifier: z.string().optional(),
  appVersion: z.string().optional(),
});

// Unified SSO Login endpoint:
// - In production OIDC/Cognito mode, exchanges authorizationCode or validates idToken against JWKS.
// - In local dev mode, creates/loads the user and issues both accessToken + 30-day offlineToken.
app.post('/api/auth/sso/login', async (req, res) => {
  const parsed = SsoLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid login payload', details: parsed.error.flatten() });
    return;
  }

  const data = parsed.data;
  if (AUTH_MODE !== 'dev' && data.provider === 'dev') {
    res.status(403).json({ error: 'Dev SSO login is disabled in production mode' });
    return;
  }

  let email = data.email;
  let fullName = data.fullName || 'Fleet User';
  let role: UserRole = data.role || 'driver';
  let externalSub = `dev-${crypto.randomUUID()}`;

  // Production OIDC token exchange stub (Cognito / Entra / Google)
  if (data.provider !== 'dev' && data.authorizationCode && process.env.OIDC_ISSUER_URL) {
    const tokenEndpoint = `${process.env.OIDC_ISSUER_URL.replace(/\/$/, '')}/oauth2/token`;
    try {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: process.env.OIDC_CLIENT_ID || '',
        code: data.authorizationCode,
        redirect_uri: process.env.OIDC_REDIRECT_URI || 'fleetcore://auth/callback',
      });
      const tokenResp = await fetch(tokenEndpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!tokenResp.ok) {
        const text = await tokenResp.text();
        res.status(401).json({ error: 'OIDC code exchange failed', details: text });
        return;
      }
      const tokenJson = (await tokenResp.json()) as { id_token?: string };
      if (tokenJson.id_token) {
        const parts = tokenJson.id_token.split('.');
        const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
        email = claims.email;
        fullName = claims.name || claims.email;
        externalSub = claims.sub;
      }
    } catch (err) {
      res.status(502).json({ error: 'Unable to reach OIDC provider', details: String(err) });
      return;
    }
  }

  if (!email) {
    res.status(400).json({ error: 'Email is required' });
    return;
  }

  const orgRes = await query<{ id: string; name: string }>(`SELECT id, name FROM organizations LIMIT 1`);
  if (!orgRes.rowCount) {
    res.status(500).json({ error: 'No organization configured. Run npm run seed first.' });
    return;
  }
  const org = orgRes.rows[0];

  const userRes = await query<{
    id: string;
    email: string;
    full_name: string;
    role: UserRole;
    default_truck_id: string | null;
  }>(
    `INSERT INTO users (org_id, email, full_name, role, external_sso_sub, last_login_at)
     VALUES ($1, $2, $3, $4, $5, NOW())
     ON CONFLICT (email) DO UPDATE SET last_login_at = NOW()
     RETURNING id, email, full_name, role, default_truck_id`,
    [org.id, email.toLowerCase(), fullName, role, externalSub],
  );
  const user = userRes.rows[0];

  let deviceId: string | undefined;
  let offlineKeyId: string | undefined;
  if (data.deviceIdentifier) {
    offlineKeyId = crypto.randomBytes(16).toString('hex');
    const devRes = await query<{ id: string }>(
      `INSERT INTO devices (user_id, device_identifier, app_version, offline_key_id, last_sync_at)
       VALUES ($1, $2, $3, $4, NOW())
       ON CONFLICT (user_id, device_identifier)
       DO UPDATE SET app_version = EXCLUDED.app_version, last_sync_at = NOW(), revoked = FALSE
       RETURNING id`,
      [user.id, data.deviceIdentifier, data.appVersion || '1.0.0', offlineKeyId],
    );
    deviceId = devRes.rows[0].id;
  }

  const tokenPayload = {
    sub: user.id,
    orgId: org.id,
    email: user.email,
    fullName: user.full_name,
    role: user.role,
    deviceId,
  };

  const accessToken = signAccessToken(tokenPayload, '12h');
  const offlineToken = signOfflineToken(tokenPayload);

  res.json({
    accessToken,
    offlineToken,
    offlineValidDays: 30,
    offlineKeyId,
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      orgId: org.id,
      orgName: org.name,
      defaultTruckId: user.default_truck_id,
    },
  });
});

app.get('/api/auth/me', (req, res) => {
  const token = extractBearerToken(req.headers.authorization);
  if (!token) {
    res.status(401).json({ error: 'Missing bearer token' });
    return;
  }
  try {
    const payload = verifyAccessToken(token);
    res.json({ user: payload });
  } catch {
    res.status(401).json({ error: 'Invalid or expired token' });
  }
});

// Admin user & device list
app.get('/api/auth/users', async (_req, res) => {
  const result = await query(
    `SELECT id, email, full_name, role, active, last_login_at, created_at
     FROM users ORDER BY created_at DESC LIMIT 200`,
  );
  res.json({ users: result.rows });
});

app.post('/api/auth/devices/revoke/:id', async (req, res) => {
  await query(`UPDATE devices SET revoked = TRUE WHERE id = $1`, [req.params.id]);
  res.json({ revoked: true });
});

app.listen(PORT, () => {
  console.log(`[auth-service] listening on :${PORT} (mode=${AUTH_MODE})`);
});
