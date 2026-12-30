import React, { useEffect, useState } from 'react';
import { ShieldCheck, KeyRound, Users, Plus, CheckCircle2 } from 'lucide-react';
import { clientApi } from '../lib/api';

export function SecurityPage({ user, onMfaUpdated }: { user: any; onMfaUpdated: () => void }) {
  const [mfaSetup, setMfaSetup] = useState<{ secret: string; otpauthUri: string } | null>(null);
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const [users, setUsers] = useState<any[]>([]);
  const [email, setEmail] = useState('');
  const [fullName, setFullName] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState('dispatcher');

  const isAdmin = ['super_admin', 'tenant_admin'].includes(user.role);

  async function loadUsers() {
    if (!isAdmin) return;
    const res = await clientApi.users().catch(() => ({ users: [] }));
    setUsers(res.users || []);
  }

  useEffect(() => {
    loadUsers();
  }, []);

  async function startMfa() {
    setMsg(null);
    const res = await clientApi.mfaSetup();
    setMfaSetup({ secret: res.secret, otpauthUri: res.otpauthUri });
  }

  async function confirmMfa(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await clientApi.mfaVerify(code);
      setMfaSetup(null);
      setCode('');
      setMsg('TOTP MFA is now ACTIVE on your account!');
      onMfaUpdated();
    } catch (err: any) {
      setMsg(err.message || 'Verification failed');
    }
  }

  async function addTenantUser(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      await clientApi.createUser({ email, fullName, password, role });
      setEmail('');
      setFullName('');
      setPassword('');
      setMsg('Team member added strictly inside your isolated organization workspace.');
      await loadUsers();
    } catch (err: any) {
      setMsg(err.message);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] uppercase tracking-[0.2em] text-sky-400 font-semibold flex items-center gap-1.5">
          <ShieldCheck className="w-3.5 h-3.5" /> Workspace Security
        </div>
        <h1 className="text-2xl font-bold text-white mt-0.5">TOTP MFA &amp; Organization Access</h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Protect your account with RFC 6238 Authenticator App MFA and manage users strictly within your client domain.
        </p>
      </div>

      {msg && (
        <div className="rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-200 px-4 py-3 text-xs">
          {msg}
        </div>
      )}

      {/* TOTP MFA Card */}
      <div className="card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-sky-500/20 text-sky-400 flex items-center justify-center">
              <KeyRound className="w-5 h-5" />
            </div>
            <div>
              <div className="font-semibold text-white">TOTP Multi-Factor Authentication</div>
              <div className="text-xs text-slate-400">Works offline with Google Authenticator, Microsoft Authenticator, Authy &amp; 1Password</div>
            </div>
          </div>
          {user.mfaEnabled ? (
            <span className="inline-flex items-center gap-1 px-3 py-1 rounded-full bg-emerald-500/15 text-emerald-300 text-xs font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" /> Active
            </span>
          ) : (
            <button
              onClick={startMfa}
              className="rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-4 py-2 text-xs font-semibold"
            >
              Enable TOTP MFA
            </button>
          )}
        </div>

        {mfaSetup && (
          <form onSubmit={confirmMfa} className="rounded-xl bg-white/5 border border-white/10 p-4 space-y-3">
            <div className="text-xs text-slate-300">
              1. Add a new Time-Based account in your authenticator app using this setup key:
            </div>
            <div className="font-mono text-sm bg-black/40 border border-white/10 rounded-lg px-3 py-2 text-sky-300 select-all">
              {mfaSetup.secret}
            </div>
            <div className="text-[11px] font-mono text-slate-400 break-all">{mfaSetup.otpauthUri}</div>
            <div className="flex gap-2 items-center pt-1">
              <input
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                maxLength={6}
                placeholder="Enter 6-digit code"
                className="sb-input max-w-[200px] font-mono tracking-widest text-center"
                required
              />
              <button className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold">
                Verify &amp; Activate MFA
              </button>
            </div>
          </form>
        )}
      </div>

      {/* Tenant-Scoped User Management */}
      {isAdmin && (
        <div className="card p-6 space-y-5">
          <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
            <Users className="w-4 h-4 text-sky-400" /> Organization Users ({users.length})
          </h2>

          <form onSubmit={addTenantUser} className="grid grid-cols-1 md:grid-cols-5 gap-3">
            <input value={fullName} onChange={(e) => setFullName(e.target.value)} placeholder="Full Name" className="sb-input" required />
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className="sb-input" required />
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Password (10+ chars)" className="sb-input" required />
            <select value={role} onChange={(e) => setRole(e.target.value)} className="sb-input">
              <option value="tenant_admin">Org Admin</option>
              <option value="dispatcher">Drop Bridge Dispatcher</option>
              <option value="accountant">Drop Bridge Accountant</option>
              <option value="compliance_officer">Permit Vault Compliance</option>
              <option value="driver">Driver (Android + Scanner)</option>
            </select>
            <button className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold py-2">
              <Plus className="w-3.5 h-3.5" /> Add Member
            </button>
          </form>

          <div className="divide-y divide-white/5">
            {users.map((u) => (
              <div key={u.id} className="py-2.5 flex items-center justify-between text-xs">
                <div>
                  <span className="font-semibold text-white">{u.fullName}</span>{' '}
                  <span className="text-slate-400">({u.email})</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded-full bg-white/10 text-slate-300 capitalize">
                    {u.role.replace(/_/g, ' ')}
                  </span>
                  <span className={u.mfaEnabled ? 'text-emerald-400' : 'text-slate-500'}>
                    {u.mfaEnabled ? 'MFA On' : 'No MFA'}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
