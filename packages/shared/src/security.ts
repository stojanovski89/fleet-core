import crypto from 'node:crypto';
import jwt from 'jsonwebtoken';
import type {
  AppModuleKey,
  AuthTokenPayload,
  GatewayContextPayload,
  PlatformAdminPayload,
  UserRole,
} from './types.js';

export const TENANT_COOKIE_NAME = 'sb1_session';
export const REFRESH_COOKIE_NAME = 'sb1_refresh';
export const PLATFORM_COOKIE_NAME = 'sb1_control_session';
export const GATEWAY_CONTEXT_HEADER = 'x-sb-context';
export const JENKINS_TIMESTAMP_HEADER = 'x-sb-timestamp';
export const JENKINS_SIGNATURE_HEADER = 'x-sb-signature';

const ISSUER = process.env.JWT_ISSUER || 'stoneBridgeOne';
const IS_PROD = process.env.NODE_ENV === 'production';

// ---------------------------------------------------------------------------
// 1. Asymmetric RS256 Key Management & JWKS
// ---------------------------------------------------------------------------
let cachedKeyPair: { privateKey: string; publicKey: string; kid: string } | null = null;
let remoteJwksCache: { keys: Map<string, crypto.KeyObject>; fetchedAt: number } | null = null;

function normalizePem(raw?: string): string | null {
  if (!raw || !raw.trim()) return null;
  return raw.replace(/\\n/g, '\n').trim();
}

export function getAsymmetricKeyPair(): { privateKey: string; publicKey: string; kid: string } {
  if (cachedKeyPair) return cachedKeyPair;

  const envPriv = normalizePem(process.env.JWT_PRIVATE_KEY);
  const envPub = normalizePem(process.env.JWT_PUBLIC_KEY);
  if (envPriv && envPub) {
    const kid = crypto.createHash('sha256').update(envPub).digest('hex').slice(0, 16);
    cachedKeyPair = { privateKey: envPriv, publicKey: envPub, kid };
    return cachedKeyPair;
  }

  if (IS_PROD) {
    throw new Error('CRITICAL SECURITY ERROR: JWT_PRIVATE_KEY and JWT_PUBLIC_KEY are required in production');
  }

  // In non-production dev environments, generate an in-memory RSA-2048 keypair.
  // Other services fetch the public key from auth-service /.well-known/jwks.json.
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const kid = crypto.createHash('sha256').update(publicKey).digest('hex').slice(0, 16);
  cachedKeyPair = { privateKey, publicKey, kid };
  return cachedKeyPair;
}

export function getPublicJwks(): { keys: Record<string, unknown>[] } {
  const { publicKey, kid } = getAsymmetricKeyPair();
  const keyObj = crypto.createPublicKey(publicKey);
  const jwk = keyObj.export({ format: 'jwk' }) as Record<string, unknown>;
  return {
    keys: [
      {
        ...jwk,
        kid,
        use: 'sig',
        alg: 'RS256',
      },
    ],
  };
}

export async function getVerificationKey(kid?: string): Promise<string | crypto.KeyObject> {
  const envPub = normalizePem(process.env.JWT_PUBLIC_KEY);
  if (envPub) return envPub;

  // If this service owns the private key (auth-service), verify locally
  if (cachedKeyPair && (!kid || cachedKeyPair.kid === kid)) {
    return cachedKeyPair.publicKey;
  }

  const authUrl = (process.env.AUTH_SERVICE_URL || 'http://auth-service:8081').replace(/\/$/, '');
  const now = Date.now();
  if (!remoteJwksCache || now - remoteJwksCache.fetchedAt > 60_000 || (kid && !remoteJwksCache.keys.has(kid))) {
    const resp = await fetch(`${authUrl}/.well-known/jwks.json`);
    if (!resp.ok) throw new Error(`Failed to fetch JWKS from ${authUrl}`);
    const body = (await resp.json()) as { keys?: Array<Record<string, unknown>> };
    const map = new Map<string, crypto.KeyObject>();
    for (const jwk of body.keys || []) {
      const k = crypto.createPublicKey({ key: jwk as unknown as crypto.JsonWebKey, format: 'jwk' });
      map.set(String(jwk.kid || 'default'), k);
    }
    remoteJwksCache = { keys: map, fetchedAt: now };
  }

  if (kid && remoteJwksCache.keys.has(kid)) {
    return remoteJwksCache.keys.get(kid)!;
  }
  const first = remoteJwksCache.keys.values().next().value;
  if (!first) throw new Error('No verification key available in JWKS');
  return first;
}

