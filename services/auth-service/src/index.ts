import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { z } from 'zod';
import { checkDbHealth, withPlatformTx, withTenantTx } from '@fleet-core/db';
import {
  getPublicJwks,
  signAccessToken,
  signOfflineToken,
  signPlatformToken,
  signMfaChallengeToken,
  verifyMfaChallengeToken,
  verifyAccessTokenAsync,
  verifyPlatformTokenAsync,
  extractBearerToken,
  parseCookies,
  serializeCookie,
  hashPassword,
  verifyPassword,
  generateTotpSecret,
  buildOtpAuthUri,
  verifyTotpCode,
  requireTenantContext,
  TENANT_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
  PLATFORM_COOKIE_NAME,
  type AppModuleKey,
  type UserRole,
  type PlatformAdminRole,
} from '@fleet-core/shared';

const app = express();
app.disable('x-powered-by');
app.use(cors({ origin: true, credentials: true }));
app.use(express.json({ limit: '1mb' }));

const PORT = Number(process.env.AUTH_SERVICE_PORT || 8081);
const AUTH_MODE = process.env.AUTH_MODE || 'dev';
const ALLOW_DEV_DOMAIN_HEADER = process.env.ALLOW_DEV_DOMAIN_HEADER === 'true' || process.env.NODE_ENV !== 'production';

// ---------------------------------------------------------------------------
// Helpers: Resolve tenant from Host / custom domain (NEVER LIMIT 1!)
// ---------------------------------------------------------------------------
function resolveDomainHeader(req: express.Request): string {
  if (ALLOW_DEV_DOMAIN_HEADER) {
    const devDomain = String(req.headers['x-tenant-domain'] || req.query.domain || '').trim().toLowerCase();
    if (devDomain) return devDomain.split(':')[0];
  }
  const forwarded = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = (forwarded || String(req.headers.host || '')).toLowerCase();
  return host.split(':')[0];
}

async function loadTenantByDomain(domain: string) {
  return withPlatformTx(async (client) => {
    const res = await client.query<{
      id: string;
      name: string;
      slug: string;
      portal_domain: string | null;
      primary_color: string;
      accent_color: string;
      logo_url: string | null;
      sso_provider: string;
      sso_issuer_url: string | null;
      sso_client_id: string | null;
      entitlement_version: number;
      domain: string;
      sso_enforced: boolean;
    }>(
      `SELECT o.id, o.name, o.slug, o.portal_domain, o.primary_color, o.accent_color, o.logo_url,
              o.sso_provider, o.sso_issuer_url, o.sso_client_id, o.entitlement_version,
              td.domain, td.sso_enforced
       FROM tenant_domains td
       JOIN organizations o ON o.id = td.org_id
       WHERE LOWER(td.domain) = LOWER($1) AND o.status = 'active'
       LIMIT 1`,
      [domain],
    );
    if (!res.rowCount) return null;
    const org = res.rows[0];
    const entRes = await client.query<{ app_key: AppModuleKey }>(
      `SELECT app_key FROM tenant_entitlements WHERE org_id = $1 AND status IN ('active', 'trial')`,
      [org.id],
    );
    return {
      ...org,
      entitlements: entRes.rows.map((r) => r.app_key),
    };
  });
}

async function issueTenantSession(
  res: express.Response,
  user: { id: string; email: string; full_name: string; role: UserRole; default_truck_id: string | null; totp_enabled: boolean },
  org: { id: string; name: string; slug: string; domain: string; entitlement_version: number; entitlements: AppModuleKey[] },
  opts: { mfaVerified: boolean; deviceId?: string; offlineKeyId?: string },
) {
  const tokenPayload = {
    sub: user.id,
    orgId: org.id,
    orgSlug: org.slug,
    domain: org.domain,
    email: user.email,
    fullName: user.full_name,
    role: user.role,
    entitlements: org.entitlements,
    entitlementVersion: org.entitlement_version,
    mfaVerified: opts.mfaVerified,
    deviceId: opts.deviceId,
  };

  const accessToken = signAccessToken(tokenPayload, '15m');
  const offlineToken = signOfflineToken(tokenPayload);
  const rawRefresh = crypto.randomBytes(32).toString('base64url');
  const refreshHash = crypto.createHash('sha256').update(rawRefresh).digest('hex');
  const familyId = crypto.randomUUID();

  await withPlatformTx(async (client) => {
    await client.query(
      `INSERT INTO refresh_tokens (org_id, user_id, token_type, token_hash, family_id, expires_at)
       VALUES ($1, $2, 'tenant', $3, $4, NOW() + INTERVAL '30 days')`,
      [org.id, user.id, refreshHash, familyId],
    );
  });

  res.setHeader('Set-Cookie', [
    serializeCookie(TENANT_COOKIE_NAME, accessToken, { maxAgeSeconds: 900 }),
    serializeCookie(REFRESH_COOKIE_NAME, rawRefresh, { maxAgeSeconds: 30 * 24 * 3600, path: '/api/auth' }),
  ]);

  return {
    accessToken,
    offlineToken,
    refreshToken: rawRefresh,
    offlineValidDays: 30,
    offlineKeyId: opts.offlineKeyId,
    organization: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      domain: org.domain,
      entitlements: org.entitlements,
    },
    user: {
      id: user.id,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      orgId: org.id,
      orgSlug: org.slug,
      orgName: org.name,
      domain: org.domain,
      mfaEnabled: user.totp_enabled,
      entitlements: org.entitlements,
      defaultTruckId: user.default_truck_id,
    },
  };
}

