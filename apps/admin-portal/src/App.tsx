import React, { useEffect, useState } from 'react';
import {
  Activity,
  Building2,
  Cpu,
  Globe,
  HardDrive,
  Lock,
  LogOut,
  Plus,
  Radio,
  RefreshCw,
  Route,
  ServerCog,
  ShieldCheck,
  Terminal,
  CheckCircle2,
  XCircle,
} from 'lucide-react';
import { controlApi } from './lib/api';

type Tab = 'monitor' | 'tenants' | 'jenkins';

const JENKINS_PIPELINES = [
  {
    name: 'sb1-tenant-provision',
    file: 'infra/jenkins/Jenkinsfile.tenant-provision',
    desc: 'Spins up isolated per-client containers (sb1-<slug>) with ONLY the apps bought (--profile permit-vault / --profile drop-bridge) and verifies 200 vs 403.',
  },
  {
    name: 'sb1-monitor',
    file: 'infra/jenkins/Jenkinsfile.monitor',
    desc: 'HMAC-authenticated 15-minute health, CPU/RAM/disk, and per-client S3 quota monitor.',
  },
  {
    name: 'sb1-service-control',
    file: 'infra/jenkins/Jenkinsfile.service-control',
    desc: 'Start / stop / restart an individual client container stack without impacting other clients.',
  },
  {
    name: 'sb1-scale-resources',
    file: 'infra/jenkins/Jenkinsfile.scale-resources',
    desc: 'Resize Memory MB, CPU millicores, replicas & AWS RDS sizing via Terraform.',
  },
  {
    name: 'sb1-s3-upgrade',
    file: 'infra/jenkins/Jenkinsfile.s3-upgrade',
    desc: 'Upgrade a client S3 prefix quota GB and recalculate real byte usage.',
  },
  {
    name: 'sb1-geofence-config',
    file: 'infra/jenkins/Jenkinsfile.geofence-config',
    desc: 'Live-tune Drop Bridge geofence radius, pass-by dwell wait, and battery mode.',
  },
];

function ControlLogin({ onLoggedIn }: { onLoggedIn: (admin: any) => void }) {
  const [email, setEmail] = useState('admin@stonebridgeone.internal');
  const [password, setPassword] = useState('');
  const [totpCode, setTotpCode] = useState('');
  const [mfaNeeded, setMfaNeeded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await controlApi.login({ email, password, totpCode: totpCode || undefined });
      if (res.mfaRequired) {
        setMfaNeeded(true);
        return;
      }
      onLoggedIn(res.admin);
    } catch (err: any) {
      setError(err.message || 'Control Plane login failed');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center p-4">
      <div className="w-full max-w-md space-y-5">
        <div className="text-center space-y-1.5">
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-purple-500/15 border border-purple-500/30 text-purple-300 text-xs font-semibold">
            <ServerCog className="w-3.5 h-3.5" /> Internal Platform Control Plane
          </div>
          <h1 className="text-3xl font-extrabold text-white">
            stoneBridge<span className="text-purple-400">One</span> Control
          </h1>
          <p className="text-xs text-slate-400">
            Separate monitoring &amp; provisioning service. Client tenant credentials are rejected here.
          </p>
        </div>

        <form onSubmit={submit} className="card p-6 space-y-4">
          {error && (
            <div className="rounded-xl bg-rose-500/15 border border-rose-500/30 text-rose-200 px-3.5 py-2.5 text-xs">
              {error}
            </div>
          )}
          <div>
            <label className="block text-xs text-slate-400 mb-1">Platform Operator Email</label>
            <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="fc-input" required />
          </div>
          <div>
            <label className="block text-xs text-slate-400 mb-1">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••••••"
              className="fc-input"
              required
            />
          </div>
          {mfaNeeded && (
            <div>
              <label className="block text-xs text-slate-400 mb-1">6-Digit TOTP Code</label>
              <input
                value={totpCode}
                onChange={(e) => setTotpCode(e.target.value.replace(/\D/g, ''))}
                maxLength={6}
                placeholder="123456"
                className="fc-input text-center font-mono tracking-widest"
                required
              />
            </div>
          )}
          <button
            disabled={loading}
            className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 py-2.5 text-sm font-semibold text-white disabled:opacity-40"
          >
            <Lock className="w-4 h-4" /> {loading ? 'Authenticating...' : 'Enter Control Plane'}
          </button>
        </form>
      </div>
    </div>
  );
}

