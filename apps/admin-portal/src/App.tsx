import React, { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Truck,
  FileText,
  Puzzle,
  Bell,
  Cloud,
  Search,
  Upload,
  Plus,
  ExternalLink,
  Trash2,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  CheckCircle2,
  Route,
  ServerCog,
  Building2,
  Sparkles,
} from 'lucide-react';
import { api, getActiveTenantSlug, setActiveTenantSlug } from './lib/api';
import { DynamicIcon } from './components/DynamicIcon';
import { ServicesIconsPage } from './pages/ServicesIconsPage';
import { RemindersPage } from './pages/RemindersPage';
import { TripsBolPage } from './pages/TripsBolPage';
import { OpsTenantsPage } from './pages/OpsTenantsPage';

type Tab = 'dashboard' | 'vehicles' | 'documents' | 'services' | 'reminders' | 'trips' | 'ops' | 'settings';

function ExpiryBadge({ status, days }: { status?: string; days?: number | null }) {
  if (status === 'expired')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-500/15 text-rose-300 border border-rose-500/20">
        <XCircle className="w-3 h-3" /> Expired ({Math.abs(days ?? 0)}d)
      </span>
    );
  if (status === 'critical')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-orange-500/15 text-orange-300 border border-orange-500/20">
        <AlertTriangle className="w-3 h-3" /> {days}d left
      </span>
    );
  if (status === 'expiring_soon')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-500/15 text-amber-300 border border-amber-500/20">
        {days}d left
      </span>
    );
  if (status === 'no_expiry')
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-white/10 text-slate-300">
        No Expiry
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-500/15 text-emerald-300 border border-emerald-500/20">
      <CheckCircle2 className="w-3 h-3" /> Valid
    </span>
  );
}

