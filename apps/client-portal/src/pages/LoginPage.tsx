import React, { useEffect, useState } from 'react';
import { ShieldCheck, Globe, Lock, KeyRound, Building2, ArrowRight } from 'lucide-react';
import { clientApi, getActiveDomain, setDevDomain } from '../lib/api';

export function LoginPage({ onAuthenticated }: { onAuthenticated: (session: any) => void }) {
  const [domain, setDomain] = useState(getActiveDomain());
  const [tenant, setTenant] = useState<any>(null);
  const [devDomains, setDevDomains] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaChallengeToken, setMfaChallengeToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const isLocalhost = window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1';

  async function loadContext() {
    setError(null);
    try {
      const ctx = await clientApi.tenantContext();
      setTenant(ctx.tenant);
      setDevDomains(ctx.devDomains || []);
    } catch (err: any) {
      setTenant(null);
      setError(err.message || 'Workspace domain not found');
    }
  }

  useEffect(() => {
    loadContext();
  }, [domain]);

  function switchDomain(nextDomain: string) {
    setDevDomain(nextDomain);
    setDomain(nextDomain);
    setMfaChallengeToken(null);
    setTotpCode('');
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      if (mfaChallengeToken) {
        const session = await clientApi.loginMfa({ mfaChallengeToken, totpCode });
        onAuthenticated(session);
        return;
      }
      const res = await clientApi.login({ email, password, totpCode: totpCode || undefined });
      if (res.mfaRequired && res.mfaChallengeToken) {
        setMfaChallengeToken(res.mfaChallengeToken);
        return;
      }
      onAuthenticated(res);
    } catch (err: any) {
      setError(err.message || 'Sign-in failed');
    } finally {
      setLoading(false);
    }
  }

  const accent = tenant?.accentColor || '#0EA5E9';

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        {/* Platform Brand Header */}
        <div className="text-center space-y-2">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-sky-300">
            <ShieldCheck className="w-3.5 h-3.5" /> Zero-Trust Custom-Domain Workspace
          </div>
          <h1 className="text-3xl font-extrabold tracking-tight text-white">
            stoneBridge<span className="text-sky-400">One</span>
          </h1>
          <p className="text-xs text-slate-400">
            One unified portal for <strong className="text-slate-200">Permit Vault</strong> &amp;{' '}
            <strong className="text-slate-200">Drop Bridge</strong>
          </p>
        </div>

        {/* Local Dev Custom-Domain Switcher */}
        {isLocalhost && devDomains.length > 0 && (
          <div className="card p-3.5 space-y-2 border-sky-500/20">
            <div className="text-[11px] uppercase tracking-wider text-sky-400 flex items-center gap-1.5 font-semibold">
              <Globe className="w-3.5 h-3.5" /> Custom Domain Preview (Local Dev)
            </div>
            <select
              value={domain}
              onChange={(e) => switchDomain(e.target.value)}
              className="sb-input text-xs"
            >
              {devDomains.map((d) => (
                <option key={d.domain} value={d.domain} className="bg-[#0E1525]">
                  {d.domain} — {d.name}
                </option>
              ))}
            </select>
          </div>
        )}

        {/* Tenant-Branded Login Card */}
        <div className="card p-6 space-y-5">
          <div className="flex items-center gap-3 pb-4 border-b border-white/10">
            <div
              className="w-11 h-11 rounded-xl flex items-center justify-center text-white font-bold shadow-lg"
              style={{ backgroundColor: accent }}
            >
              <Building2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <div className="font-bold text-white truncate">{tenant?.name || 'Custom Client Domain'}</div>
              <div className="text-xs font-mono text-sky-400 truncate">{domain}</div>
            </div>
          </div>

          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 px-3.5 py-2.5 text-xs">
              {error}
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            {!mfaChallengeToken ? (
              <>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Work Email</label>
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="user@yourcompany.com"
                    className="sb-input"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Password</label>
                  <input
                    type="password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••••••"
                    className="sb-input"
                  />
                </div>
              </>
            ) : (
              <div className="space-y-3">
                <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 p-3 text-xs text-sky-200 flex items-start gap-2">
                  <KeyRound className="w-4 h-4 shrink-0 mt-0.5 text-sky-400" />
                  <span>
                    TOTP Multi-Factor Authentication is active. Open Google Authenticator or Microsoft Authenticator and enter your 6-digit code.
                  </span>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">6-Digit Authenticator Code</label>
                  <input
                    type="text"
                    inputMode="numeric"
                    maxLength={6}
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                    placeholder="123456"
                    className="sb-input text-center text-lg tracking-[0.4em] font-mono"
                    autoFocus
                  />
                </div>
              </div>
            )}

            <button
              disabled={loading || !tenant}
              className="w-full inline-flex items-center justify-center gap-2 rounded-xl py-2.5 text-sm font-semibold text-white transition disabled:opacity-40"
              style={{ background: `linear-gradient(135deg, ${accent}, #2563EB)` }}
            >
              <Lock className="w-4 h-4" />
              {loading ? 'Verifying...' : mfaChallengeToken ? 'Verify 6-Digit Code' : 'Sign In to Workspace'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>

          {tenant && (
            <div className="pt-3 border-t border-white/10 text-[11px] text-slate-400 flex items-center justify-between">
              <span>RS256 • HttpOnly Cookie • RLS Isolated</span>
              <span className="text-emerald-400 font-medium">
                {tenant.entitlements?.length || 0} app(s) enabled
              </span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