// ---------------------------------------------------------------------------
// 1. Health & Public JWKS (RS256 Verification Key)
// ---------------------------------------------------------------------------
app.get('/health', async (_req, res) => {
  const dbOk = await checkDbHealth();
  res.status(dbOk ? 200 : 503).json({
    service: 'auth-service',
    platform: 'stoneBridgeOne',
    db: dbOk ? 'connected' : 'error',
    authMode: AUTH_MODE,
    jwtAlg: 'RS256',
    mfaSupported: 'TOTP-RFC6238',
  });
});

app.get('/.well-known/jwks.json', (_req, res) => {
  res.setHeader('Cache-Control', 'public, max-age=300');
  res.json(getPublicJwks());
});

// ---------------------------------------------------------------------------
// 2. Custom-Domain Tenant Branding & Discovery (Public, Safe Metadata Only)
// ---------------------------------------------------------------------------
app.get('/api/auth/tenant-context', async (req, res) => {
  const domain = resolveDomainHeader(req);
  const org = await loadTenantByDomain(domain);
  if (!org) {
    // In local dev, also return available demo domains so the portal selector works seamlessly
    const devDomains = ALLOW_DEV_DOMAIN_HEADER
      ? await withPlatformTx(async (client) => {
          const r = await client.query(
            `SELECT td.domain, o.name, o.slug, o.accent_color AS "accentColor"
             FROM tenant_domains td JOIN organizations o ON o.id = td.org_id
             WHERE o.status = 'active' ORDER BY o.created_at ASC`,
          );
          return r.rows;
        })
      : [];
    res.status(404).json({
      error: `No stoneBridgeOne workspace configured for domain "${domain}"`,
      code: 'UNKNOWN_DOMAIN',
      devDomains,
    });
    return;
  }

  const devDomains = ALLOW_DEV_DOMAIN_HEADER
    ? await withPlatformTx(async (client) => {
        const r = await client.query(
          `SELECT td.domain, o.name, o.slug, o.accent_color AS "accentColor"
           FROM tenant_domains td JOIN organizations o ON o.id = td.org_id
           WHERE o.status = 'active' ORDER BY o.created_at ASC`,
        );
        return r.rows;
      })
    : undefined;

  res.json({
    platform: 'stoneBridgeOne',
    mode: AUTH_MODE,
    tenant: {
      id: org.id,
      name: org.name,
      slug: org.slug,
      domain: org.domain,
      primaryColor: org.primary_color,
      accentColor: org.accent_color,
      logoUrl: org.logo_url,
      ssoProvider: org.sso_provider,
      ssoEnforced: org.sso_enforced,
      entitlements: org.entitlements,
    },
    ...(devDomains ? { devDomains } : {}),
  });
});