export function signAccessToken(payload: Omit<AuthTokenPayload, 'tokenType'>, expiresIn = '15m'): string {
  const { privateKey, kid } = getAsymmetricKeyPair();
  return jwt.sign({ ...payload, tokenType: 'tenant' }, privateKey, {
    algorithm: 'RS256',
    keyid: kid,
    issuer: ISSUER,
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signOfflineToken(payload: Omit<AuthTokenPayload, 'tokenType'>): string {
  const { privateKey, kid } = getAsymmetricKeyPair();
  return jwt.sign({ ...payload, tokenType: 'tenant', offlineAllowed: true }, privateKey, {
    algorithm: 'RS256',
    keyid: kid,
    issuer: ISSUER,
    expiresIn: '30d',
  });
}

export function signPlatformToken(payload: Omit<PlatformAdminPayload, 'tokenType'>, expiresIn = '15m'): string {
  const { privateKey, kid } = getAsymmetricKeyPair();
  return jwt.sign({ ...payload, tokenType: 'platform' }, privateKey, {
    algorithm: 'RS256',
    keyid: kid,
    issuer: `${ISSUER}:control`,
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signMfaChallengeToken(payload: { sub: string; orgId?: string; tokenType: 'tenant' | 'platform' }): string {
  const { privateKey, kid } = getAsymmetricKeyPair();
  return jwt.sign({ ...payload, purpose: 'mfa_challenge' }, privateKey, {
    algorithm: 'RS256',
    keyid: kid,
    issuer: ISSUER,
    expiresIn: '5m',
  });
}

export function verifyMfaChallengeToken(token: string): { sub: string; orgId?: string; tokenType: 'tenant' | 'platform' } {
  const { publicKey } = getAsymmetricKeyPair();
  const decoded = jwt.verify(token, publicKey, { algorithms: ['RS256'], issuer: ISSUER }) as any;
  if (decoded.purpose !== 'mfa_challenge') throw new Error('Invalid MFA challenge token');
  return decoded;
}

export async function verifyAccessTokenAsync(token: string): Promise<AuthTokenPayload> {
  const header = jwt.decode(token, { complete: true }) as { header?: { kid?: string } } | null;
  const key = await getVerificationKey(header?.header?.kid);
  const decoded = jwt.verify(token, key, { algorithms: ['RS256'], issuer: ISSUER }) as AuthTokenPayload;
  if (decoded.tokenType !== 'tenant') throw new Error('Token is not a tenant access token');
  return decoded;
}

export async function verifyPlatformTokenAsync(token: string): Promise<PlatformAdminPayload> {
  const header = jwt.decode(token, { complete: true }) as { header?: { kid?: string } } | null;
  const key = await getVerificationKey(header?.header?.kid);
  const decoded = jwt.verify(token, key, {
    algorithms: ['RS256'],
    issuer: `${ISSUER}:control`,
  }) as PlatformAdminPayload;
  if (decoded.tokenType !== 'platform') throw new Error('Token is not a platform control token');
  return decoded;
}

// ---------------------------------------------------------------------------
// 2. Zero-Trust Gateway <-> Microservice Signed Context Assertion
// ---------------------------------------------------------------------------
function getInternalSigningSecret(): string {
  const secret = process.env.INTERNAL_SIGNING_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (IS_PROD) throw new Error('INTERNAL_SIGNING_SECRET (>= 16 chars) is required in production');
  return 'dev-sb1-internal-hmac-secret-replace-in-prod';
}

export function signGatewayContext(ctx: Omit<GatewayContextPayload, 'iat'>): string {
  const full: GatewayContextPayload = { ...ctx, iat: Math.floor(Date.now() / 1000) };
  const payloadB64 = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto
    .createHmac('sha256', getInternalSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  return `${payloadB64}.${sig}`;
}

export function verifyGatewayContext(headerValue?: string | string[]): GatewayContextPayload | null {
  if (!headerValue || Array.isArray(headerValue)) return null;
  const parts = headerValue.split('.');
  if (parts.length !== 2) return null;
  const [payloadB64, sigB64] = parts;
  const expected = crypto
    .createHmac('sha256', getInternalSigningSecret())
    .update(payloadB64)
    .digest('base64url');
  const a = Buffer.from(sigB64);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as GatewayContextPayload;
    const nowSec = Math.floor(Date.now() / 1000);
    // Reject replayed internal headers older than 60 seconds
    if (Math.abs(nowSec - parsed.iat) > 60) return null;
    if (!parsed.orgId || !parsed.sub) return null;
    return parsed;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// 3. Jenkins <-> stoneBridgeOne Control HMAC-SHA256 Signing & Verification
// ---------------------------------------------------------------------------
function getJenkinsHmacSecret(): string {
  const secret = process.env.JENKINS_HMAC_SECRET;
  if (secret && secret.length >= 16) return secret;
  if (IS_PROD) throw new Error('JENKINS_HMAC_SECRET (>= 16 chars) is required in production');
  return 'dev-sb1-jenkins-hmac-secret-replace-in-prod';
}

export function signJenkinsRequest(method: string, path: string, bodyText: string, timestampSec?: number): {
  timestamp: string;
  signature: string;
} {
  const ts = String(timestampSec ?? Math.floor(Date.now() / 1000));
  const canonical = `${ts}.${method.toUpperCase()}.${path}.${bodyText}`;
  const sig = crypto.createHmac('sha256', getJenkinsHmacSecret()).update(canonical).digest('hex');
  return { timestamp: ts, signature: sig };
}

export function verifyJenkinsRequest(
  method: string,
  path: string,
  bodyText: string,
  timestampHeader?: string | string[],
  signatureHeader?: string | string[],
): boolean {
  if (!timestampHeader || !signatureHeader || Array.isArray(timestampHeader) || Array.isArray(signatureHeader)) {
    return false;
  }
  const tsNum = Number(timestampHeader);
  if (!Number.isFinite(tsNum)) return false;
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > 120) return false; // 2-minute anti-replay window

  const expected = signJenkinsRequest(method, path, bodyText, tsNum).signature;
  const a = Buffer.from(signatureHeader.trim().toLowerCase());
  const b = Buffer.from(expected.toLowerCase());
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// 4. Scrypt Password Hashing & Timing-Safe Verification
// ---------------------------------------------------------------------------
export function hashPassword(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 64, { N: 16384, r: 8, p: 1 }).toString('hex');
  return `scrypt$16384$8$1$${salt}$${derived}`;
}

export function verifyPassword(plain: string, storedHash?: string | null): boolean {
  if (!storedHash) return false;
  const parts = storedHash.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const N = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  const salt = parts[4];
  const expectedHex = parts[5];
  const derived = crypto.scryptSync(plain, salt, 64, { N, r, p });
  const expected = Buffer.from(expectedHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

// ---------------------------------------------------------------------------
// 5. Real RFC 6238 TOTP MFA (Google Authenticator / Microsoft Authenticator / Authy)
// ---------------------------------------------------------------------------
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

function base32Encode(buf: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

function base32Decode(str: string): Buffer {
  const cleaned = str.toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx < 0) continue;
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function generateTotpSecret(): string {
  return base32Encode(crypto.randomBytes(20));
}

export function buildOtpAuthUri(email: string, secret: string, issuer = 'stoneBridgeOne'): string {
  const label = encodeURIComponent(`${issuer}:${email}`);
  const iss = encodeURIComponent(issuer);
  return `otpauth://totp/${label}?secret=${secret}&issuer=${iss}&algorithm=SHA1&digits=6&period=30`;
}

export function generateTotpCode(secret: string, timestampMs = Date.now(), stepSeconds = 30): string {
  const counter = Math.floor(timestampMs / 1000 / stepSeconds);
  const counterBuf = Buffer.alloc(8);
  counterBuf.writeUInt32BE(Math.floor(counter / 0x100000000), 0);
  counterBuf.writeUInt32BE(counter >>> 0, 4);

  const key = base32Decode(secret);
  const hmac = crypto.createHmac('sha1', key).update(counterBuf).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code =
    (((hmac[offset] & 0x7f) << 24) |
      ((hmac[offset + 1] & 0xff) << 16) |
      ((hmac[offset + 2] & 0xff) << 8) |
      (hmac[offset + 3] & 0xff)) %
    1_000_000;
  return String(code).padStart(6, '0');
}

export function verifyTotpCode(secret: string, code: string, window = 1): boolean {
  const normalized = code.replace(/\s+/g, '');
  if (!/^\d{6}$/.test(normalized)) return false;
  const now = Date.now();
  for (let w = -window; w <= window; w++) {
    const candidate = generateTotpCode(secret, now + w * 30_000);
    if (crypto.timingSafeEqual(Buffer.from(candidate), Buffer.from(normalized))) {
      return true;
    }
  }
  return false;
}

// ---------------------------------------------------------------------------
// 6. Cookie Helpers, Bearer Token Extraction, RBAC & Upload Validation
// ---------------------------------------------------------------------------
export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

export function parseCookies(cookieHeader?: string): Record<string, string> {
  const map: Record<string, string> = {};
  if (!cookieHeader) return map;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    map[k] = decodeURIComponent(v);
  }
  return map;
}

export function serializeCookie(
  name: string,
  value: string,
  opts: { maxAgeSeconds?: number; httpOnly?: boolean; secure?: boolean; sameSite?: 'Lax' | 'Strict' | 'None'; path?: string } = {},
): string {
  const parts = [`${name}=${encodeURIComponent(value)}`];
  parts.push(`Path=${opts.path || '/'}`);
  if (opts.maxAgeSeconds !== undefined) parts.push(`Max-Age=${opts.maxAgeSeconds}`);
  if (opts.httpOnly !== false) parts.push('HttpOnly');
  if (opts.secure ?? (process.env.COOKIE_SECURE === 'true' || IS_PROD)) parts.push('Secure');
  parts.push(`SameSite=${opts.sameSite || 'Lax'}`);
  return parts.join('; ');
}

export function hasRole(userRole: UserRole, allowed: UserRole[]): boolean {
  if (userRole === 'super_admin' || userRole === 'tenant_admin') return true;
  return allowed.includes(userRole);
}

export function validateUploadMagicBytes(
  buffer: Buffer,
  allowedTypes: Array<'pdf' | 'png' | 'jpeg' | 'webp'>,
): { valid: boolean; detectedMime?: string; error?: string } {
  if (!buffer || buffer.length < 4) {
    return { valid: false, error: 'Empty or corrupted file' };
  }
  const isPdf = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
  const isPng = buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47;
  const isJpeg = buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  const isWebp =
    buffer.length >= 12 &&
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP';

  if (isPdf && allowedTypes.includes('pdf')) return { valid: true, detectedMime: 'application/pdf' };
  if (isPng && allowedTypes.includes('png')) return { valid: true, detectedMime: 'image/png' };
  if (isJpeg && allowedTypes.includes('jpeg')) return { valid: true, detectedMime: 'image/jpeg' };
  if (isWebp && allowedTypes.includes('webp')) return { valid: true, detectedMime: 'image/webp' };

  return {
    valid: false,
    error: `File signature does not match allowed formats (${allowedTypes.join(', ').toUpperCase()})`,
  };
}

export function sanitizeSvgBuffer(buffer: Buffer): { safe: boolean; cleaned?: Buffer; error?: string } {
  const text = buffer.toString('utf8');
  if (!/<svg[\s>]/i.test(text)) {
    return { safe: false, error: 'Invalid SVG document' };
  }
  // Reject scripts, event handlers, foreignObject, or javascript: URIs (Stored XSS prevention)
  if (
    /<script[\s>]/i.test(text) ||
    /<foreignObject[\s>]/i.test(text) ||
    /\bon[a-z]+\s*=/i.test(text) ||
    /javascript\s*:/i.test(text)
  ) {
    return { safe: false, error: 'Unsafe SVG content rejected (scripts/event handlers are prohibited)' };
  }
  return { safe: true, cleaned: Buffer.from(text, 'utf8') };
}

// ---------------------------------------------------------------------------
// 7. 49 CFR § 390.32 Paper-Required Legal Guardrail & Tamper-Evident Signatures
// ---------------------------------------------------------------------------
export function classifyPaperRequirement(input: {
  moduleSlug?: string | null;
  moduleName?: string | null;
  title?: string | null;
}): { paperRequired: boolean; reason: string | null; regulatoryCategory: string } {
  const haystack = `${input.moduleSlug || ''} ${input.moduleName || ''} ${input.title || ''}`.toLowerCase();

  if (/\b(hazmat|haz-mat|hazardous|phmsa|hm-?232|shipping paper)\b/.test(haystack)) {
    return {
      paperRequired: true,
      reason:
        'PHMSA 49 CFR Part 172 requires physical hard-copy HazMat shipping papers immediately accessible in the cab for first responders.',
      regulatoryCategory: 'phmsa_hazmat_paper_required',
    };
  }

  if (/\b(oversize|overweight|over-?dimensional|superload|trip permit|state permit|od\/ow)\b/.test(haystack)) {
    return {
      paperRequired: true,
      reason:
        'State Oversize/Overweight permits are state-issued credentials outside FMCSA 49 CFR § 390.32; carry a physical paper copy unless every transit state explicitly permits electronic display.',
      regulatoryCategory: 'state_oversize_paper_advisory',
    };
  }

  return {
    paperRequired: false,
    reason: null,
    regulatoryCategory: 'fmcsa_390_32_electronic_allowed',
  };
}

export function signDocumentDigest(orgId: string, docId: string, sha256Checksum: string): string {
  return crypto
    .createHmac('sha256', getInternalSigningSecret())
    .update(`sb1-doc:${orgId}:${docId}:${sha256Checksum}`)
    .digest('hex');
}

export function verifyDocumentDigest(
  orgId: string,
  docId: string,
  sha256Checksum: string,
  signature?: string | null,
): boolean {
  if (!signature) return false;
  const expected = signDocumentDigest(orgId, docId, sha256Checksum);
  const a = Buffer.from(signature);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// 8. Shared Express Middleware for Zero-Trust Microservices
// ---------------------------------------------------------------------------
export interface TenantRequestContext {
  sub: string;
  orgId: string;
  orgSlug: string;
  domain: string;
  email: string;
  fullName: string;
  role: UserRole;
  entitlements: AppModuleKey[];
  requestId: string;
}

export function requireTenantContext(options?: {
  requiredApp?: AppModuleKey;
  allowedRoles?: UserRole[];
}) {
  return (req: any, res: any, next: any) => {
    const ctx = verifyGatewayContext(req.headers[GATEWAY_CONTEXT_HEADER]);
    if (!ctx) {
      res.status(401).json({
        error: 'Unauthorized: missing or invalid stoneBridgeOne gateway security context',
        code: 'INVALID_GATEWAY_CONTEXT',
      });
      return;
    }

    if (options?.requiredApp && !ctx.entitlements.includes(options.requiredApp)) {
      res.status(403).json({
        error: `Application "${options.requiredApp}" is not activated for this organization`,
        code: 'MODULE_NOT_LICENSED',
        requiredApp: options.requiredApp,
      });
      return;
    }

    if (options?.allowedRoles && !hasRole(ctx.role, options.allowedRoles)) {
      res.status(403).json({
        error: 'Forbidden: insufficient role permissions',
        code: 'INSUFFICIENT_ROLE',
      });
      return;
    }

    req.tenantCtx = ctx as TenantRequestContext;
    next();
  };
}
