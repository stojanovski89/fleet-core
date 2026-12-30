import crypto from 'node:crypto';
import express from 'express';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';
import { withPlatformTx } from '@fleet-core/db';
import {
  extractBearerToken,
  parseCookies,
  verifyAccessTokenAsync,
  verifyPlatformTokenAsync,
  signGatewayContext,
  GATEWAY_CONTEXT_HEADER,
  JENKINS_SIGNATURE_HEADER,
  JENKINS_TIMESTAMP_HEADER,
  TENANT_COOKIE_NAME,
  PLATFORM_COOKIE_NAME,
  type AppModuleKey,
} from '@fleet-core/shared';

const app = express();
const PORT = Number(process.env.GATEWAY_PORT || 8080);
const ALLOW_DEV_DOMAIN_HEADER = process.env.ALLOW_DEV_DOMAIN_HEADER === 'true' || process.env.NODE_ENV !== 'production';

const SERVICES = {
  auth: process.env.AUTH_SERVICE_URL || 'http://localhost:8081',
  fleet: process.env.FLEET_SERVICE_URL || 'http://localhost:8082',
  documents: process.env.DOCUMENT_SERVICE_URL || 'http://localhost:8083',
  config: process.env.CONFIG_SERVICE_URL || 'http://localhost:8084',
  reminders: process.env.REMINDER_SERVICE_URL || 'http://localhost:8085',
  trips: process.env.TRIPS_SERVICE_URL || 'http://localhost:8086',
  ops: process.env.OPS_SERVICE_URL || 'http://localhost:8087',
};

// ---------------------------------------------------------------------------
// 1. Security Headers (Helmet-equivalent zero-dependency hardening)
// ---------------------------------------------------------------------------
app.disable('x-powered-by');
app.use((req, res, next) => {
  const reqId = crypto.randomUUID();
  (req as any).requestId = reqId;
  res.setHeader('X-Request-Id', reqId);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(self), microphone=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'");
  if (process.env.NODE_ENV === 'production') {
    res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  }
  next();
});

// ---------------------------------------------------------------------------
// 2. Dynamic Strict CORS (Allows verified tenant domains + local dev portals)
// ---------------------------------------------------------------------------
interface ResolvedTenantRuntime {
  orgId: string;
  orgSlug: string;
  domain: string;
  entitlements: AppModuleKey[];
  entitlementVersion: number;
  endpoints: Record<string, string>;
  cachedAt: number;
}

const domainCache = new Map<string, ResolvedTenantRuntime>();
let allowedOriginsCache: { set: Set<string>; fetchedAt: number } = { set: new Set(), fetchedAt: 0 };

async function getAllowedOrigins(): Promise<Set<string>> {
  const now = Date.now();
  if (now - allowedOriginsCache.fetchedAt < 30_000 && allowedOriginsCache.set.size > 0) {
    return allowedOriginsCache.set;
  }
  const set = new Set<string>([
    'http://localhost:5173',
    'http://localhost:5174',
    'http://127.0.0.1:5173',
    'http://127.0.0.1:5174',
  ]);
  try {
    await withPlatformTx(async (client) => {
      const res = await client.query<{ domain: string }>(`SELECT domain FROM tenant_domains`);
      for (const row of res.rows) {
        set.add(`https://${row.domain}`);
        set.add(`http://${row.domain}`);
        set.add(`http://${row.domain}:5174`);
      }
    });
  } catch {
    // fallback to localhost defaults while DB starts up
  }
  allowedOriginsCache = { set, fetchedAt: now };
  return set;
}

app.use(
  cors({
    credentials: true,
    origin: async (origin, callback) => {
      if (!origin) return callback(null, true); // mobile apps / curl / server-to-server
      const allowed = await getAllowedOrigins();
      if (allowed.has(origin) || (ALLOW_DEV_DOMAIN_HEADER && /^https?:\/\/([a-z0-9-]+\.)?(localhost|stonebridgeone\.local|apexfreight\.local)(:\d+)?$/i.test(origin))) {
        return callback(null, true);
      }
      return callback(new Error(`Origin ${origin} not permitted by stoneBridgeOne CORS policy`));
    },
    allowedHeaders: [
      'Content-Type',
      'Authorization',
      'X-Tenant-Domain',
      'X-SB-Timestamp',
      'X-SB-Signature',
      'X-Request-Id',
    ],
  }),
);