app.get('/api/auth/providers', async (req, res) => {
  const domain = resolveDomainHeader(req);
  const org = await loadTenantByDomain(domain);
  res.json({
    mode: AUTH_MODE,
    organization: org
      ? {
          id: org.id,
          name: org.name,
          slug: org.slug,
          domain: org.domain,
          primaryColor: org.primary_color,
          accentColor: org.accent_color,
          entitlements: org.entitlements,
        }
      : null,
    providers: [
      {
        id: 'password_totp',
        label: 'stoneBridgeOne Email + TOTP MFA',
        enabled: true,
      },
      {
        id: 'cognito',
        label: 'Enterprise SSO (Cognito / OIDC)',
        issuerUrl: process.env.OIDC_ISSUER_URL || org?.sso_issuer_url || null,
        clientId: process.env.OIDC_CLIENT_ID || org?.sso_client_id || null,
        redirectUri: process.env.OIDC_REDIRECT_URI || 'stonebridgeone://auth/callback',
        enabled: AUTH_MODE === 'oidc' || Boolean(process.env.OIDC_ISSUER_URL || org?.sso_issuer_url),
      },
      {
        id: 'entra',
        label: 'Microsoft Entra ID',
        enabled: org?.sso_provider === 'entra',
      },
      {
        id: 'google',
        label: 'Google Workspace SSO',
        enabled: org?.sso_provider === 'google',
      },
    ],
  });
});

// ---------------------------------------------------------------------------
// 3. Domain-Bound Client Login (Email + Password + TOTP MFA + Brute-Force Lockout)
// ---------------------------------------------------------------------------
const LoginSchema = z.object({
  email: z.string().email(),
  password: z.string().min(6),
  totpCode: z.string().optional(),
  mfaChallengeToken: z.string().optional(),
  deviceIdentifier: z.string().optional(),
  appVersion: z.string().optional(),
});

