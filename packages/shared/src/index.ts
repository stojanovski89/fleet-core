import jwt from 'jsonwebtoken';
import type { AuthTokenPayload, UserRole } from './types.js';

export * from './types.js';

const DEFAULT_SECRET = 'change-me-in-production-fleet-core-super-secret-key-2026';

export function getJwtSecret(): string {
  return process.env.JWT_SECRET || DEFAULT_SECRET;
}

export function signAccessToken(payload: AuthTokenPayload, expiresIn = '12h'): string {
  return jwt.sign(payload, getJwtSecret(), {
    issuer: process.env.JWT_ISSUER || 'fleet-core',
    expiresIn: expiresIn as jwt.SignOptions['expiresIn'],
  });
}

export function signOfflineToken(payload: AuthTokenPayload): string {
  // 30-day offline credential bundle verified locally on device after online SSO sign-in
  return jwt.sign(
    { ...payload, offlineAllowed: true },
    getJwtSecret(),
    {
      issuer: process.env.JWT_ISSUER || 'fleet-core',
      expiresIn: '30d',
    },
  );
}

export function verifyAccessToken(token: string): AuthTokenPayload {
  return jwt.verify(token, getJwtSecret()) as AuthTokenPayload;
}

export function extractBearerToken(authHeader?: string): string | null {
  if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

export function hasRole(userRole: UserRole, allowed: UserRole[]): boolean {
  if (userRole === 'super_admin') return true;
  return allowed.includes(userRole);
}