// ---------------------------------------------------------------------------
// 3. Sliding-Window Rate Limiter (Strict on Auth & Public Verification)
// ---------------------------------------------------------------------------
const rateBuckets = new Map<string, { count: number; resetAt: number }>();

function rateLimit(maxRequests: number, windowMs: number, keyPrefix: string) {
  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const key = `${keyPrefix}:${ip}`;
    const now = Date.now();
    const bucket = rateBuckets.get(key);
    if (!bucket || now > bucket.resetAt) {
      rateBuckets.set(key, { count: 1, resetAt: now + windowMs });
      return next();
    }
    bucket.count += 1;
    if (bucket.count > maxRequests) {
      res.status(429).json({
        error: 'Too many requests. Please wait before retrying.',
        code: 'RATE_LIMITED',
      });
      return;
    }
    next();
  };
}

app.use('/api/auth/login', rateLimit(20, 60_000, 'auth-login'));
app.use('/api/auth/platform/login', rateLimit(10, 60_000, 'platform-login'));
app.use('/api/documents/verify-pass', rateLimit(30, 60_000, 'roadside-verify'));
app.use('/api', rateLimit(400, 60_000, 'api-general'));

// ---------------------------------------------------------------------------
// 4. Custom-Domain Host -> Tenant + Entitlements + Dedicated Container Resolver
// ---------------------------------------------------------------------------
function extractRequestedDomain(req: express.Request): string {
  if (ALLOW_DEV_DOMAIN_HEADER) {
    const devHeader = String(req.headers['x-tenant-domain'] || '').trim().toLowerCase();
    if (devHeader) return devHeader.split(':')[0];
  }
  const forwardedHost = String(req.headers['x-forwarded-host'] || '').split(',')[0].trim();
  const host = (forwardedHost || String(req.headers.host || '')).toLowerCase();
  return host.split(':')[0];
}

async function resolveTenantByDomain(domain: string): Promise<ResolvedTenantRuntime | null> {
  const key = domain.toLowerCase();
  const cached = domainCache.get(key);
  if (cached && Date.now() - cached.cachedAt < 10_000) {
    return cached;
  }

  const resolved = await withPlatformTx(async (client) => {
    // Match exact custom domain in tenant_domains OR fallback to slug.stonebridgeone.local
    const domRes = await client.query<{
      org_id: string;
      slug: string;
      domain: string;
      entitlement_version: number;
    }>(
      `SELECT o.id AS org_id, o.slug, td.domain, o.entitlement_version
       FROM tenant_domains td
       JOIN organizations o ON o.id = td.org_id
       WHERE LOWER(td.domain) = LOWER($1) AND o.status = 'active'
       LIMIT 1`,
      [key],
    );

    if (!domRes.rowCount) return null;
    const row = domRes.rows[0];

    const entRes = await client.query<{
      app_key: AppModuleKey;
      status: string;
      service_endpoints_json: Record<string, string>;
    }>(
      `SELECT app_key, status, service_endpoints_json
       FROM tenant_entitlements
       WHERE org_id = $1 AND status IN ('active', 'trial')`,
      [row.org_id],
    );

    const entitlements: AppModuleKey[] = [];
    const endpoints: Record<string, string> = {};
    for (const e of entRes.rows) {
      entitlements.push(e.app_key);
      if (e.service_endpoints_json && typeof e.service_endpoints_json === 'object') {
        Object.assign(endpoints, e.service_endpoints_json);
      }
    }

    return {
      orgId: row.org_id,
      orgSlug: row.slug,
      domain: row.domain,
      entitlements,
      entitlementVersion: row.entitlement_version,
      endpoints,
      cachedAt: Date.now(),
    };
  });

  if (resolved) domainCache.set(key, resolved);
  return resolved;
}

// ---------------------------------------------------------------------------
// 5. Health Check (Aggregated Core Microservices)
// ---------------------------------------------------------------------------
app.get('/health', async (_req, res) => {
  const checks = await Promise.all(
    Object.entries(SERVICES).map(async ([name, url]) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2000);
        const resp = await fetch(`${url}/health`, { signal: controller.signal });
        clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        return [name, { status: resp.ok ? 'up' : 'degraded', url, details: data }];
      } catch (err) {
        return [name, { status: 'down', url, error: err instanceof Error ? err.message : 'unreachable' }];
      }
    }),
  );

  const servicesStatus = Object.fromEntries(checks);
  const allUp = Object.values(servicesStatus).every((s: any) => s.status === 'up');
  res.status(allUp ? 200 : 207).json({
    service: 'stoneBridgeOne-gateway',
    status: allUp ? 'up' : 'degraded',
    timestamp: new Date().toISOString(),
    services: servicesStatus,
  });
});