function DashboardView({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const [summary, setSummary] = useState<any>(null);
  const [acct, setAcct] = useState<any>(null);

  useEffect(() => {
    api.summary().then(setSummary).catch(() => {});
    api.accountingSummary().then(setAcct).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <div className="text-[11px] uppercase tracking-[0.2em] text-cyan-400 font-semibold flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5" /> Fleet Core Command Center
          </div>
          <h1 className="text-3xl font-bold text-white mt-1">Unified Fleet Operations</h1>
          <p className="text-sm text-slate-400 mt-1">
            Two core cloud services — <strong className="text-slate-200">Digital Permit Book</strong> & <strong className="text-slate-200">Trips, BOL & Pay</strong> — running across isolated multi-tenant S3 spaces.
          </p>
        </div>
      </div>

      {/* Bento KPIs */}
      <div className="grid grid-cols-2 xl:grid-cols-5 gap-4">
        <div className="card p-5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Total Fleet Units</div>
          <div className="text-3xl font-bold text-white mt-2 tabular-nums">{summary?.vehicles?.total ?? '—'}</div>
          <div className="text-xs text-emerald-400 mt-1">{summary?.vehicles?.active ?? 0} active on road</div>
        </div>
        <div className="card p-5">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Compliance Score</div>
          <div className="text-3xl font-bold bg-gradient-to-r from-blue-400 to-cyan-300 bg-clip-text text-transparent mt-2 tabular-nums">
            {summary ? `${summary.complianceRate}%` : '—'}
          </div>
          <div className="text-xs text-slate-400 mt-1">{summary?.documents?.total_docs ?? 0} active docs</div>
        </div>
        <div className="card p-5 cursor-pointer hover:border-amber-400/40 transition" onClick={() => onNavigate('documents')}>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Expiring (30d)</div>
          <div className="text-3xl font-bold text-amber-400 mt-2 tabular-nums">{summary?.documents?.expiring_30d ?? '—'}</div>
          <div className="text-xs text-rose-400 mt-1">{summary?.documents?.expired ?? 0} expired</div>
        </div>
        <div className="card p-5 cursor-pointer hover:border-cyan-400/40 transition" onClick={() => onNavigate('trips')}>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Trip Revenue</div>
          <div className="text-3xl font-bold text-emerald-400 mt-2 tabular-nums">
            ${Number(acct?.totalRevenue || 0).toLocaleString()}
          </div>
          <div className="text-xs text-slate-400 mt-1">{acct?.totalTrips ?? 0} loads • +{acct?.totalBonusMiles ?? 0} bonus mi</div>
        </div>
        <div className="card p-5 cursor-pointer hover:border-purple-400/40 transition col-span-2 xl:col-span-1" onClick={() => onNavigate('services')}>
          <div className="text-[11px] uppercase tracking-wider text-slate-400">App Services</div>
          <div className="text-3xl font-bold text-white mt-2 tabular-nums">{summary?.modules?.mobile_modules ?? '—'}</div>
          <div className="text-xs text-slate-400 mt-1">{summary?.alerts?.open_alerts ?? 0} open alert(s)</div>
        </div>
      </div>

      {/* Two Main Service Hubs */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        <button
          onClick={() => onNavigate('documents')}
          className="card p-6 text-left group hover:border-blue-400/50 transition relative overflow-hidden"
        >
          <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-blue-600/15 blur-2xl group-hover:bg-blue-500/25 transition" />
          <div className="inline-flex items-center gap-2 text-[11px] uppercase tracking-widest text-blue-400 font-semibold">
            Main Service 1
          </div>
          <div className="text-xl font-bold text-white mt-1.5">Digital Permit Book & Compliance</div>
          <p className="text-sm text-slate-400 mt-2">
            Manage 1,000+ trucks, upload permits/insurance to isolated S3 spaces, configure dynamic icons & required flags, and automate 60/30/14/7/1-day expiration reminders.
          </p>
          <div className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-cyan-400">
            Open Permit Vault →
          </div>
        </button>

        <button
          onClick={() => onNavigate('trips')}
          className="card p-6 text-left group hover:border-cyan-400/50 transition relative overflow-hidden"
        >
          <div className="absolute -right-10 -top-10 w-40 h-40 rounded-full bg-cyan-500/15 blur-2xl group-hover:bg-cyan-400/25 transition" />
          <div className="inline-flex items-center gap-2 text-[11px] uppercase tracking-widest text-cyan-400 font-semibold">
            Main Service 2
          </div>
          <div className="text-xl font-bold text-white mt-1.5">Trips, BOL Scanner & Accounting</div>
          <p className="text-sm text-slate-400 mt-2">
            Dispatch loads with Google Maps routing, pay per mile + bonus miles or % of load, battery-smart 0.5mi / 5min auto check-in/out, scanned BOLs, and CSV accounting settlements.
          </p>
          <div className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-cyan-400">
            Open Trips & BOL →
          </div>
        </button>
      </div>

      {/* Ops Card */}
      <button onClick={() => onNavigate('ops')} className="card p-5 w-full text-left flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:border-purple-400/40 transition">
        <div className="flex items-center gap-4">
          <div className="w-11 h-11 rounded-xl bg-gradient-to-br from-purple-600 to-blue-600 flex items-center justify-center text-white">
            <ServerCog className="w-5 h-5" />
          </div>
          <div>
            <div className="font-semibold text-white">Multi-Tenant Fleets, S3 Quota Upgrades & Jenkins Jobs</div>
            <div className="text-xs text-slate-400">
              Separate clients in their own S3 prefixes, scale RAM/CPU/RDS, and reconfigure geofence wait times live via Jenkins.
            </div>
          </div>
        </div>
        <span className="text-xs font-semibold text-cyan-400 shrink-0">Open Ops Plane →</span>
      </button>
    </div>
  );
}

function VehiclesView() {
  const [data, setData] = useState<any>({ items: [], total: 0, page: 1, totalPages: 1 });
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(1);
  const [newUnit, setNewUnit] = useState('');

  async function load(p = page) {
    const res = await api.vehicles({ search, status, page: p, pageSize: 25 });
    setData(res);
  }

  useEffect(() => {
    load(page).catch(() => {});
  }, [search, status, page]);

  async function addQuickTruck(e: React.FormEvent) {
    e.preventDefault();
    if (!newUnit.trim()) return;
    await api.createVehicle({ unitNumber: newUnit.trim(), vehicleType: 'tractor', status: 'active' });
    setNewUnit('');
    await load(1);
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-white">Fleet Vehicles ({data.total})</h1>
          <p className="text-sm text-slate-400 mt-1">Searchable directory built for 1,000+ trucks, trailers, and power units.</p>
        </div>
        <form onSubmit={addQuickTruck} className="flex gap-2">
          <input value={newUnit} onChange={(e) => setNewUnit(e.target.value)} placeholder="New Unit # (e.g. 2001)" className="fc-input w-48" />
          <button className="inline-flex items-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 text-white px-4 py-2 text-sm font-semibold shrink-0">
            <Plus className="w-4 h-4" /> Add Unit
          </button>
        </form>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} placeholder="Search by truck number, VIN, or plate..." className="fc-input pl-9" />
        </div>
        <select value={status} onChange={(e) => { setStatus(e.target.value); setPage(1); }} className="fc-input sm:w-44">
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="maintenance">Maintenance</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="text-left px-4 py-3">Unit #</th>
              <th className="text-left px-4 py-3">Truck</th>
              <th className="text-left px-4 py-3">VIN</th>
              <th className="text-left px-4 py-3">Plate</th>
              <th className="text-left px-4 py-3">Terminal</th>
              <th className="text-left px-4 py-3">Docs</th>
              <th className="text-left px-4 py-3">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {data.items.map((v: any) => (
              <tr key={v.id} className="hover:bg-white/5">
                <td className="px-4 py-3 font-semibold text-white">#{v.unitNumber}</td>
                <td className="px-4 py-3 text-slate-300">{v.modelYear} {v.make} {v.model}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-400">{v.vin || '—'}</td>
                <td className="px-4 py-3 text-slate-300">{v.plateState} {v.plateNumber}</td>
                <td className="px-4 py-3 text-slate-400">{v.terminal || '—'}</td>
                <td className="px-4 py-3">
                  <span className="text-xs font-medium text-slate-200">{v.documentCount}</span>
                  {v.expiredCount > 0 && (
                    <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">{v.expiredCount} exp</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${v.status === 'active' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-slate-300'}`}>
                    {v.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400">
        <span>Page {data.page} of {data.totalPages}</span>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 disabled:opacity-40">Previous</button>
          <button disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border border-white/10 bg-white/5 disabled:opacity-40">Next</button>
        </div>
      </div>
    </div>
  );
}

function DocumentsView() {
  const [docs, setDocs] = useState<any[]>([]);
  const [modules, setModules] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState('');
  const [uploading, setUploading] = useState(false);

  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  const [file, setFile] = useState<File | null>(null);

  async function load() {
    const [dRes, mRes, vRes] = await Promise.all([
      api.documents({ search, expiry }),
      api.modules(),
      api.vehicles({ pageSize: 100 }),
    ]);
    setDocs(dRes.items || []);
    setModules(mRes.items || []);
    if (!moduleId && mRes.items?.length) setModuleId(mRes.items[0].id);
    setVehicles(vRes.items || []);
  }

  useEffect(() => {
    load().catch(() => {});
  }, [search, expiry]);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !moduleId) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', title || file.name);
      fd.append('serviceModuleId', moduleId);
      if (vehicleId) fd.append('vehicleId', vehicleId);
      if (expirationDate) fd.append('expirationDate', expirationDate);
      await api.uploadDocument(fd);
      setTitle('');
      setFile(null);
      setExpirationDate('');
      await load();
    } finally {
      setUploading(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Document & Permit Vault</h1>
        <p className="text-sm text-slate-400 mt-1">Encrypted inside your client&apos;s isolated Amazon S3 prefix and cached offline on driver devices.</p>
      </div>

      <form onSubmit={handleUpload} className="card p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs text-slate-400 mb-1">Document Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="IRP Cab Card 2026" className="fc-input" />
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">Service Type</label>
          <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className="fc-input">
            {modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">Truck (or Fleet)</label>
          <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="fc-input">
            <option value="">Fleet-Wide</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>Unit #{v.unitNumber}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs text-slate-400 mb-1">Expiration Date</label>
          <input type="date" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="fc-input" />
        </div>
        <div className="flex flex-col gap-1.5">
          <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] || null)} className="text-xs text-slate-400" required />
          <button disabled={uploading} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 text-white px-3 py-2 text-sm font-semibold disabled:opacity-50">
            <Upload className="w-4 h-4" /> {uploading ? 'Uploading...' : 'Upload'}
          </button>
        </div>
      </form>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, document #, or unit #..." className="fc-input pl-9" />
        </div>
        <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className="fc-input sm:w-52">
          <option value="">All Expiration States</option>
          <option value="expired">Expired</option>
          <option value="expiring_7">Expiring in 7 days</option>
          <option value="expiring_30">Expiring in 30 days</option>
          <option value="valid">Valid</option>
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
            <tr>
              <th className="text-left px-4 py-3">Service</th>
              <th className="text-left px-4 py-3">Title</th>
              <th className="text-left px-4 py-3">Unit</th>
              <th className="text-left px-4 py-3">Expires</th>
              <th className="text-left px-4 py-3">Status</th>
              <th className="text-right px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-white/5">
            {docs.map((d) => (
              <tr key={d.id} className="hover:bg-white/5">
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-200">
                    <span className="w-6 h-6 rounded-md text-white flex items-center justify-center" style={{ backgroundColor: d.serviceModuleColor || '#2563EB' }}>
                      <DynamicIcon iconKey={d.serviceModuleIconKey || 'file-text'} className="w-3.5 h-3.5" />
                    </span>
                    {d.serviceModuleName}
                  </span>
                </td>
                <td className="px-4 py-3 font-medium text-white">{d.title}</td>
                <td className="px-4 py-3 text-slate-300">{d.unitNumber ? `#${d.unitNumber}` : 'Fleet-Wide'}</td>
                <td className="px-4 py-3 text-slate-400">{d.expirationDate || '—'}</td>
                <td className="px-4 py-3"><ExpiryBadge status={d.expiryStatus} days={d.daysUntilExpiry} /></td>
                <td className="px-4 py-3 text-right space-x-1">
                  {d.downloadUrl && (
                    <a href={d.downloadUrl} target="_blank" rel="noreferrer" className="inline-flex p-1.5 rounded-lg hover:bg-white/10 text-cyan-400">
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                  <button onClick={() => api.deleteDocument(d.id).then(load)} className="inline-flex p-1.5 rounded-lg hover:bg-rose-500/15 text-slate-500 hover:text-rose-400">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function SettingsView() {
  const [health, setHealth] = useState<any>(null);
  const [auth, setAuth] = useState<any>(null);

  useEffect(() => {
    api.health().then(setHealth).catch(() => {});
    api.authProviders().then(setAuth).catch(() => {});
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-white">Cloud Services & SSO Health</h1>
        <p className="text-sm text-slate-400 mt-1">Real-time status across all microservices and AWS Cognito / OIDC providers.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {health?.services &&
          Object.entries(health.services).map(([name, info]: [string, any]) => (
            <div key={name} className="card p-4 flex items-center justify-between">
              <div>
                <div className="font-semibold text-sm text-white capitalize">{name}-service</div>
                <div className="text-xs text-slate-400 font-mono">{info.url}</div>
              </div>
              <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${info.status === 'up' ? 'bg-emerald-500/15 text-emerald-300' : 'bg-rose-500/15 text-rose-300'}`}>
                {info.status}
              </span>
            </div>
          ))}
      </div>

      <div className="card p-6 space-y-3">
        <h2 className="font-semibold text-white flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-cyan-400" />
          SSO Identity Providers (Amazon Cognito / OIDC)
        </h2>
        <div className="text-xs text-slate-400">Auth Mode: <strong className="text-cyan-300 uppercase">{auth?.mode || 'dev'}</strong></div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(auth?.providers || []).map((p: any) => (
            <div key={p.id} className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="font-medium text-sm text-white">{p.label}</div>
              <div className="text-xs mt-1 text-emerald-400">{p.enabled ? 'Enabled' : 'Not configured'}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const NAV_ITEMS: { id: Tab; label: string; group: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Command Center', group: 'core', icon: LayoutDashboard },
  { id: 'vehicles', label: 'Fleet (1,000+)', group: 'permit', icon: Truck },
  { id: 'documents', label: 'Permit Vault', group: 'permit', icon: FileText },
  { id: 'services', label: 'Services & Icons', group: 'permit', icon: Puzzle },
  { id: 'reminders', label: 'Expiry Alerts', group: 'permit', icon: Bell },
  { id: 'trips', label: 'Trips, BOL & Pay', group: 'tms', icon: Route },
  { id: 'ops', label: 'Tenants, S3 & Jenkins', group: 'ops', icon: ServerCog },
  { id: 'settings', label: 'Cloud & SSO', group: 'ops', icon: Cloud },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('dashboard');
  const [tenants, setTenants] = useState<any[]>([]);
  const [activeTenant, setActiveTenant] = useState<string>(getActiveTenantSlug());

  function refreshTenants() {
    api.tenants().then((res) => {
      const list = res.items || [];
      setTenants(list);
      if (!activeTenant && list[0]) {
        setActiveTenant(list[0].slug);
        setActiveTenantSlug(list[0].slug);
      }
    }).catch(() => {});
  }

  useEffect(() => {
    refreshTenants();
  }, []);

  function switchTenant(slug: string) {
    setActiveTenant(slug);
    setActiveTenantSlug(slug);
  }

  return (
    <div className="min-h-screen flex">
      <aside className="w-68 bg-[#060A13]/95 border-r border-white/10 text-slate-200 hidden md:flex flex-col p-4 shrink-0">
        <div className="flex items-center gap-3 px-2 py-3 mb-4">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-400 flex items-center justify-center font-black text-white shadow-lg shadow-cyan-500/25">
            FC
          </div>
          <div>
            <div className="font-bold text-white leading-tight tracking-tight">Fleet Core</div>
            <div className="text-[10px] uppercase tracking-[0.18em] text-cyan-400">V2 Cloud OS</div>
          </div>
        </div>

        {/* Multi-Tenant Fleet Switcher */}
        <div className="rounded-xl bg-white/5 border border-white/10 p-2.5 mb-4">
          <div className="text-[10px] uppercase tracking-wider text-slate-400 flex items-center gap-1 mb-1">
            <Building2 className="w-3 h-3 text-cyan-400" /> Active Client Fleet
          </div>
          <select
            value={activeTenant}
            onChange={(e) => switchTenant(e.target.value)}
            className="w-full bg-transparent text-xs font-semibold text-white focus:outline-none cursor-pointer"
          >
            {tenants.map((t) => (
              <option key={t.id} value={t.slug} className="bg-[#0E1525] text-white">
                {t.name}
              </option>
            ))}
            {tenants.length === 0 && <option className="bg-[#0E1525]">Fleet Core Express</option>}
          </select>
        </div>

        <nav className="space-y-1 flex-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                tab === id
                  ? 'bg-gradient-to-r from-blue-600/90 to-cyan-600/80 text-white shadow-lg shadow-blue-600/20'
                  : 'text-slate-400 hover:bg-white/5 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </nav>

        <div className="rounded-xl bg-white/5 border border-white/10 p-3 text-[11px] text-slate-400">
          <div className="flex items-center gap-1.5 text-emerald-400 font-medium">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" /> Cloud Stack Online
          </div>
          <div className="mt-1">S3 Prefixes • Jenkins • Geofence</div>
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-8 max-w-[1440px] mx-auto w-full">
        {tab === 'dashboard' && <DashboardView onNavigate={setTab} />}
        {tab === 'vehicles' && <VehiclesView />}
        {tab === 'documents' && <DocumentsView />}
        {tab === 'services' && <ServicesIconsPage />}
        {tab === 'reminders' && <RemindersPage />}
        {tab === 'trips' && <TripsBolPage tenantKey={activeTenant} />}
        {tab === 'ops' && <OpsTenantsPage onTenantsChanged={refreshTenants} />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}