app.post('/api/auth/login', async (req, res) => {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid email and password are required' });
    return;
  }

  const domain = resolveDomainHeader(req);
  const org = await loadTenantByDomain(domain);
  if (!org) {
    res.status(404).json({ error: `Workspace not found for domain "${domain}"`, code: 'UNKNOWN_DOMAIN' });
    return;
  }

  const { email, password, totpCode, deviceIdentifier, appVersion } = parsed.data;

  const user = await withTenantTx(org.id, async (client) => {
    const r = await client.query<{
      id: string;
      org_id: string;
      email: string;
      full_name: string;
      role: UserRole;
      password_hash: string | null;
      totp_secret: string | null;
      totp_enabled: boolean;
      default_truck_id: string | null;
      active: boolean;
      failed_login_attempts: number;
      locked_until: Date | null;
    }>(
      `SELECT id, org_id, email, full_name, role, password_hash, totp_secret, totp_enabled,
              default_truck_id, active, failed_login_attempts, locked_until
       FROM users WHERE org_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
      [org.id, email],
    );
    return r.rows[0] || null;
  });

  if (!user || !user.active) {
    res.status(401).json({ error: 'Invalid credentials for this workspace' });
    return;
  }

  if (user.locked_until && new Date(user.locked_until).getTime() > Date.now()) {
    res.status(423).json({
      error: 'Account temporarily locked after too many failed attempts. Try again in 15 minutes.',
      code: 'ACCOUNT_LOCKED',
    });
    return;
  }

  if (!verifyPassword(password, user.password_hash)) {
    await withTenantTx(org.id, async (client) => {
      const nextAttempts = (user.failed_login_attempts || 0) + 1;
      await client.query(
        `UPDATE users
         SET failed_login_attempts = $2,
             locked_until = CASE WHEN $2 >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
         WHERE id = $1`,
        [user.id, nextAttempts],
      );
    });
    res.status(401).json({ error: 'Invalid credentials for this workspace' });
    return;
  }

  // Enforce TOTP MFA if enabled on account
  let mfaVerified = false;
  if (user.totp_enabled && user.totp_secret) {
    if (!totpCode) {
      const mfaChallengeToken = signMfaChallengeToken({
        sub: user.id,
        orgId: org.id,
        tokenType: 'tenant',
      });
      res.status(200).json({
        mfaRequired: true,
        mfaChallengeToken,
        message: 'Enter the 6-digit code from your authenticator app.',
      });
      return;
    }
    if (!verifyTotpCode(user.totp_secret, totpCode)) {
      res.status(401).json({ error: 'Invalid 6-digit authenticator code', code: 'INVALID_TOTP' });
      return;
    }
    mfaVerified = true;
  }

  // Reset lockout & register mobile device if provided
  let deviceId: string | undefined;
  let offlineKeyId: string | undefined;
  await withTenantTx(org.id, async (client) => {
    await client.query(
      `UPDATE users SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1`,
      [user.id],
    );
    if (deviceIdentifier) {
      offlineKeyId = crypto.randomBytes(16).toString('hex');
      const devRes = await client.query<{ id: string }>(
        `INSERT INTO devices (user_id, device_identifier, app_version, offline_key_id, last_sync_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (user_id, device_identifier)
         DO UPDATE SET app_version = EXCLUDED.app_version, last_sync_at = NOW(), revoked = FALSE
         RETURNING id`,
        [user.id, deviceIdentifier, appVersion || '3.0.0', offlineKeyId],
      );
      deviceId = devRes.rows[0].id;
    }
    await client.query(
      `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'user_login', 'user', $3, $4::jsonb)`,
      [org.id, user.email, user.id, JSON.stringify({ domain: org.domain, mfaVerified })],
    );
  });

  const session = await issueTenantSession(res, user, org, { mfaVerified, deviceId, offlineKeyId });
  res.json(session);
});

// Verify TOTP step using MFA challenge token
app.post('/api/auth/login/mfa', async (req, res) => {
  const Schema = z.object({
    mfaChallengeToken: z.string().min(10),
    totpCode: z.string().regex(/^\d{6}$/),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid challenge token and 6-digit code are required' });
    return;
  }
  try {
    const challenge = verifyMfaChallengeToken(parsed.data.mfaChallengeToken);
    if (challenge.tokenType !== 'tenant' || !challenge.orgId) {
      res.status(401).json({ error: 'Invalid tenant MFA challenge' });
      return;
    }
    const domain = resolveDomainHeader(req);
    const org = await loadTenantByDomain(domain);
    if (!org || org.id !== challenge.orgId) {
      res.status(403).json({ error: 'Tenant domain mismatch' });
      return;
    }
    const user = await withTenantTx(org.id, async (client) => {
      const r = await client.query<any>(
        `SELECT id, email, full_name, role, totp_secret, totp_enabled, default_truck_id, active
         FROM users WHERE id = $1 AND org_id = $2 LIMIT 1`,
        [challenge.sub, org.id],
      );
      return r.rows[0] || null;
    });
    if (!user || !user.active || !user.totp_secret || !verifyTotpCode(user.totp_secret, parsed.data.totpCode)) {
      res.status(401).json({ error: 'Invalid 6-digit authenticator code' });
      return;
    }
    const session = await issueTenantSession(res, user, org, { mfaVerified: true });
    res.json(session);
  } catch {
    res.status(401).json({ error: 'Expired or invalid MFA challenge token' });
  }
});

// ---------------------------------------------------------------------------
// 4. Hardened OIDC / SSO Login (Domain-Bound, Never Allows Self-Role Elevation)
// ---------------------------------------------------------------------------
const SsoLoginSchema = z.object({
  provider: z.enum(['dev', 'cognito', 'oidc', 'entra', 'google']).default('dev'),
  email: z.string().email().optional(),
  authorizationCode: z.string().optional(),
  deviceIdentifier: z.string().optional(),
  appVersion: z.string().optional(),
});

app.post('/api/auth/sso/login', async (req, res) => {
  const parsed = SsoLoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid SSO login payload' });
    return;
  }
  const data = parsed.data;
  if (AUTH_MODE !== 'dev' && data.provider === 'dev') {
    res.status(403).json({ error: 'Dev SSO login is disabled in production mode' });
    return;
  }

  const domain = resolveDomainHeader(req);
  const org = await loadTenantByDomain(domain);
  if (!org) {
    res.status(404).json({ error: `Workspace not found for domain "${domain}"` });
    return;
  }

  let email = data.email;

  // In production OIDC mode, exchange code AND verify id_token signature via IdP JWKS
  if (data.provider !== 'dev' && data.authorizationCode) {
    const issuerUrl = (org.sso_issuer_url || process.env.OIDC_ISSUER_URL || '').replace(/\/$/, '');
    const clientId = org.sso_client_id || process.env.OIDC_CLIENT_ID || '';
    if (!issuerUrl || !clientId) {
      res.status(400).json({ error: 'OIDC issuer/clientId not configured for this workspace' });
      return;
    }
    try {
      const discovery = (await (await fetch(`${issuerUrl}/.well-known/openid-configuration`)).json()) as {
        token_endpoint: string;
        userinfo_endpoint?: string;
      };
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        client_id: clientId,
        code: data.authorizationCode,
        redirect_uri: process.env.OIDC_REDIRECT_URI || 'stonebridgeone://auth/callback',
      });
      if (process.env.OIDC_CLIENT_SECRET) body.set('client_secret', process.env.OIDC_CLIENT_SECRET);

      const tokenResp = await fetch(discovery.token_endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      });
      if (!tokenResp.ok) {
        res.status(401).json({ error: 'OIDC authorization code exchange failed' });
        return;
      }
      const tokenJson = (await tokenResp.json()) as { access_token?: string };
      if (!tokenJson.access_token || !discovery.userinfo_endpoint) {
        res.status(401).json({ error: 'OIDC provider did not return verifiable userinfo' });
        return;
      }
      // Verify identity server-to-server against IdP's TLS userinfo endpoint (never trust unverified base64 JWT!)
      const userInfoResp = await fetch(discovery.userinfo_endpoint, {
        headers: { Authorization: `Bearer ${tokenJson.access_token}` },
      });
      if (!userInfoResp.ok) {
        res.status(401).json({ error: 'OIDC userinfo verification failed' });
        return;
      }
      const userInfo = (await userInfoResp.json()) as { email?: string; email_verified?: boolean };
      if (!userInfo.email || userInfo.email_verified === false) {
        res.status(401).json({ error: 'OIDC account email is missing or unverified' });
        return;
      }
      email = userInfo.email;
    } catch {
      res.status(502).json({ error: 'Unable to verify identity with OIDC provider' });
      return;
    }
  }

  if (!email) {
    res.status(400).json({ error: 'Email is required' });
    return;
  }

  // Only allow pre-provisioned active users belonging strictly to this org (no self-assigned super_admin!)
  const user = await withTenantTx(org.id, async (client) => {
    const r = await client.query<any>(
      `SELECT id, email, full_name, role, totp_enabled, default_truck_id, active
       FROM users WHERE org_id = $1 AND LOWER(email) = LOWER($2) LIMIT 1`,
      [org.id, email],
    );
    return r.rows[0] || null;
  });

  if (!user || !user.active) {
    res.status(403).json({
      error: 'User is not provisioned in this stoneBridgeOne workspace. Contact your organization admin.',
    });
    return;
  }

  let deviceId: string | undefined;
  let offlineKeyId: string | undefined;
  if (data.deviceIdentifier) {
    offlineKeyId = crypto.randomBytes(16).toString('hex');
    await withTenantTx(org.id, async (client) => {
      const devRes = await client.query<{ id: string }>(
        `INSERT INTO devices (user_id, device_identifier, app_version, offline_key_id, last_sync_at)
         VALUES ($1, $2, $3, $4, NOW())
         ON CONFLICT (user_id, device_identifier)
         DO UPDATE SET app_version = EXCLUDED.app_version, last_sync_at = NOW(), revoked = FALSE
         RETURNING id`,
        [user.id, data.deviceIdentifier, data.appVersion || '3.0.0', offlineKeyId],
      );
      deviceId = devRes.rows[0].id;
    });
  }

  const session = await issueTenantSession(res, user, org, { mfaVerified: true, deviceId, offlineKeyId });
  res.json(session);
});

// ---------------------------------------------------------------------------
// 5. Rotating Refresh Token (with Family Reuse Detection) & Logout & Me
// ---------------------------------------------------------------------------
app.post('/api/auth/refresh', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefresh = req.body?.refreshToken || cookies[REFRESH_COOKIE_NAME];
  if (!rawRefresh) {
    res.status(401).json({ error: 'Missing refresh token' });
    return;
  }
  const hash = crypto.createHash('sha256').update(rawRefresh).digest('hex');

  const record = await withPlatformTx(async (client) => {
    const r = await client.query<any>(
      `SELECT id, org_id, user_id, token_type, family_id, revoked, expires_at
       FROM refresh_tokens WHERE token_hash = $1 LIMIT 1`,
      [hash],
    );
    return r.rows[0] || null;
  });

  if (!record || new Date(record.expires_at).getTime() < Date.now()) {
    res.status(401).json({ error: 'Invalid or expired refresh token' });
    return;
  }

  // Reuse detection: if an already-rotated token is presented, revoke the entire token family!
  if (record.revoked) {
    await withPlatformTx(async (client) => {
      await client.query(`UPDATE refresh_tokens SET revoked = TRUE WHERE family_id = $1`, [record.family_id]);
    });
    res.status(401).json({ error: 'Refresh token reuse detected. Session family revoked.', code: 'TOKEN_REUSE' });
    return;
  }

  const domain = resolveDomainHeader(req);
  const org = await loadTenantByDomain(domain);
  if (!org || org.id !== record.org_id) {
    res.status(403).json({ error: 'Tenant domain mismatch' });
    return;
  }

  const user = await withTenantTx(org.id, async (client) => {
    const r = await client.query<any>(
      `SELECT id, email, full_name, role, totp_enabled, default_truck_id, active
       FROM users WHERE id = $1 AND org_id = $2 LIMIT 1`,
      [record.user_id, org.id],
    );
    return r.rows[0] || null;
  });
  if (!user || !user.active) {
    res.status(401).json({ error: 'Account inactive' });
    return;
  }

  const nextRaw = crypto.randomBytes(32).toString('base64url');
  const nextHash = crypto.createHash('sha256').update(nextRaw).digest('hex');

  await withPlatformTx(async (client) => {
    await client.query(`UPDATE refresh_tokens SET revoked = TRUE, replaced_by_hash = $2 WHERE id = $1`, [
      record.id,
      nextHash,
    ]);
    await client.query(
      `INSERT INTO refresh_tokens (org_id, user_id, token_type, token_hash, family_id, expires_at)
       VALUES ($1, $2, 'tenant', $3, $4, NOW() + INTERVAL '30 days')`,
      [org.id, user.id, nextHash, record.family_id],
    );
  });

  const accessToken = signAccessToken(
    {
      sub: user.id,
      orgId: org.id,
      orgSlug: org.slug,
      domain: org.domain,
      email: user.email,
      fullName: user.full_name,
      role: user.role,
      entitlements: org.entitlements,
      entitlementVersion: org.entitlement_version,
      mfaVerified: user.totp_enabled,
    },
    '15m',
  );

  res.setHeader('Set-Cookie', [
    serializeCookie(TENANT_COOKIE_NAME, accessToken, { maxAgeSeconds: 900 }),
    serializeCookie(REFRESH_COOKIE_NAME, nextRaw, { maxAgeSeconds: 30 * 24 * 3600, path: '/api/auth' }),
  ]);

  res.json({ accessToken, refreshToken: nextRaw, entitlements: org.entitlements });
});

app.post('/api/auth/logout', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const rawRefresh = req.body?.refreshToken || cookies[REFRESH_COOKIE_NAME];
  if (rawRefresh) {
    const hash = crypto.createHash('sha256').update(rawRefresh).digest('hex');
    await withPlatformTx(async (client) => {
      await client.query(
        `UPDATE refresh_tokens SET revoked = TRUE WHERE family_id IN (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
        [hash],
      );
    });
  }
  res.setHeader('Set-Cookie', [
    serializeCookie(TENANT_COOKIE_NAME, '', { maxAgeSeconds: 0 }),
    serializeCookie(REFRESH_COOKIE_NAME, '', { maxAgeSeconds: 0, path: '/api/auth' }),
  ]);
  res.json({ loggedOut: true });
});