// Internal cache flush endpoint (called after Jenkins/Control Plane updates entitlements)
app.post('/internal/cache-flush', (req, res) => {
  const hasJenkinsSig = Boolean(req.headers[JENKINS_SIGNATURE_HEADER] && req.headers[JENKINS_TIMESTAMP_HEADER]);
  if (!hasJenkinsSig && req.ip !== '127.0.0.1' && req.ip !== '::1' && !req.ip?.includes('172.')) {
    res.status(403).json({ error: 'Forbidden' });
    return;
  }
  domainCache.clear();
  allowedOriginsCache.fetchedAt = 0;
  res.json({ cleared: true });
});

// ---------------------------------------------------------------------------
// 6. Zero-Trust Tenant Auth, Domain Binding & Entitlement Gate Middleware
// ---------------------------------------------------------------------------
function requireClientAuthAndApp(requiredApp?: AppModuleKey) {
  return async (req: express.Request, res: express.Response, next: express.NextFunction) => {
    try {
      // NEVER trust raw client-supplied x-tenant-id or spoofed x-sb-context
      delete req.headers['x-tenant-id'];
      delete req.headers[GATEWAY_CONTEXT_HEADER];

      const cookies = parseCookies(req.headers.cookie);
      const token = extractBearerToken(req.headers.authorization) || cookies[TENANT_COOKIE_NAME];
      if (!token) {
        res.status(401).json({ error: 'Authentication required', code: 'UNAUTHENTICATED' });
        return;
      }

      const payload = await verifyAccessTokenAsync(token);
      const requestedDomain = extractRequestedDomain(req);

      // Look up live tenant & entitlements (always enforce live DB state, not stale token claims)
      const domainToCheck = requestedDomain && requestedDomain !== 'localhost' && requestedDomain !== '127.0.0.1'
        ? requestedDomain
        : payload.domain;

      const runtime = await resolveTenantByDomain(domainToCheck);
      if (!runtime) {
        res.status(403).json({ error: 'Unknown or inactive custom domain', code: 'UNKNOWN_DOMAIN' });
        return;
      }

      // CRITICAL SECURITY CHECK: Prevent cross-tenant token replay across domains
      if (runtime.orgId !== payload.orgId) {
        res.status(403).json({
          error: 'Cross-tenant domain mismatch rejected',
          code: 'TENANT_DOMAIN_MISMATCH',
        });
        return;
      }

      // CRITICAL ENTITLEMENT CHECK: Block access to unpurchased apps at the edge
      if (requiredApp && !runtime.entitlements.includes(requiredApp)) {
        res.status(403).json({
          error: `The "${requiredApp === 'permit_vault' ? 'Permit Vault' : 'Drop Bridge'}" application is not activated for ${runtime.domain}`,
          code: 'MODULE_NOT_LICENSED',
          requiredApp,
        });
        return;
      }

      // Inject cryptographically signed zero-trust context for downstream microservices
      const signedCtx = signGatewayContext({
        sub: payload.sub,
        orgId: runtime.orgId,
        orgSlug: runtime.orgSlug,
        domain: runtime.domain,
        email: payload.email,
        fullName: payload.fullName,
        role: payload.role,
        entitlements: runtime.entitlements,
        requestId: (req as any).requestId || crypto.randomUUID(),
      });
      req.headers[GATEWAY_CONTEXT_HEADER] = signedCtx;
      (req as any).tenantRuntime = runtime;
      next();
    } catch (err) {
      res.status(401).json({
        error: 'Invalid or expired stoneBridgeOne session',
        code: 'INVALID_SESSION',
      });
    }
  };
}

