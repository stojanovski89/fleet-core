import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Route,
  Lock,
  LogOut,
  LayoutGrid,
  KeyRound,
  ArrowRight,
  Building2,
  CheckCircle2,
} from 'lucide-react';
import { clientApi } from './lib/api';
import { LoginPage } from './pages/LoginPage';
import { PermitVaultWorkspace } from './pages/PermitVaultWorkspace';
import { DropBridgeWorkspace } from './pages/DropBridgeWorkspace';
import { SecurityPage } from './pages/SecurityPage';

type ActiveSpace = 'launcher' | 'permit_vault' | 'drop_bridge' | 'security';

export default function App() {
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState<any>(null);
  const [org, setOrg] = useState<any>(null);
  const [space, setSpace] = useState<ActiveSpace>('launcher');

  async function refreshSession() {
    try {
      const me = await clientApi.me();
      setUser(me.user);
      setOrg(me.organization);
    } catch {
      setUser(null);
      setOrg(null);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    refreshSession();
  }, []);

  async function handleSignOut() {
    await clientApi.logout().catch(() => {});
    setUser(null);
    setOrg(null);
    setSpace('launcher');
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-slate-400">
        Verifying stoneBridgeOne workspace session...
      </div>
    );
  }

  if (!user) {
    return (
      <LoginPage
        onAuthenticated={(session) => {
          setUser(session.user);
          setOrg(session.organization);
          setSpace('launcher');
        }}
      />
    );
  }

  const entitlements: string[] = user.entitlements || org?.entitlements || [];
  const hasPermitVault = entitlements.includes('permit_vault');
  const hasDropBridge = entitlements.includes('drop_bridge');

  return (
    <div className="min-h-screen flex flex-col">
      {/* Unified Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-[#060A13]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <button onClick={() => setSpace('launcher')} className="flex items-center gap-2.5 text-left">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-sky-500 to-blue-600 flex items-center justify-center font-black text-white text-sm shadow-lg shadow-sky-500/20">
                SB1
              </div>
              <div>
                <div className="font-bold text-white leading-tight text-sm">
                  stoneBridge<span className="text-sky-400">One</span>
                </div>
                <div className="text-[11px] text-slate-400 flex items-center gap-1">
                  <Building2 className="w-3 h-3 text-sky-400" /> {org?.name || user.orgName} ({user.domain})
                </div>
              </div>
            </button>

            <nav className="hidden md:flex items-center gap-1 ml-4 pl-4 border-l border-white/10">
              <button
                onClick={() => setSpace('launcher')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  space === 'launcher' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" /> Apps
              </button>
              {hasPermitVault && (
                <button
                  onClick={() => setSpace('permit_vault')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    space === 'permit_vault'
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <ShieldCheck className="w-3.5 h-3.5" /> Permit Vault
                </button>
              )}
              {hasDropBridge && (
                <button
                  onClick={() => setSpace('drop_bridge')}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                    space === 'drop_bridge' ? 'bg-sky-500/20 text-sky-300' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Route className="w-3.5 h-3.5" /> Drop Bridge
                </button>
              )}
              <button
                onClick={() => setSpace('security')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  space === 'security' ? 'bg-white/10 text-white' : 'text-slate-400 hover:text-white'
                }`}
              >
                <KeyRound className="w-3.5 h-3.5" /> Security &amp; MFA
              </button>
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <div className="hidden sm:block text-right">
              <div className="text-xs font-semibold text-white">{user.fullName}</div>
              <div className="text-[11px] text-slate-400 capitalize">{user.role.replace(/_/g, ' ')}</div>
            </div>
            <button
              onClick={handleSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-white/5 hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 border border-white/10 text-xs font-medium transition"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto p-5 sm:p-8">
        {space === 'launcher' && (
          <div className="space-y-8 max-w-5xl mx-auto pt-4">
            <div className="space-y-2">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-300 text-xs font-medium">
                <CheckCircle2 className="w-3.5 h-3.5" /> Isolated Workspace: {user.domain}
              </div>
              <h1 className="text-3xl font-extrabold text-white">Welcome back, {user.fullName}</h1>
              <p className="text-sm text-slate-400">
                Select an application enabled for <strong className="text-slate-200">{org?.name || user.orgName}</strong>. Only licensed apps provisioned in your isolated container stack are unlocked below.
              </p>
            </div>

            {/* THE 2-APP SELECTOR: Permit Vault & Drop Bridge */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              {/* APP 1: Permit Vault */}
              <div
                className={`card p-6 flex flex-col justify-between relative overflow-hidden transition ${
                  hasPermitVault
                    ? 'hover:border-emerald-400/50 cursor-pointer'
                    : 'opacity-70 border-white/5'
                }`}
                onClick={() => hasPermitVault && setSpace('permit_vault')}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center text-white shadow-lg shadow-emerald-500/25">
                      <ShieldCheck className="w-6 h-6" />
                    </div>
                    {hasPermitVault ? (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-slate-400">
                        <Lock className="w-3 h-3" /> Not Activated
                      </span>
                    )}
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-white">Permit Vault</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      Encrypted regulatory vault for power units, permits, registrations, insurance, automated expiration alerts, 49 CFR § 390.32 Paper-Required Guardrails, and PIN-locked Roadside Verification Passes.
                    </p>
                  </div>
                </div>
                <div className="pt-6 mt-4 border-t border-white/10 flex items-center justify-between text-xs font-semibold">
                  {hasPermitVault ? (
                    <span className="text-emerald-400 inline-flex items-center gap-1.5">
                      Open Permit Vault <ArrowRight className="w-4 h-4" />
                    </span>
                  ) : (
                    <span className="text-slate-500">Contact stoneBridgeOne to activate Permit Vault</span>
                  )}
                </div>
              </div>

              {/* APP 2: Drop Bridge */}
              <div
                className={`card p-6 flex flex-col justify-between relative overflow-hidden transition ${
                  hasDropBridge
                    ? 'hover:border-sky-400/50 cursor-pointer'
                    : 'opacity-70 border-white/5'
                }`}
                onClick={() => hasDropBridge && setSpace('drop_bridge')}
              >
                <div className="space-y-4">
                  <div className="flex items-start justify-between">
                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-sky-500 to-indigo-600 flex items-center justify-center text-white shadow-lg shadow-sky-500/25">
                      <Route className="w-6 h-6" />
                    </div>
                    {hasDropBridge ? (
                      <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-sky-500/15 text-sky-300 border border-sky-500/30">
                        Active
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[11px] font-semibold bg-white/10 text-slate-400">
                        <Lock className="w-3 h-3" /> Not Activated
                      </span>
                    )}
                  </div>
                  <div>
                    <h2 className="text-xl font-bold text-white">Drop Bridge</h2>
                    <p className="text-xs text-slate-400 mt-1.5 leading-relaxed">
                      End-to-end delivery paperwork &amp; settlement engine: drivers scan and upload BOLs/PODs with geofence check-in/out on Android; Dispatch and Accounting verify uploads, run Pre-Dispatch Compliance Gates, and settle loads.
                    </p>
                  </div>
                </div>
                <div className="pt-6 mt-4 border-t border-white/10 flex items-center justify-between text-xs font-semibold">
                  {hasDropBridge ? (
                    <span className="text-sky-400 inline-flex items-center gap-1.5">
                      Open Drop Bridge <ArrowRight className="w-4 h-4" />
                    </span>
                  ) : (
                    <span className="text-slate-500">Contact stoneBridgeOne to activate Drop Bridge</span>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {space === 'permit_vault' && hasPermitVault && <PermitVaultWorkspace userRole={user.role} />}
        {space === 'drop_bridge' && hasDropBridge && (
          <DropBridgeWorkspace userRole={user.role} hasPermitVault={hasPermitVault} />
        )}
        {space === 'security' && <SecurityPage user={user} onMfaUpdated={refreshSession} />}
      </main>
    </div>
  );
}