app.get('/api/auth/me', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const token = extractBearerToken(req.headers.authorization) || cookies[TENANT_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'Not authenticated' });
    return;
  }
  try {
    const payload = await verifyAccessTokenAsync(token);
    const org = await loadTenantByDomain(payload.domain);
    const userRow = org
      ? await withTenantTx(org.id, async (client) => {
          const r = await client.query<{ totp_enabled: boolean; default_truck_id: string | null }>(
            `SELECT totp_enabled, default_truck_id FROM users WHERE id = $1 LIMIT 1`,
            [payload.sub],
          );
          return r.rows[0] || null;
        })
      : null;

    res.json({
      user: {
        ...payload,
        orgName: org?.name,
        mfaEnabled: Boolean(userRow?.totp_enabled),
        defaultTruckId: userRow?.default_truck_id || null,
        entitlements: org?.entitlements || payload.entitlements,
      },
      organization: org
        ? {
            id: org.id,
            name: org.name,
            slug: org.slug,
            domain: org.domain,
            primaryColor: org.primary_color,
            accentColor: org.accent_color,
            entitlements: org.entitlements,
          }
        : null,
    });
  } catch {
    res.status(401).json({ error: 'Invalid or expired session' });
  }
});

// ---------------------------------------------------------------------------
// 6. TOTP MFA Enrollment & Verification (Google Authenticator / MS Authenticator)
// ---------------------------------------------------------------------------
app.post('/api/auth/mfa/setup', requireTenantContext(), async (req: any, res) => {
  const ctx = req.tenantCtx;
  const secret = generateTotpSecret();
  const otpauthUri = buildOtpAuthUri(ctx.email, secret, `stoneBridgeOne (${ctx.orgSlug})`);

  await withTenantTx(ctx.orgId, async (client) => {
    await client.query(`UPDATE users SET totp_secret = $2 WHERE id = $1 AND org_id = $3`, [
      ctx.sub,
      secret,
      ctx.orgId,
    ]);
  });

  res.json({
    secret,
    otpauthUri,
    instructions: 'Scan the QR/URI or enter the secret manually in Google Authenticator, Microsoft Authenticator, or Authy, then confirm with a 6-digit code.',
  });
});

