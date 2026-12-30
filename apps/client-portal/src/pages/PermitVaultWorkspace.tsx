import React, { useEffect, useState } from 'react';
import {
  ShieldCheck,
  Truck,
  FileText,
  Bell,
  Upload,
  Plus,
  Search,
  ExternalLink,
  Trash2,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  QrCode,
  FileWarning,
  RefreshCw,
} from 'lucide-react';
import { clientApi } from '../lib/api';

type SubTab = 'documents' | 'vehicles' | 'roadside' | 'alerts';

export function PermitVaultWorkspace({ userRole }: { userRole: string }) {
  const [subTab, setSubTab] = useState<SubTab>('documents');
  const [summary, setSummary] = useState<any>(null);
  const [docs, setDocs] = useState<any[]>([]);
  const [modules, setModules] = useState<any[]>([]);
  const [vehicles, setVehicles] = useState<any[]>([]);
  const [alerts, setAlerts] = useState<any[]>([]);
  const [search, setSearch] = useState('');
  const [expiry, setExpiry] = useState('');

  // Upload form
  const [title, setTitle] = useState('');
  const [moduleId, setModuleId] = useState('');
  const [vehicleId, setVehicleId] = useState('');
  const [expirationDate, setExpirationDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);

  // Add unit
  const [newUnit, setNewUnit] = useState('');

  // Roadside Verification Pass
  const [passUnit, setPassUnit] = useState('1001');
  const [passPin, setPassPin] = useState('4829');
  const [generatedPass, setGeneratedPass] = useState<any>(null);
  const [verifyCode, setVerifyCode] = useState('');
  const [verifyPin, setVerifyPin] = useState('');
  const [verifyResult, setVerifyResult] = useState<any>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const canWrite = ['super_admin', 'tenant_admin', 'fleet_manager', 'compliance_officer'].includes(userRole);

  async function loadAll() {
    const [sumRes, docRes, modRes, vehRes, alertRes] = await Promise.all([
      clientApi.fleetSummary().catch(() => null),
      clientApi.documents({ search, expiry }).catch(() => ({ items: [] })),
      clientApi.modules().catch(() => ({ items: [] })),
      clientApi.vehicles({ pageSize: 100 }).catch(() => ({ items: [] })),
      clientApi.alerts().catch(() => ({ items: [] })),
    ]);
    setSummary(sumRes);
    setDocs(docRes.items || []);
    setModules(modRes.items || []);
    if (!moduleId && modRes.items?.length) setModuleId(modRes.items[0].id);
    setVehicles(vehRes.items || []);
    setAlerts(alertRes.items || []);
  }

  useEffect(() => {
    loadAll();
  }, [search, expiry]);

  async function handleUpload(e: React.FormEvent) {
    e.preventDefault();
    if (!file || !moduleId) return;
    setUploading(true);
    setNotice(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('title', title || file.name);
      fd.append('serviceModuleId', moduleId);
      if (vehicleId) fd.append('vehicleId', vehicleId);
      if (expirationDate) fd.append('expirationDate', expirationDate);
      const res = await clientApi.uploadDocument(fd);
      setTitle('');
      setFile(null);
      setExpirationDate('');
      if (res.document?.paperRequired) {
        setNotice(`Uploaded & signed! 49 CFR § 390.32 Alert: ${res.document.paperRequirementReason}`);
      } else {
        setNotice('Document validated (magic-bytes), SHA-256 signed, and stored in your isolated S3 vault.');
      }
      await loadAll();
    } catch (err: any) {
      setNotice(`Upload rejected: ${err.message}`);
    } finally {
      setUploading(false);
    }
  }

  async function addVehicle(e: React.FormEvent) {
    e.preventDefault();
    if (!newUnit.trim()) return;
    await clientApi.createVehicle({ unitNumber: newUnit.trim(), vehicleType: 'tractor', status: 'active' });
    setNewUnit('');
    await loadAll();
  }

  async function createPass(e: React.FormEvent) {
    e.preventDefault();
    const res = await clientApi.createRoadsidePass({ unitNumber: passUnit, pin: passPin, ttlMinutes: 60 });
    setGeneratedPass(res.pass);
    setVerifyCode(res.pass.passCode);
    setVerifyPin(passPin);
  }

  async function verifyPass(e: React.FormEvent) {
    e.preventDefault();
    try {
      const res = await clientApi.verifyRoadsidePass({ passCode: verifyCode, pin: verifyPin });
      setVerifyResult(res);
    } catch (err: any) {
      setVerifyResult({ error: err.message });
    }
  }

  return (
    <div className="space-y-6">
      {/* Header + KPI Strip */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.2em] text-emerald-400 font-semibold flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" /> stoneBridgeOne App 1
          </div>
          <h1 className="text-2xl font-bold text-white mt-0.5">Permit Vault</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Tenant-isolated regulatory vault with 49 CFR § 390.32 Paper-Required Guardrails &amp; Tamper-Evident Roadside Verification Passes.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {(
            [
              ['documents', 'Documents & Guardrails', FileText],
              ['vehicles', `Vehicles (${summary?.vehicles?.total ?? vehicles.length})`, Truck],
              ['roadside', 'Roadside Verification Pass', QrCode],
              ['alerts', `Expiry Alerts (${summary?.alerts?.open_alerts ?? 0})`, Bell],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              onClick={() => setSubTab(id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                subTab === id
                  ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                  : 'bg-white/5 text-slate-400 hover:text-white border border-white/10'
              }`}
            >
              <Icon className="w-3.5 h-3.5" /> {label}
            </button>
          ))}
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
        <div className="card p-4">
          <div className="text-[11px] uppercase text-slate-400">Compliance Score</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1">{summary ? `${summary.complianceRate}%` : '—'}</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase text-slate-400">Active Documents</div>
          <div className="text-2xl font-bold text-white mt-1">{summary?.documents?.total_docs ?? docs.length}</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase text-slate-400">Expired / Expiring 30d</div>
          <div className="text-2xl font-bold text-amber-400 mt-1">
            {summary?.documents?.expired ?? 0} / {summary?.documents?.expiring_30d ?? 0}
          </div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase text-slate-400">Paper-In-Cab Flagged</div>
          <div className="text-2xl font-bold text-orange-400 mt-1">{summary?.documents?.paper_required_count ?? 0}</div>
        </div>
      </div>

      {notice && (
        <div className="rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-200 px-4 py-3 text-xs">
          {notice}
        </div>
      )}

      {/* SUBTAB 1: Documents */}
      {subTab === 'documents' && (
        <div className="space-y-5">
          {canWrite && (
            <form onSubmit={handleUpload} className="card p-5 grid grid-cols-1 md:grid-cols-6 gap-3 items-end">
              <div className="md:col-span-2">
                <label className="block text-xs text-slate-400 mb-1">Document Title</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="IRP Cab Card or State Oversize Permit"
                  className="sb-input"
                />
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Credential Type</label>
                <select value={moduleId} onChange={(e) => setModuleId(e.target.value)} className="sb-input">
                  {modules.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Power Unit</label>
                <select value={vehicleId} onChange={(e) => setVehicleId(e.target.value)} className="sb-input">
                  <option value="">Fleet-Wide</option>
                  {vehicles.map((v) => (
                    <option key={v.id} value={v.id}>
                      Unit #{v.unitNumber}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-slate-400 mb-1">Expiration Date</label>
                <input type="date" value={expirationDate} onChange={(e) => setExpirationDate(e.target.value)} className="sb-input" />
              </div>
              <div className="flex flex-col gap-1.5">
                <input
                  type="file"
                  accept=".pdf,.png,.jpg,.jpeg,.webp"
                  onChange={(e) => setFile(e.target.files?.[0] || null)}
                  className="text-xs text-slate-400"
                  required
                />
                <button
                  disabled={uploading}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-emerald-600 to-teal-500 text-white px-3 py-2 text-xs font-semibold disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" /> {uploading ? 'Validating...' : 'Upload to Vault'}
                </button>
              </div>
            </form>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-500 absolute left-3 top-2.5" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search credential title, doc #, or unit #..."
                className="sb-input pl-9"
              />
            </div>
            <select value={expiry} onChange={(e) => setExpiry(e.target.value)} className="sb-input sm:w-56">
              <option value="">All Documents</option>
              <option value="expired">Expired</option>
              <option value="expiring_7">Expiring in 7 days</option>
              <option value="expiring_30">Expiring in 30 days</option>
              <option value="paper_required">49 CFR § 390.32 Paper Required</option>
              <option value="valid">Valid</option>
            </select>
          </div>

          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
                <tr>
                  <th className="text-left px-4 py-3">Credential</th>
                  <th className="text-left px-4 py-3">Unit</th>
                  <th className="text-left px-4 py-3">Expires</th>
                  <th className="text-left px-4 py-3">390.32 Legal Rule</th>
                  <th className="text-left px-4 py-3">Integrity</th>
                  <th className="text-right px-4 py-3">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {docs.map((d) => (
                  <tr key={d.id} className="hover:bg-white/5">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{d.title}</div>
                      <div className="text-xs text-slate-400">{d.serviceModuleName}</div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{d.unitNumber ? `#${d.unitNumber}` : 'Fleet-Wide'}</td>
                    <td className="px-4 py-3">
                      <div className="text-xs text-slate-300">{d.expirationDate || 'No Expiry'}</div>
                      {d.expiryStatus === 'expired' && (
                        <span className="text-[11px] text-rose-400 inline-flex items-center gap-1">
                          <XCircle className="w-3 h-3" /> Expired ({Math.abs(d.daysUntilExpiry)}d)
                        </span>
                      )}
                      {d.expiryStatus === 'critical' && (
                        <span className="text-[11px] text-orange-400 inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" /> {d.daysUntilExpiry}d left
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      {d.paperRequired ? (
                        <span
                          title={d.paperRequirementReason || ''}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-orange-500/15 text-orange-300 border border-orange-500/30"
                        >
                          <FileWarning className="w-3 h-3" /> Paper In Cab Required
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] bg-emerald-500/15 text-emerald-300">
                          <CheckCircle2 className="w-3 h-3" /> Digital OK (390.32)
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-xs font-mono text-sky-400">
                      {d.signatureValid ? 'SHA-256 Signed' : 'Hash Stored'}
                    </td>
                    <td className="px-4 py-3 text-right space-x-1">
                      {d.downloadUrl && (
                        <a
                          href={d.downloadUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="inline-flex p-1.5 rounded-lg hover:bg-white/10 text-sky-400"
                        >
                          <ExternalLink className="w-4 h-4" />
                        </a>
                      )}
                      {canWrite && (
                        <button
                          onClick={() => clientApi.deleteDocument(d.id).then(loadAll)}
                          className="inline-flex p-1.5 rounded-lg hover:bg-rose-500/15 text-slate-500 hover:text-rose-400"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 2: Vehicles */}
      {subTab === 'vehicles' && (
        <div className="space-y-4">
          {canWrite && (
            <form onSubmit={addVehicle} className="card p-4 flex gap-3">
              <input
                value={newUnit}
                onChange={(e) => setNewUnit(e.target.value)}
                placeholder="Add Unit # (e.g. 2050)"
                className="sb-input max-w-xs"
              />
              <button className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold">
                <Plus className="w-4 h-4" /> Add Power Unit
              </button>
            </form>
          )}
          <div className="card overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-white/10 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="text-left px-4 py-3">Unit #</th>
                  <th className="text-left px-4 py-3">Truck</th>
                  <th className="text-left px-4 py-3">VIN</th>
                  <th className="text-left px-4 py-3">Plate</th>
                  <th className="text-left px-4 py-3">Docs</th>
                  <th className="text-left px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/5">
                {vehicles.slice(0, 50).map((v) => (
                  <tr key={v.id} className="hover:bg-white/5">
                    <td className="px-4 py-2.5 font-semibold text-white">#{v.unitNumber}</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {v.modelYear} {v.make} {v.model}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-xs text-slate-400">{v.vin || '—'}</td>
                    <td className="px-4 py-2.5 text-slate-300">
                      {v.plateState} {v.plateNumber}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-200">{v.documentCount}</td>
                    <td className="px-4 py-2.5">
                      <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-300 capitalize">
                        {v.status}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUBTAB 3: Tamper-Evident Roadside Verification Pass */}
      {subTab === 'roadside' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={createPass} className="card p-5 space-y-4">
            <h2 className="font-semibold text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-emerald-400" /> Issue PIN-Locked Roadside Verification Pass
            </h2>
            <p className="text-xs text-slate-400">
              Generates a 60-minute, read-only, cryptographically signed inspection pass so an officer can verify authenticity without unlocking or browsing the driver&apos;s phone.
            </p>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Unit #</label>
                <input value={passUnit} onChange={(e) => setPassUnit(e.target.value)} className="sb-input" required />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">Driver 4–6 Digit PIN</label>
                <input value={passPin} onChange={(e) => setPassPin(e.target.value)} className="sb-input font-mono" required />
              </div>
            </div>
            <button className="rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white px-4 py-2 text-xs font-semibold">
              Generate Signed Verification Pass
            </button>

            {generatedPass && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-4 space-y-1.5 text-xs">
                <div className="text-emerald-300 font-bold text-sm font-mono">Pass Code: {generatedPass.passCode}</div>
                <div className="text-slate-300">Unit #{generatedPass.unitNumber} • {generatedPass.documentCount} signed credentials</div>
                <div className="text-[11px] font-mono text-slate-400 break-all">
                  Manifest SHA-256: {generatedPass.manifestSha256}
                </div>
              </div>
            )}
          </form>

          <form onSubmit={verifyPass} className="card p-5 space-y-4">
            <h2 className="font-semibold text-white">Officer Live Verification Simulator</h2>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-xs text-slate-400 block mb-1">Pass Code</label>
                <input value={verifyCode} onChange={(e) => setVerifyCode(e.target.value)} placeholder="SB1-XXXXXXXX" className="sb-input font-mono" required />
              </div>
              <div>
                <label className="text-xs text-slate-400 block mb-1">PIN</label>
                <input value={verifyPin} onChange={(e) => setVerifyPin(e.target.value)} placeholder="4829" className="sb-input font-mono" required />
              </div>
            </div>
            <button className="rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-4 py-2 text-xs font-semibold">
              Verify Cryptographic Manifest
            </button>

            {verifyResult && (
              <div className="rounded-xl bg-white/5 border border-white/10 p-4 text-xs space-y-2">
                {verifyResult.error ? (
                  <div className="text-rose-300">{verifyResult.error}</div>
                ) : (
                  <>
                    <div className="text-emerald-400 font-bold flex items-center gap-1.5">
                      <CheckCircle2 className="w-4 h-4" /> Cryptographically Authentic — {verifyResult.organization} (Unit #{verifyResult.unitNumber})
                    </div>
                    <div className="space-y-1">
                      {(verifyResult.documents || []).map((doc: any) => (
                        <div key={doc.id} className="flex items-center justify-between py-1 border-b border-white/5">
                          <span className="text-slate-200">{doc.title}</span>
                          {doc.paperRequired && <span className="text-[10px] text-orange-300">Paper Required</span>}
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            )}
          </form>
        </div>
      )}

      {/* SUBTAB 4: Expiry Alerts */}
      {subTab === 'alerts' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            {canWrite && (
              <button
                onClick={() => clientApi.runReminderScan().then(loadAll)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 hover:bg-sky-500 text-white px-3.5 py-2 text-xs font-semibold"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Run Tenant Expiry Scan
              </button>
            )}
          </div>
          <div className="card divide-y divide-white/5">
            {alerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-400">No expiration alerts for your organization.</div>
            ) : (
              alerts.map((a) => (
                <div key={a.id} className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="font-semibold text-white text-sm">{a.title}</div>
                    <div className="text-xs text-slate-400 mt-0.5">{a.message}</div>
                  </div>
                  {a.status !== 'acknowledged' && canWrite && (
                    <button
                      onClick={() => clientApi.acknowledgeAlert(a.id).then(loadAll)}
                      className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-xs text-slate-200 shrink-0"
                    >
                      Acknowledge
                    </button>
                  )}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
