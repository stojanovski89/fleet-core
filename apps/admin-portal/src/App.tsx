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
} from 'lucide-react';
import { api } from './lib/api';
import { DynamicIcon } from './components/DynamicIcon';
import { ServicesIconsPage } from './pages/ServicesIconsPage';
import { RemindersPage } from './pages/RemindersPage';

type Tab = 'dashboard' | 'vehicles' | 'documents' | 'services' | 'reminders' | 'settings';

function ExpiryBadge({ status, days }: { status?: string; days?: number | null }) {
  if (status === 'expired')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-rose-50 text-rose-700">
        <XCircle className="w-3 h-3" /> Expired ({Math.abs(days ?? 0)}d ago)
      </span>
    );
  if (status === 'critical')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-orange-50 text-orange-700">
        <AlertTriangle className="w-3 h-3" /> {days}d left
      </span>
    );
  if (status === 'expiring_soon')
    return (
      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-amber-50 text-amber-700">
        {days}d left
      </span>
    );
  if (status === 'no_expiry')
    return (
      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-600">
        No Expiry
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-emerald-50 text-emerald-700">
      <CheckCircle2 className="w-3 h-3" /> Valid
    </span>
  );
}

function DashboardView({ onNavigate }: { onNavigate: (t: Tab) => void }) {
  const [summary, setSummary] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    api.summary().then(setSummary).catch((e) => setErr(e.message));
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Fleet Compliance Overview</h1>
        <p className="text-sm text-slate-500 mt-1">
          Real-time status across your cloud-synced commercial fleet and digital permit vault.
        </p>
      </div>
      {err && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 text-amber-800 px-4 py-3 text-sm">
          Backend API unreachable ({err}). Start services with <code className="font-mono">docker compose up --build</code> and run <code className="font-mono">npm run seed</code>.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="card p-5">
          <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Total Fleet Units</div>
          <div className="text-3xl font-bold text-slate-900 mt-2">{summary?.vehicles?.total ?? '—'}</div>
          <div className="text-xs text-emerald-600 mt-1">{summary?.vehicles?.active ?? 0} active on road</div>
        </div>
        <div className="card p-5">
          <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Compliance Score</div>
          <div className="text-3xl font-bold text-blue-600 mt-2">
            {summary ? `${summary.complianceRate}%` : '—'}
          </div>
          <div className="text-xs text-slate-500 mt-1">{summary?.documents?.total_docs ?? 0} active documents</div>
        </div>
        <div className="card p-5 cursor-pointer hover:border-amber-300" onClick={() => onNavigate('documents')}>
          <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Expiring (30 Days)</div>
          <div className="text-3xl font-bold text-amber-600 mt-2">{summary?.documents?.expiring_30d ?? '—'}</div>
          <div className="text-xs text-rose-600 mt-1">{summary?.documents?.expired ?? 0} already expired</div>
        </div>
        <div className="card p-5 cursor-pointer hover:border-blue-300" onClick={() => onNavigate('services')}>
          <div className="text-xs font-medium text-slate-500 uppercase tracking-wide">Active App Services</div>
          <div className="text-3xl font-bold text-slate-900 mt-2">{summary?.modules?.mobile_modules ?? '—'}</div>
          <div className="text-xs text-slate-500 mt-1">{summary?.alerts?.open_alerts ?? 0} open reminder alert(s)</div>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <button onClick={() => onNavigate('documents')} className="card p-5 text-left hover:border-blue-400 transition">
          <Upload className="w-6 h-6 text-blue-600 mb-3" />
          <div className="font-semibold text-slate-900">Upload Permits & Insurance</div>
          <p className="text-xs text-slate-500 mt-1">Store PDFs/scans in Amazon S3 with SHA-256 verification for offline Android sync.</p>
        </button>
        <button onClick={() => onNavigate('services')} className="card p-5 text-left hover:border-blue-400 transition">
          <Puzzle className="w-6 h-6 text-indigo-600 mb-3" />
          <div className="font-semibold text-slate-900">Add Services & Custom Icons</div>
          <p className="text-xs text-slate-500 mt-1">Dynamically configure new options, colors, and uploaded SVG/PNG icons for drivers.</p>
        </button>
        <button onClick={() => onNavigate('reminders')} className="card p-5 text-left hover:border-blue-400 transition">
          <Bell className="w-6 h-6 text-amber-600 mb-3" />
          <div className="font-semibold text-slate-900">Manage Expiration Alerts</div>
          <p className="text-xs text-slate-500 mt-1">Automated 60 / 30 / 14 / 7 / 1 / 0 day reminders via Amazon SES and in-app feed.</p>
        </button>
      </div>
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
          <h1 className="text-2xl font-bold text-slate-900">Fleet Vehicles ({data.total})</h1>
          <p className="text-sm text-slate-500 mt-1">Searchable directory built for 1,000+ trucks, trailers, and power units.</p>
        </div>
        <form onSubmit={addQuickTruck} className="flex gap-2">
          <input
            value={newUnit}
            onChange={(e) => setNewUnit(e.target.value)}
            placeholder="New Unit # (e.g. 2001)"
            className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
          />
          <button className="inline-flex items-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2 text-sm font-medium">
            <Plus className="w-4 h-4" /> Add Unit
          </button>
        </form>
      </div>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setPage(1);
            }}
            placeholder="Search by truck number, VIN, or plate..."
            className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-sm bg-white"
          />
        </div>
        <select
          value={status}
          onChange={(e) => {
            setStatus(e.target.value);
            setPage(1);
          }}
          className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
        >
          <option value="">All Statuses</option>
          <option value="active">Active</option>
          <option value="maintenance">Maintenance</option>
          <option value="inactive">Inactive</option>
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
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
          <tbody className="divide-y divide-slate-100">
            {data.items.map((v: any) => (
              <tr key={v.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3 font-semibold text-slate-900">#{v.unitNumber}</td>
                <td className="px-4 py-3 text-slate-700">{v.modelYear} {v.make} {v.model}</td>
                <td className="px-4 py-3 font-mono text-xs text-slate-500">{v.vin || '—'}</td>
                <td className="px-4 py-3 text-slate-600">{v.plateState} {v.plateNumber}</td>
                <td className="px-4 py-3 text-slate-600">{v.terminal || '—'}</td>
                <td className="px-4 py-3">
                  <span className="text-xs font-medium text-slate-700">{v.documentCount}</span>
                  {v.expiredCount > 0 && (
                    <span className="ml-2 text-[11px] px-1.5 py-0.5 rounded bg-rose-50 text-rose-700">{v.expiredCount} exp</span>
                  )}
                </td>
                <td className="px-4 py-3">
                  <span className={`text-xs px-2 py-0.5 rounded-full capitalize ${
                    v.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-600'
                  }`}>
                    {v.status}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="flex items-center justify-between text-xs text-slate-500">
        <span>Page {data.page} of {data.totalPages}</span>
        <div className="flex gap-2">
          <button disabled={page <= 1} onClick={() => setPage((p) => p - 1)} className="px-3 py-1.5 rounded-lg border bg-white disabled:opacity-40">Previous</button>
          <button disabled={page >= data.totalPages} onClick={() => setPage((p) => p + 1)} className="px-3 py-1.5 rounded-lg border bg-white disabled:opacity-40">Next</button>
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
        <h1 className="text-2xl font-bold text-slate-900">Document & Permit Vault</h1>
        <p className="text-sm text-slate-500 mt-1">Stored encrypted in Amazon S3 (local MinIO) and cached offline on driver devices.</p>
      </div>

      <form onSubmit={handleUpload} className="card p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
        <div className="md:col-span-2">
          <label className="block text-xs font-medium text-slate-600 mb-1">Document Title</label>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="IRP Cab Card 2026" className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Service Type</label>
          <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white">
            {modules.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Truck (or Fleet)</label>
          <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white">
            <option value="">Fleet-Wide</option>
            {vehicles.map((v) => <option key={v.id} value={v.id}>Unit #{v.unitNumber}</option>)}
          </select>
        </div>
        <div>
          <label className="block text-xs font-medium text-slate-600 mb-1">Expiration Date</label>
          <input type="date" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm" />
        </div>
        <div className="flex flex-col gap-1.5">
          <input type="file" accept=".pdf,.png,.jpg,.jpeg" onChange={(e) => setFile(e.target.files?.[0] || null)} className="text-xs" required />
          <button disabled={uploading} className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-3 py-2 text-sm font-medium disabled:opacity-50">
            <Upload className="w-4 h-4" /> {uploading ? 'Uploading...' : 'Upload'}
          </button>
        </div>
      </form>

      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search title, document #, or unit #..." className="w-full rounded-xl border border-slate-200 pl-9 pr-3 py-2 text-sm bg-white" />
        </div>
        <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className="rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white">
          <option value="">All Expiration States</option>
          <option value="expired">Expired</option>
          <option value="expiring_7">Expiring in 7 days</option>
          <option value="expiring_30">Expiring in 30 days</option>
          <option value="valid">Valid</option>
        </select>
      </div>

      <div className="card overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 border-b border-slate-200 text-xs uppercase text-slate-500">
            <tr>
              <th className="text-left px-4 py-3">Service</th>
              <th className="text-left px-4 py-3">Title</th>
              <th className="text-left px-4 py-3">Unit</th>
              <th className="text-left px-4 py-3">Expires</th>
              <th className="text-left px-4 py-3">Status</th>
              <th className="text-right px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {docs.map((d) => (
              <tr key={d.id} className="hover:bg-slate-50/70">
                <td className="px-4 py-3">
                  <span className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                    <span className="w-6 h-6 rounded-md text-white flex items-center justify-center" style={{ backgroundColor: d.serviceModuleColor || '#2563EB' }}>
                      <DynamicIcon iconKey={d.serviceModuleIconKey || 'file-text'} className="w-3.5 h-3.5" />
                    </span>
                    {d.serviceModuleName}
                  </span>
                </td>
                <td className="px-4 py-3 font-medium text-slate-900">{d.title}</td>
                <td className="px-4 py-3 text-slate-600">{d.unitNumber ? `#${d.unitNumber}` : 'Fleet-Wide'}</td>
                <td className="px-4 py-3 text-slate-600">{d.expirationDate || '—'}</td>
                <td className="px-4 py-3"><ExpiryBadge status={d.expiryStatus} days={d.daysUntilExpiry} /></td>
                <td className="px-4 py-3 text-right space-x-1">
                  {d.downloadUrl && (
                    <a href={d.downloadUrl} target="_blank" rel="noreferrer" className="inline-flex p-1.5 rounded-lg hover:bg-slate-100 text-blue-600">
                      <ExternalLink className="w-4 h-4" />
                    </a>
                  )}
                  <button onClick={() => api.deleteDocument(d.id).then(load)} className="inline-flex p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600">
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
        <h1 className="text-2xl font-bold text-slate-900">Cloud Services & SSO Settings</h1>
        <p className="text-sm text-slate-500 mt-1">Monitor all Fleet Core microservices and Amazon Web Services (S3, RDS, Cognito, SES) integrations.</p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {health?.services &&
          Object.entries(health.services).map(([name, info]: [string, any]) => (
            <div key={name} className="card p-4 flex items-center justify-between">
              <div>
                <div className="font-semibold text-sm text-slate-900 capitalize">{name}-service</div>
                <div className="text-xs text-slate-500">{info.url}</div>
              </div>
              <span className={`text-xs px-2.5 py-0.5 rounded-full font-medium ${
                info.status === 'up' ? 'bg-emerald-50 text-emerald-700' : 'bg-rose-50 text-rose-700'
              }`}>
                {info.status}
              </span>
            </div>
          ))}
      </div>

      <div className="card p-6 space-y-3">
        <h2 className="font-semibold text-slate-900 flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          SSO Identity Providers (Amazon Cognito / OIDC)
        </h2>
        <div className="text-xs text-slate-500">Auth Mode: <strong className="text-slate-800 uppercase">{auth?.mode || 'dev'}</strong></div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
          {(auth?.providers || []).map((p: any) => (
            <div key={p.id} className="rounded-xl border border-slate-200 p-4">
              <div className="font-medium text-sm text-slate-900">{p.label}</div>
              <div className="text-xs mt-1 text-emerald-600">{p.enabled ? 'Enabled' : 'Not configured'}</div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

const NAV_ITEMS: { id: Tab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
  { id: 'dashboard', label: 'Overview', icon: LayoutDashboard },
  { id: 'vehicles', label: 'Fleet (1,000+)', icon: Truck },
  { id: 'documents', label: 'Permit Vault', icon: FileText },
  { id: 'services', label: 'Services & Icons', icon: Puzzle },
  { id: 'reminders', label: 'Reminders', icon: Bell },
  { id: 'settings', label: 'Cloud & SSO', icon: Cloud },
];

export default function App() {
  const [tab, setTab] = useState<Tab>('dashboard');

  return (
    <div className="min-h-screen flex">
      <aside className="w-64 bg-navy-900 text-slate-200 hidden md:flex flex-col p-4 shrink-0">
        <div className="flex items-center gap-2.5 px-2 py-3 mb-4">
          <div className="w-9 h-9 rounded-xl bg-blue-600 flex items-center justify-center font-bold text-white shadow-lg shadow-blue-600/30">
            FC
          </div>
          <div>
            <div className="font-bold text-white leading-tight">Fleet Core</div>
            <div className="text-[11px] text-slate-400">Cloud Permit Platform</div>
          </div>
        </div>
        <nav className="space-y-1 flex-1">
          {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition ${
                tab === id
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-300 hover:bg-navy-800 hover:text-white'
              }`}
            >
              <Icon className="w-4 h-4" />
              {label}
            </button>
          ))}
        </nav>
        <div className="rounded-xl bg-navy-800 p-3 text-xs text-slate-400">
          <div className="text-slate-200 font-medium">AWS-Ready Stack</div>
          <div className="mt-0.5">S3 • RDS • Cognito • SES</div>
        </div>
      </aside>

      <main className="flex-1 p-5 sm:p-8 max-w-[1400px] mx-auto w-full">
        {tab === 'dashboard' && <DashboardView onNavigate={setTab} />}
        {tab === 'vehicles' && <VehiclesView />}
        {tab === 'documents' && <DocumentsView />}
        {tab === 'services' && <ServicesIconsPage />}
        {tab === 'reminders' && <RemindersPage />}
        {tab === 'settings' && <SettingsView />}
      </main>
    </div>
  );
}