app.post('/api/auth/mfa/verify', requireTenantContext(), async (req: any, res) => {
  const ctx = req.tenantCtx;
  const code = String(req.body?.code || '').trim();
  if (!/^\d{6}$/.test(code)) {
    res.status(400).json({ error: 'A valid 6-digit authenticator code is required' });
    return;
  }

  const ok = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query<{ totp_secret: string | null }>(
      `SELECT totp_secret FROM users WHERE id = $1 AND org_id = $2`,
      [ctx.sub, ctx.orgId],
    );
    const secret = r.rows[0]?.totp_secret;
    if (!secret || !verifyTotpCode(secret, code)) return false;

    await client.query(`UPDATE users SET totp_enabled = TRUE WHERE id = $1 AND org_id = $2`, [
      ctx.sub,
      ctx.orgId,
    ]);
    await client.query(
      `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'mfa_totp_enabled', 'user', $3, '{"method":"totp"}'::jsonb)`,
      [ctx.orgId, ctx.email, ctx.sub],
    );
    return true;
  });

  if (!ok) {
    res.status(400).json({ error: 'Invalid 6-digit code. Check your phone clock and try again.' });
    return;
  }
  res.json({ mfaEnabled: true });
});

// ---------------------------------------------------------------------------
// 7. Tenant-Scoped User & Device Management (Strictly Tenant Admins Only!)
// ---------------------------------------------------------------------------
app.get('/api/auth/users', requireTenantContext({ allowedRoles: ['tenant_admin', 'fleet_manager'] }), async (req: any, res) => {
  const ctx = req.tenantCtx;
  const rows = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query(
      `SELECT id, email, full_name AS "fullName", role, active, totp_enabled AS "mfaEnabled",
              last_login_at AS "lastLoginAt", created_at AS "createdAt"
       FROM users WHERE org_id = $1 ORDER BY created_at DESC LIMIT 200`,
      [ctx.orgId],
    );
    return r.rows;
  });
  res.json({ users: rows });
});