export default function App() {
  const [admin, setAdmin] = useState<any>(null);
  const [checking, setChecking] = useState(true);
  const [tab, setTab] = useState<Tab>('monitor');

  const [monitor, setMonitor] = useState<any>(null);
  const [tenants, setTenants] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [msg, setMsg] = useState<string | null>(null);

  // Provision new isolated client
  const [newName, setNewName] = useState('');
  const [newDomain, setNewDomain] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');
  const [newQuota, setNewQuota] = useState(100);
  const [enablePV, setEnablePV] = useState(false);
  const [enableDB, setEnableDB] = useState(true);

  // Geofence global tuning
  const [geoRadius, setGeoRadius] = useState(0.5);
  const [geoDwell, setGeoDwell] = useState(5);
  const [geoDebounce, setGeoDebounce] = useState(3);
  const [geoBattery, setGeoBattery] = useState('balanced');

  async function loadAll() {
    const [mRes, tRes, eRes] = await Promise.all([
      controlApi.monitorStacks().catch(() => null),
      controlApi.tenants().catch(() => ({ items: [] })),
      controlApi.opsEvents().catch(() => ({ items: [] })),
    ]);
    setMonitor(mRes);
    const list = tRes.items || [];
    setTenants(list);
    setEvents(eRes.items || []);
    if (list[0]) {
      setGeoRadius(list[0].geofenceRadiusMiles);
      setGeoDwell(list[0].geofenceDwellMinutes);
      setGeoDebounce(list[0].geofenceCheckoutDebounceMinutes);
      setGeoBattery(list[0].geofenceBatteryMode);
    }
  }

  useEffect(() => {
    controlApi
      .me()
      .then((res) => {
        setAdmin(res.admin);
        return loadAll();
      })
      .catch(() => setAdmin(null))
      .finally(() => setChecking(false));
  }, []);

  async function provisionClient(e: React.FormEvent) {
    e.preventDefault();
    setMsg(null);
    try {
      const res = await controlApi.createTenant({
        name: newName,
        customDomain: newDomain || undefined,
        s3QuotaGb: Number(newQuota),
        serviceTier: 'dedicated',
        enablePermitVault: enablePV,
        enableDropBridge: enableDB,
        adminEmail: newAdminEmail || undefined,
        adminPassword: newAdminPassword || undefined,
      });
      setNewName('');
      setNewDomain('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setMsg(
        `Provisioned isolated client stack "${res.tenant.containerProject}" (${res.tenant.portalDomain})! Run Jenkins job sb1-tenant-provision to spin up dedicated containers.`,
      );
      await loadAll();
    } catch (err: any) {
      setMsg(`Provisioning error: ${err.message}`);
    }
  }

  async function toggleApp(t: any, app: 'permitVault' | 'dropBridge', currentlyActive: boolean) {
    const nextStatus = currentlyActive ? 'inactive' : 'active';
    await controlApi.updateEntitlements(t.slug, {
      [app]: nextStatus,
      deploymentMode: 'dedicated_container',
    });
    setMsg(
      `Updated ${t.name}: ${app === 'permitVault' ? 'Permit Vault' : 'Drop Bridge'} is now ${nextStatus.toUpperCase()} (Gateway cache flushed immediately).`,
    );
    await loadAll();
  }

  async function saveGeofence() {
    await controlApi.updateGeofence('all', {
      geofenceRadiusMiles: Number(geoRadius),
      geofenceDwellMinutes: Number(geoDwell),
      geofenceCheckoutDebounceMinutes: Number(geoDebounce),
      geofenceBatteryMode: geoBattery,
    });
    setMsg(`Updated Drop Bridge geofence globally (${geoRadius} mi / ${geoDwell} min dwell).`);
    await loadAll();
  }

  async function signOut() {
    await controlApi.logout().catch(() => {});
    setAdmin(null);
  }

  if (checking) {
    return <div className="min-h-screen flex items-center justify-center text-sm text-slate-400">Loading stoneBridgeOne Control...</div>;
  }

  if (!admin) {
    return (
      <ControlLogin
        onLoggedIn={(a) => {
          setAdmin(a);
          loadAll();
        }}
      />
    );
  }

  return (
    <div className="min-h-screen flex">
      {/* Control Plane Sidebar */}
      <aside className="w-64 bg-[#060A13]/95 border-r border-white/10 hidden md:flex flex-col p-4 shrink-0">
        <div className="flex items-center gap-3 px-2 py-3 mb-5">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-purple-600 to-blue-600 flex items-center justify-center font-black text-white shadow-lg shadow-purple-500/25">
            CTL
          </div>
          <div>
            <div className="font-bold text-white leading-tight text-sm">stoneBridgeOne</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-purple-400">Control Plane</div>
          </div>
        </div>

        <nav className="space-y-1 flex-1">
          {(
            [
              ['monitor', 'Service & Stack Monitor', Activity],
              ['tenants', 'Clients & App Activation', Building2],
              ['jenkins', 'Jenkins & Audit Log', Terminal],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                tab === id
                  ? 'bg-gradient-to-r from-purple-600/90 to-blue-600/80 text-white shadow-lg'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" /> {label}
            </button>
          ))}
        </nav>

        <div className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-2 text-xs">
          <div className="text-white font-semibold truncate">{admin.fullName}</div>
          <div className="text-[11px] text-purple-300 capitalize">{admin.role.replace(/_/g, ' ')}</div>
          <button
            onClick={signOut}
            className="w-full inline-flex items-center justify-center gap-1.5 py-1.5 rounded-lg bg-white/5 hover:bg-rose-500/15 text-slate-300 hover:text-rose-300 transition"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-8 max-w-[1440px] mx-auto w-full space-y-6">
        {msg && (
          <div className="rounded-xl bg-purple-500/15 border border-purple-500/30 text-purple-200 px-4 py-3 text-xs">
            {msg}
          </div>
        )}

        {/* TAB 1: LIVE SERVICE & PER-CLIENT CONTAINER MONITOR */}
        {tab === 'monitor' && (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <div className="text-[11px] uppercase tracking-[0.2em] text-purple-400 font-semibold">Live Telemetry</div>
                <h1 className="text-2xl font-bold text-white mt-0.5">Core Services &amp; Isolated Client Stacks</h1>
                <p className="text-xs text-slate-400 mt-1">
                  Each client runs in their own isolated container project so one failure never cascades to another client.
                </p>
              </div>
              <button
                onClick={loadAll}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-white"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Refresh Probes
              </button>
            </div>

            {/* Core Microservices Grid */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
              {monitor?.corePlatform?.services &&
                Object.entries(monitor.corePlatform.services).map(([name, info]: [string, any]) => (
                  <div key={name} className="card p-4 flex items-center justify-between">
                    <div>
                      <div className="font-semibold text-sm text-white capitalize">{name}-service</div>
                      <div className="text-[11px] font-mono text-slate-400 truncate max-w-[170px]">{info.url}</div>
                    </div>
                    <span
                      className={`inline-flex items-center gap-1 text-xs px-2.5 py-0.5 rounded-full font-medium ${
                        info.status === 'up' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'
                      }`}
                    >
                      {info.status === 'up' ? <CheckCircle2 className="w-3 h-3" /> : <XCircle className="w-3 h-3" />}
                      {info.status}
                    </span>
                  </div>
                ))}
            </div>

            {/* Per-Client Isolated Container Stacks */}
            <div className="space-y-3">
              <h2 className="text-sm font-semibold text-white uppercase tracking-wider">
                Per-Client Isolated Container Stacks ({monitor?.clientStacks?.length || 0})
              </h2>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {(monitor?.clientStacks || []).map((st: any) => (
                  <div key={st.id} className="card p-5 space-y-3">
                    <div className="flex items-start justify-between">
                      <div>
                        <div className="font-bold text-white">{st.name}</div>
                        <div className="text-xs font-mono text-sky-400">{st.portalDomain}</div>
                        <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                          Project: {st.containerProject} • Network: {st.containerNetwork}
                        </div>
                      </div>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-300 capitalize">
                        {st.status}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {(st.entitlements || []).map((e: any) => (
                        <span
                          key={e.appKey}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold ${
                            e.status === 'active'
                              ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30'
                              : 'bg-white/5 text-slate-500 border border-white/10'
                          }`}
                        >
                          {e.appKey === 'permit_vault' ? <ShieldCheck className="w-3.5 h-3.5" /> : <Route className="w-3.5 h-3.5" />}
                          {e.appKey === 'permit_vault' ? 'Permit Vault' : 'Drop Bridge'}: {e.status}
                        </span>
                      ))}
                    </div>
                    <div className="text-xs text-slate-400 flex items-center justify-between pt-2 border-t border-white/10">
                      <span>
                        {st.memoryLimitMb} MB RAM • {st.cpuLimitMillicores}m CPU
                      </span>
                      <span>
                        S3: {(st.s3UsedBytes / (1024 * 1024)).toFixed(1)} MB / {st.s3QuotaGb} GB
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CLIENTS, CUSTOM DOMAINS & PER-APP ACTIVATION */}
        {tab === 'tenants' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Clients, Custom Domains &amp; Service Activation</h1>
              <p className="text-xs text-slate-400 mt-1">
                Provision isolated client workspaces and toggle Permit Vault or Drop Bridge independently (mirrored by Jenkins `sb1-tenant-provision`).
              </p>
            </div>

            <form onSubmit={provisionClient} className="card p-5 space-y-4">
              <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                <Plus className="w-4 h-4 text-purple-400" /> Provision New Isolated Client
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Client Name (e.g. Summit Haulers)" className="fc-input" required />
                <input value={newDomain} onChange={(e) => setNewDomain(e.target.value)} placeholder="Custom Domain (portal.summit.com)" className="fc-input" />
                <input type="email" value={newAdminEmail} onChange={(e) => setNewAdminEmail(e.target.value)} placeholder="Initial Org Admin Email" className="fc-input" />
                <input type="password" value={newAdminPassword} onChange={(e) => setNewAdminPassword(e.target.value)} placeholder="Initial Admin Password (10+)" className="fc-input" />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300">
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={enablePV} onChange={(e) => setEnablePV(e.target.checked)} />
                    Activate <strong className="text-emerald-400">Permit Vault</strong>
                  </label>
                  <label className="inline-flex items-center gap-2 cursor-pointer">
                    <input type="checkbox" checked={enableDB} onChange={(e) => setEnableDB(e.target.checked)} />
                    Activate <strong className="text-sky-400">Drop Bridge</strong>
                  </label>
                  <div className="inline-flex items-center gap-2">
                    <span>S3 Quota (GB):</span>
                    <input type="number" value={newQuota} onChange={(e) => setNewQuota(Number(e.target.value))} className="fc-input w-24" />
                  </div>
                </div>
                <button className="rounded-xl bg-gradient-to-r from-purple-600 to-blue-600 text-white px-5 py-2 text-xs font-semibold">
                  Provision Client Space
                </button>
              </div>
            </form>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {tenants.map((t) => (
                <div key={t.id} className="card p-5 space-y-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <div className="font-bold text-white">{t.name}</div>
                      <div className="text-xs font-mono text-sky-400 flex items-center gap-1 mt-0.5">
                        <Globe className="w-3.5 h-3.5" /> {t.portalDomain || `${t.slug}.stonebridgeone.local`}
                      </div>
                      <div className="text-[11px] font-mono text-slate-500">{t.s3Prefix} • Stack: {t.containerProject}</div>
                    </div>
                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-purple-500/20 text-purple-300 capitalize">
                      {t.serviceTier}
                    </span>
                  </div>

                  {/* LIVE PER-CLIENT APP ACTIVATION TOGGLES */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <button
                      onClick={() => toggleApp(t, 'permitVault', t.enablePermitVault)}
                      className={`p-3 rounded-xl border text-left transition ${
                        t.enablePermitVault
                          ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                          : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="w-4 h-4" /> Permit Vault
                        </span>
                        <span>{t.enablePermitVault ? 'ON' : 'OFF'}</span>
                      </div>
                      <div className="text-[10px] mt-1 opacity-80">Click to activate/deactivate</div>
                    </button>

                    <button
                      onClick={() => toggleApp(t, 'dropBridge', t.enableDropBridge)}
                      className={`p-3 rounded-xl border text-left transition ${
                        t.enableDropBridge
                          ? 'bg-sky-500/15 border-sky-500/40 text-sky-200'
                          : 'bg-white/5 border-white/10 text-slate-400 hover:border-white/25'
                      }`}
                    >
                      <div className="flex items-center justify-between text-xs font-bold">
                        <span className="inline-flex items-center gap-1.5">
                          <Route className="w-4 h-4" /> Drop Bridge
                        </span>
                        <span>{t.enableDropBridge ? 'ON' : 'OFF'}</span>
                      </div>
                      <div className="text-[10px] mt-1 opacity-80">Click to activate/deactivate</div>
                    </button>
                  </div>

                  <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-white/10">
                    <span className="inline-flex items-center gap-1">
                      <Cpu className="w-3.5 h-3.5 text-purple-400" /> {t.memoryLimitMb} MB • {t.cpuLimitMillicores}m
                    </span>
                    <div className="flex gap-2">
                      <button
                        onClick={() => controlApi.upgradeS3Quota(t.slug, t.s3QuotaGb + 100).then(loadAll)}
                        className="px-2.5 py-1 rounded-lg bg-sky-500/15 text-sky-300 hover:bg-sky-500/25 font-medium inline-flex items-center gap-1"
                      >
                        <HardDrive className="w-3 h-3" /> +100 GB S3
                      </button>
                      <button
                        onClick={() =>
                          controlApi
                            .scaleResources(t.slug, {
                              memoryLimitMb: t.memoryLimitMb + 1024,
                              cpuLimitMillicores: t.cpuLimitMillicores + 500,
                              serviceTier: 'dedicated',
                            })
                            .then(loadAll)
                        }
                        className="px-2.5 py-1 rounded-lg bg-purple-500/15 text-purple-300 hover:bg-purple-500/25 font-medium"
                      >
                        +1 GB RAM
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* TAB 3: JENKINS PIPELINES, GEOFENCE & IMMUTABLE AUDIT LOG */}
        {tab === 'jenkins' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white">Jenkins Service Activation &amp; Ops Audit</h1>
              <p className="text-xs text-slate-400 mt-1">
                All pipelines authenticate using HMAC-SHA256 (`X-SB-Timestamp` + `X-SB-Signature`) and deploy isolated per-client containers.
              </p>
            </div>

            <div className="card p-5 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Radio className="w-4 h-4 text-sky-400" /> Drop Bridge Geofence Tuning (Global Default)
                </h2>
                <button
                  onClick={saveGeofence}
                  className="rounded-xl bg-sky-500/20 border border-sky-500/30 text-sky-200 px-3.5 py-1.5 text-xs font-semibold"
                >
                  Apply Live
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div>
                  <label className="text-xs text-slate-400">Radius (mi)</label>
                  <input type="number" step="0.1" value={geoRadius} onChange={(e) => setGeoRadius(Number(e.target.value))} className="fc-input" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Dwell Wait (min)</label>
                  <input type="number" value={geoDwell} onChange={(e) => setGeoDwell(Number(e.target.value))} className="fc-input" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Checkout Debounce (min)</label>
                  <input type="number" value={geoDebounce} onChange={(e) => setGeoDebounce(Number(e.target.value))} className="fc-input" />
                </div>
                <div>
                  <label className="text-xs text-slate-400">Battery Mode</label>
                  <select value={geoBattery} onChange={(e) => setGeoBattery(e.target.value)} className="fc-input">
                    <option value="low_power">Low Power</option>
                    <option value="balanced">Balanced</option>
                    <option value="high_accuracy">High Accuracy</option>
                  </select>
                </div>
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
              <div className="card p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Terminal className="w-4 h-4 text-purple-400" /> Jenkins Pipelines (`infra/jenkins/`)
                </h2>
                {JENKINS_PIPELINES.map((j) => (
                  <div key={j.name} className="rounded-xl bg-white/5 border border-white/10 p-3">
                    <div className="font-mono text-xs font-semibold text-purple-300">{j.name}</div>
                    <div className="text-[11px] font-mono text-slate-500">{j.file}</div>
                    <div className="text-xs text-slate-300 mt-1">{j.desc}</div>
                  </div>
                ))}
              </div>

              <div className="card p-5 space-y-3">
                <h2 className="text-sm font-semibold text-white">Immutable Control Plane &amp; Jenkins Audit Log</h2>
                <div className="space-y-2 max-h-96 overflow-y-auto">
                  {events.length === 0 ? (
                    <div className="text-xs text-slate-400 text-center py-8">No ops events recorded yet.</div>
                  ) : (
                    events.map((ev) => (
                      <div key={ev.id} className="rounded-xl bg-white/5 p-3 text-xs flex items-center justify-between">
                        <div>
                          <span className="font-mono text-sky-300">{ev.action}</span> →{' '}
                          <span className="text-white font-semibold">{ev.target}</span>
                          <div className="text-[11px] text-slate-400">
                            via {ev.source} • {ev.triggeredBy}
                          </div>
                        </div>
                        <span className="text-[11px] text-slate-500">
                          {new Date(ev.createdAt).toLocaleTimeString()}
                        </span>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