// Control Plane guard for /api/ops/* — rejects client tokens; allows Platform Admin JWT OR Jenkins HMAC
async function requireControlPlaneOrJenkins(
  req: express.Request,
  res: express.Response,
  next: express.NextFunction,
) {
  // Jenkins signed calls pass straight to ops-service where full raw-body HMAC verification runs
  if (req.headers[JENKINS_SIGNATURE_HEADER] && req.headers[JENKINS_TIMESTAMP_HEADER]) {
    return next();
  }

  const cookies = parseCookies(req.headers.cookie);
  const token = extractBearerToken(req.headers.authorization) || cookies[PLATFORM_COOKIE_NAME];
  if (!token) {
    res.status(401).json({ error: 'stoneBridgeOne Control authentication required', code: 'CONTROL_AUTH_REQUIRED' });
    return;
  }

  try {
    await verifyPlatformTokenAsync(token);
    next();
  } catch {
    res.status(403).json({ error: 'Client credentials cannot access stoneBridgeOne Control', code: 'CONTROL_FORBIDDEN' });
  }
}

// Dynamic router helper: if a client has dedicated per-client container endpoints, route straight to them!
function dynamicTarget(serviceKey: keyof typeof SERVICES) {
  return (req: any) => {
    const runtime = req.tenantRuntime as ResolvedTenantRuntime | undefined;
    const dedicated = runtime?.endpoints?.[serviceKey];
    return dedicated || SERVICES[serviceKey];
  };
}

// ---------------------------------------------------------------------------
// 7. Route Mapping with Hard App-Level Security Boundaries
// ---------------------------------------------------------------------------

// Public auth + JWKS endpoints (domain header forwarded safely; x-tenant-id stripped)
app.use('/.well-known', createProxyMiddleware({ pathFilter: '/.well-known', target: SERVICES.auth, changeOrigin: true }));
app.use('/api/auth', (req, _res, next) => {
  delete req.headers['x-tenant-id'];
  delete req.headers[GATEWAY_CONTEXT_HEADER];
  // Attach verified context only for authenticated tenant user-management subroutes
  next();
});
app.use('/api/auth/users', requireClientAuthAndApp());
app.use('/api/auth/devices', requireClientAuthAndApp());
app.use('/api/auth/mfa', requireClientAuthAndApp());
app.use(createProxyMiddleware({ pathFilter: '/api/auth', target: SERVICES.auth, changeOrigin: true }));

// Public Roadside Verification Pass endpoint (PIN-protected, rate-limited, read-only)
app.use(
  createProxyMiddleware({
    pathFilter: '/api/documents/verify-pass',
    target: SERVICES.documents,
    changeOrigin: true,
  }),
);

// APP 1: Permit Vault (requires `permit_vault` entitlement active!)
app.use('/api/vehicles', requireClientAuthAndApp('permit_vault'));
app.use('/api/fleet', requireClientAuthAndApp('permit_vault'));
app.use('/api/documents', requireClientAuthAndApp('permit_vault'));
app.use('/api/config', requireClientAuthAndApp('permit_vault'));
app.use('/api/modules', requireClientAuthAndApp('permit_vault'));
app.use('/api/reminders', requireClientAuthAndApp('permit_vault'));
// Mobile sync bundle works if client has EITHER Permit Vault OR Drop Bridge (returns only entitled data)
app.use('/api/sync', requireClientAuthAndApp());

// APP 2: Drop Bridge (requires `drop_bridge` entitlement active!)
app.use('/api/trips', requireClientAuthAndApp('drop_bridge'));

// SEPARATE CONTROL PLANE: stoneBridgeOne Control (Platform Admins + Jenkins HMAC only!)
app.use('/api/ops', requireControlPlaneOrJenkins);

// Proxies with per-client dedicated container routing support
app.use(createProxyMiddleware({ pathFilter: '/api/vehicles', target: SERVICES.fleet, router: dynamicTarget('fleet'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/fleet', target: SERVICES.fleet, router: dynamicTarget('fleet'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/documents', target: SERVICES.documents, router: dynamicTarget('documents'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/sync', target: SERVICES.documents, router: dynamicTarget('documents'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/config', target: SERVICES.config, router: dynamicTarget('config'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/modules', target: SERVICES.config, router: dynamicTarget('config'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/reminders', target: SERVICES.reminders, router: dynamicTarget('reminders'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/trips', target: SERVICES.trips, router: dynamicTarget('trips'), changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/ops', target: SERVICES.ops, changeOrigin: true }));

app.listen(PORT, () => {
  console.log(`[stoneBridgeOne-gateway] Zero-Trust API Gateway listening on :${PORT}`);
});