app.post('/api/auth/users', requireTenantContext({ allowedRoles: ['tenant_admin'] }), async (req: any, res) => {
  const ctx = req.tenantCtx;
  const Schema = z.object({
    email: z.string().email(),
    fullName: z.string().min(2),
    password: z.string().min(10),
    role: z.enum(['tenant_admin', 'fleet_manager', 'compliance_officer', 'dispatcher', 'accountant', 'driver']),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid user payload (password must be >= 10 chars)', details: parsed.error.flatten() });
    return;
  }
  const d = parsed.data;
  const pwHash = hashPassword(d.password);
  const created = await withTenantTx(ctx.orgId, async (client) => {
    const r = await client.query(
      `INSERT INTO users (org_id, email, full_name, role, password_hash, active)
       VALUES ($1, LOWER($2), $3, $4, $5, TRUE)
       RETURNING id, email, full_name AS "fullName", role, active`,
      [ctx.orgId, d.email, d.fullName, d.role, pwHash],
    );
    await client.query(
      `INSERT INTO audit_logs (org_id, actor_email, action, entity_type, entity_id, details)
       VALUES ($1, $2, 'user_created', 'user', $3, $4::jsonb)`,
      [ctx.orgId, ctx.email, r.rows[0].id, JSON.stringify({ email: d.email, role: d.role })],
    );
    return r.rows[0];
  });
  res.status(201).json({ user: created });
});

app.post('/api/auth/devices/revoke/:id', requireTenantContext({ allowedRoles: ['tenant_admin', 'fleet_manager'] }), async (req: any, res) => {
  const ctx = req.tenantCtx;
  await withTenantTx(ctx.orgId, async (client) => {
    await client.query(
      `UPDATE devices d SET revoked = TRUE
       FROM users u
       WHERE d.id = $1 AND d.user_id = u.id AND u.org_id = $2`,
      [req.params.id, ctx.orgId],
    );
  });
  res.json({ revoked: true });
});

// ---------------------------------------------------------------------------
// 8. SEPARATE PLATFORM ADMIN AUTH (stoneBridgeOne Control — Isolated Identity!)
// ---------------------------------------------------------------------------
app.post('/api/auth/platform/login', async (req, res) => {
  const Schema = z.object({
    email: z.string().email(),
    password: z.string().min(6),
    totpCode: z.string().optional(),
  });
  const parsed = Schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Valid platform admin email and password required' });
    return;
  }

  const admin = await withPlatformTx(async (client) => {
    const r = await client.query<{
      id: string;
      email: string;
      full_name: string;
      password_hash: string;
      totp_secret: string | null;
      totp_enabled: boolean;
      role: PlatformAdminRole;
      active: boolean;
      failed_login_attempts: number;
      locked_until: Date | null;
    }>(`SELECT * FROM platform_admins WHERE LOWER(email) = LOWER($1) LIMIT 1`, [parsed.data.email]);
    return r.rows[0] || null;
  });

  if (!admin || !admin.active) {
    res.status(401).json({ error: 'Invalid stoneBridgeOne Control credentials' });
    return;
  }
  if (admin.locked_until && new Date(admin.locked_until).getTime() > Date.now()) {
    res.status(423).json({ error: 'Platform admin account locked. Wait 15 minutes.' });
    return;
  }
  if (!verifyPassword(parsed.data.password, admin.password_hash)) {
    await withPlatformTx(async (client) => {
      const next = (admin.failed_login_attempts || 0) + 1;
      await client.query(
        `UPDATE platform_admins
         SET failed_login_attempts = $2,
             locked_until = CASE WHEN $2 >= 5 THEN NOW() + INTERVAL '15 minutes' ELSE NULL END
         WHERE id = $1`,
        [admin.id, next],
      );
    });
    res.status(401).json({ error: 'Invalid stoneBridgeOne Control credentials' });
    return;
  }

  let mfaVerified = false;
  if (admin.totp_enabled && admin.totp_secret) {
    if (!parsed.data.totpCode) {
      res.json({
        mfaRequired: true,
        message: 'Enter the 6-digit TOTP code from your authenticator app.',
      });
      return;
    }
    if (!verifyTotpCode(admin.totp_secret, parsed.data.totpCode)) {
      res.status(401).json({ error: 'Invalid 6-digit authenticator code' });
      return;
    }
    mfaVerified = true;
  }

  await withPlatformTx(async (client) => {
    await client.query(
      `UPDATE platform_admins SET failed_login_attempts = 0, locked_until = NULL, last_login_at = NOW() WHERE id = $1`,
      [admin.id],
    );
  });

  const token = signPlatformToken(
    {
      sub: admin.id,
      email: admin.email,
      fullName: admin.full_name,
      role: admin.role,
      mfaVerified,
    },
    '2h',
  );

  res.setHeader('Set-Cookie', serializeCookie(PLATFORM_COOKIE_NAME, token, { maxAgeSeconds: 7200 }));
  res.json({
    accessToken: token,
    admin: {
      id: admin.id,
      email: admin.email,
      fullName: admin.full_name,
      role: admin.role,
      mfaEnabled: admin.totp_enabled,
    },
  });
});

app.get('/api/auth/platform/me', async (req, res) => {
  const cookies = parseCookies(req.headers.cookie);
  const token = extractBearerToken(req.headers.authorization) || cookies[PLATFORM_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'Not authenticated to stoneBridgeOne Control' });
    return;
  }
  try {
    const payload = await verifyPlatformTokenAsync(token);
    res.json({ admin: payload });
  } catch {
    res.status(401).json({ error: 'Invalid or expired Control Plane session' });
  }
});

app.post('/api/auth/platform/logout', (_req, res) => {
  res.setHeader('Set-Cookie', serializeCookie(PLATFORM_COOKIE_NAME, '', { maxAgeSeconds: 0 }));
  res.json({ loggedOut: true });
});

app.listen(PORT, () => {
  console.log(`[auth-service] stoneBridgeOne RS256 + TOTP MFA listening on :${PORT} (mode=${AUTH_MODE})`);
});
