import React, { useEffect, useState } from 'react';
import {
  Route,
  DollarSign,
  FileCheck2,
  Upload,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Download,
  Plus,
  ExternalLink,
  ShieldAlert,
  FileSpreadsheet,
} from 'lucide-react';
import { clientApi } from '../lib/api';

type OfficeView = 'dispatch' | 'accounting';

export function DropBridgeWorkspace({
  userRole,
  hasPermitVault,
}: {
  userRole: string;
  hasPermitVault: boolean;
}) {
  const [view, setView] = useState<OfficeView>(userRole === 'accountant' ? 'accounting' : 'dispatch');
  const [trips, setTrips] = useState<any[]>([]);
  const [acct, setAcct] = useState<any>(null);
  const [selectedTrip, setSelectedTrip] = useState<any>(null);
  const [bols, setBols] = useState<any[]>([]);
  const [packet, setPacket] = useState<any>(null);
  const [complianceGate, setComplianceGate] = useState<any>(null);

  // Create Trip Form (Dispatch)
  const [loadNumber, setLoadNumber] = useState('');
  const [customerName, setCustomerName] = useState('');
  const [unitNumber, setUnitNumber] = useState('1001');
  const [driverEmail, setDriverEmail] = useState('');
  const [pickupName, setPickupName] = useState('');
  const [pickupAddress, setPickupAddress] = useState('');
  const [deliveryName, setDeliveryName] = useState('');
  const [deliveryAddress, setDeliveryAddress] = useState('');
  const [routeMiles, setRouteMiles] = useState(350);
  const [loadRevenue, setLoadRevenue] = useState(2400);
  const [payModel, setPayModel] = useState<'per_mile' | 'percent_of_load' | 'flat'>('per_mile');
  const [ratePerMile, setRatePerMile] = useState(0.68);
  const [driverPercent, setDriverPercent] = useState(26);

  // Upload scanned delivery doc
  const [bolFile, setBolFile] = useState<File | null>(null);
  const [docType, setDocType] = useState('bol');
  const [notice, setNotice] = useState<string | null>(null);

  const isDriver = userRole === 'driver';
  const canDispatch = ['super_admin', 'tenant_admin', 'fleet_manager', 'dispatcher'].includes(userRole);
  const canAccount = ['super_admin', 'tenant_admin', 'fleet_manager', 'accountant', 'dispatcher'].includes(userRole);

  async function loadTrips() {
    const [tRes, aRes] = await Promise.all([
      clientApi.trips().catch(() => ({ items: [] })),
      canAccount ? clientApi.accountingSummary().catch(() => null) : Promise.resolve(null),
    ]);
    const list = tRes.items || [];
    setTrips(list);
    setAcct(aRes);
    if (!selectedTrip && list[0]) {
      selectTrip(list[0]);
    } else if (selectedTrip) {
      const refreshed = list.find((x: any) => x.id === selectedTrip.id);
      if (refreshed) setSelectedTrip(refreshed);
    }
  }

  async function selectTrip(t: any) {
    setSelectedTrip(t);
    setPacket(null);
    const bRes = await clientApi.tripBols(t.id).catch(() => ({ items: [] }));
    setBols(bRes.items || []);
  }

  useEffect(() => {
    loadTrips();
  }, []);

  async function checkUnitCompliance() {
    if (!unitNumber.trim()) return;
    const res = await clientApi.complianceCheck(unitNumber.trim());
    setComplianceGate(res);
  }

  async function createLoad(e: React.FormEvent) {
    e.preventDefault();
    setNotice(null);
    const res = await clientApi.createTrip({
      loadNumber,
      customerName,
      unitNumber,
      driverEmail: driverEmail || undefined,
      pickupName,
      pickupAddress,
      deliveryName,
      deliveryAddress,
      routeMiles: Number(routeMiles),
      loadRevenue: Number(loadRevenue),
      payModel,
      ratePerMile: Number(ratePerMile),
      driverPercent: Number(driverPercent),
    });
    setComplianceGate(res.complianceGate || null);
    setLoadNumber('');
    setCustomerName('');
    setPickupName('');
    setPickupAddress('');
    setDeliveryName('');
    setDeliveryAddress('');
    setNotice(
      res.complianceGate && !res.complianceGate.readyToDispatch
        ? `Load created with Pre-Dispatch Compliance Warning: Unit #${unitNumber} has expired or missing Permit Vault credentials!`
        : `Load ${res.trip.loadNumber} dispatched to Drop Bridge!`,
    );
    await loadTrips();
  }

  async function uploadDeliveryDoc(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedTrip || !bolFile) return;
    const fd = new FormData();
    fd.append('file', bolFile);
    fd.append('docType', docType);
    fd.append('uploadedVia', isDriver ? 'driver_portal' : 'office_portal');
    await clientApi.uploadBol(selectedTrip.id, fd);
    setBolFile(null);
    setNotice('Delivery document scanned/uploaded and routed straight to Accounting review queue!');
    await selectTrip(selectedTrip);
    await loadTrips();
  }

  async function reviewDocument(bolId: string, reviewStatus: 'approved' | 'rejected') {
    if (!selectedTrip) return;
    await clientApi.reviewBol(selectedTrip.id, bolId, { reviewStatus });
    setNotice(`Document marked as ${reviewStatus.toUpperCase()}.`);
    await selectTrip(selectedTrip);
    await loadTrips();
  }

  async function setAccountingStage(tripId: string, accountingStatus: string) {
    await clientApi.updateAccountingStatus(tripId, { accountingStatus });
    setNotice(`Trip accounting stage moved to "${accountingStatus}".`);
    await loadTrips();
  }

  async function openSettlementPacket(tripId: string) {
    const res = await clientApi.settlementPacket(tripId);
    setPacket(res);
  }

  return (
    <div className="space-y-6">
      {/* Header + Office Side Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.2em] text-sky-400 font-semibold flex items-center gap-1.5">
            <Route className="w-3.5 h-3.5" /> stoneBridgeOne App 2
          </div>
          <h1 className="text-2xl font-bold text-white mt-0.5">Drop Bridge</h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Drivers scan &amp; upload delivery paperwork on Android; Dispatch &amp; Accounting review, verify, and settle loads in real time.
          </p>
        </div>

        {!isDriver && (
          <div className="flex gap-2">
            <button
              onClick={() => setView('dispatch')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                view === 'dispatch'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/40'
                  : 'bg-white/5 text-slate-400 hover:text-white border border-white/10'
              }`}
            >
              <Route className="w-3.5 h-3.5" /> Dispatch &amp; Driver Uploads
            </button>
            {canAccount && (
              <button
                onClick={() => setView('accounting')}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition ${
                  view === 'accounting'
                    ? 'bg-indigo-500/20 text-indigo-300 border border-indigo-500/40'
                    : 'bg-white/5 text-slate-400 hover:text-white border border-white/10'
                }`}
              >
                <DollarSign className="w-3.5 h-3.5" /> Accounting &amp; Settlements
                {acct?.pendingReviewCount > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-500/30 text-amber-200 text-[10px]">
                    {acct.pendingReviewCount}
                  </span>
                )}
              </button>
            )}
          </div>
        )}
      </div>

      {/* Accounting KPI Bar (Hidden from Driver Role) */}
      {canAccount && acct && (
        <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
          <div className="card p-4">
            <div className="text-[11px] uppercase text-slate-400">Load Revenue</div>
            <div className="text-xl font-bold text-emerald-400 mt-1">${Number(acct.totalRevenue).toLocaleString()}</div>
          </div>
          <div className="card p-4">
            <div className="text-[11px] uppercase text-slate-400">Driver Pay</div>
            <div className="text-xl font-bold text-white mt-1">${Number(acct.totalDriverPay).toLocaleString()}</div>
          </div>
          <div className="card p-4">
            <div className="text-[11px] uppercase text-slate-400">Gross Margin</div>
            <div className="text-xl font-bold text-sky-400 mt-1">
              ${Number(acct.grossMargin).toLocaleString()} ({acct.marginPercent}%)
            </div>
          </div>
          <div className="card p-4">
            <div className="text-[11px] uppercase text-slate-400">Pending Accounting Review</div>
            <div className="text-xl font-bold text-amber-400 mt-1">{acct.pendingReviewCount ?? 0}</div>
          </div>
          <div className="card p-4">
            <div className="text-[11px] uppercase text-slate-400">Settled Loads</div>
            <div className="text-xl font-bold text-indigo-300 mt-1">{acct.settledCount ?? 0}</div>
          </div>
        </div>
      )}

      {notice && (
        <div className="rounded-xl bg-sky-500/15 border border-sky-500/30 text-sky-200 px-4 py-3 text-xs">
          {notice}
        </div>
      )}

      {/* DISPATCH FORM + PRE-DISPATCH COMPLIANCE GATE */}
      {view === 'dispatch' && canDispatch && (
        <form onSubmit={createLoad} className="card p-5 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <h2 className="font-semibold text-white flex items-center gap-2 text-sm">
              <Plus className="w-4 h-4 text-sky-400" /> Dispatch New Load
            </h2>
            {hasPermitVault && (
              <button
                type="button"
                onClick={checkUnitCompliance}
                className="inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25"
              >
                <ShieldAlert className="w-3.5 h-3.5" /> Run Pre-Dispatch Compliance Gate (Unit #{unitNumber})
              </button>
            )}
          </div>

          {complianceGate && complianceGate.checked && (
            <div
              className={`rounded-xl p-3 text-xs border ${
                complianceGate.readyToDispatch
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                  : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
              }`}
            >
              {complianceGate.readyToDispatch ? (
                <div className="font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4" /> Unit #{complianceGate.unitNumber} passed Permit Vault Compliance Gate!
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="font-semibold flex items-center gap-1.5">
                    <AlertTriangle className="w-4 h-4" /> Compliance Hold Warning for Unit #{complianceGate.unitNumber}:
                  </div>
                  {complianceGate.expiredDocs?.length > 0 && (
                    <div>Expired docs: {complianceGate.expiredDocs.map((d: any) => d.title).join(', ')}</div>
                  )}
                  {complianceGate.missingRequiredModules?.length > 0 && (
                    <div>Missing required: {complianceGate.missingRequiredModules.map((m: any) => m.name).join(', ')}</div>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <input value={loadNumber} onChange={(e) => setLoadNumber(e.target.value)} placeholder="Load # (e.g. DB-9101)" className="sb-input" required />
            <input value={customerName} onChange={(e) => setCustomerName(e.target.value)} placeholder="Customer / Broker" className="sb-input" />
            <input value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} placeholder="Unit #" className="sb-input" />
            <input value={driverEmail} onChange={(e) => setDriverEmail(e.target.value)} placeholder="Driver Email" className="sb-input" />
            <input value={pickupName} onChange={(e) => setPickupName(e.target.value)} placeholder="Shipper Name" className="sb-input" required />
            <input value={pickupAddress} onChange={(e) => setPickupAddress(e.target.value)} placeholder="Pickup City, ST" className="sb-input" required />
            <input value={deliveryName} onChange={(e) => setDeliveryName(e.target.value)} placeholder="Receiver Name" className="sb-input" required />
            <input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} placeholder="Delivery City, ST" className="sb-input" required />
          </div>

          <div className="grid grid-cols-2 md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="text-[11px] text-slate-400">Miles</label>
              <input type="number" value={routeMiles} onChange={(e) => setRouteMiles(Number(e.target.value))} className="sb-input" />
            </div>
            <div>
              <label className="text-[11px] text-slate-400">Revenue ($)</label>
              <input type="number" value={loadRevenue} onChange={(e) => setLoadRevenue(Number(e.target.value))} className="sb-input" />
            </div>
            <div>
              <label className="text-[11px] text-slate-400">Pay Model</label>
              <select value={payModel} onChange={(e) => setPayModel(e.target.value as any)} className="sb-input">
                <option value="per_mile">Per Mile (CPM)</option>
                <option value="percent_of_load">% of Load</option>
                <option value="flat">Flat Rate</option>
              </select>
            </div>
            <div>
              <label className="text-[11px] text-slate-400">{payModel === 'percent_of_load' ? 'Driver %' : 'Rate / Mile'}</label>
              {payModel === 'percent_of_load' ? (
                <input type="number" value={driverPercent} onChange={(e) => setDriverPercent(Number(e.target.value))} className="sb-input" />
              ) : (
                <input type="number" step="0.01" value={ratePerMile} onChange={(e) => setRatePerMile(Number(e.target.value))} className="sb-input" />
              )}
            </div>
            <button className="rounded-xl bg-gradient-to-r from-sky-600 to-blue-600 text-white py-2.5 text-xs font-semibold">
              Dispatch Load
            </button>
          </div>
        </form>
      )}

      {/* MAIN SPLIT: TRIPS TABLE + LIVE DRIVER UPLOADED PAPERWORK & ACCOUNTING VERIFICATION */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 card overflow-x-auto">
          <div className="px-4 py-3 border-b border-white/10 flex items-center justify-between">
            <span className="text-xs font-semibold text-white uppercase tracking-wider">
              {view === 'accounting' ? 'Accounting & Settlement Queue' : 'Active & Recent Loads'}
            </span>
            {canAccount && (
              <a
                href={clientApi.accountingCsvUrl()}
                className="inline-flex items-center gap-1.5 text-xs text-sky-400 hover:text-sky-300 font-medium"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" /> Export Accounting CSV
              </a>
            )}
          </div>
          <table className="w-full text-sm">
            <thead className="border-b border-white/10 text-[11px] uppercase text-slate-400">
              <tr>
                <th className="text-left px-4 py-2.5">Load / Unit</th>
                <th className="text-left px-4 py-2.5">Lane</th>
                <th className="text-left px-4 py-2.5">Driver Pay</th>
                <th className="text-left px-4 py-2.5">Paperwork</th>
                <th className="text-left px-4 py-2.5">Accounting</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {trips.map((t) => (
                <tr
                  key={t.id}
                  onClick={() => selectTrip(t)}
                  className={`cursor-pointer transition ${
                    selectedTrip?.id === t.id ? 'bg-sky-500/15' : 'hover:bg-white/5'
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{t.loadNumber}</div>
                    <div className="text-xs text-slate-400">
                      #{t.unitNumber || '—'} • {t.driverName || t.driverEmail || 'Unassigned'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    <div>{t.pickupAddress}</div>
                    <div className="text-slate-500">→ {t.deliveryAddress}</div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <div className="font-semibold text-emerald-400">${Number(t.totalDriverPay).toFixed(2)}</div>
                    {!isDriver && <div className="text-slate-400">Rev ${Number(t.loadRevenue).toFixed(0)}</div>}
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className="px-2 py-0.5 rounded-full bg-white/10 text-slate-200">
                      {t.approvedBolCount || 0}/{t.bolCount || 0} verified
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full capitalize ${
                        t.accountingStatus === 'settled'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : t.accountingStatus === 'verified' || t.accountingStatus === 'ready_to_bill'
                            ? 'bg-sky-500/20 text-sky-300'
                            : t.accountingStatus === 'pending_review'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-white/10 text-slate-400'
                      }`}
                    >
                      {(t.accountingStatus || 'pending_docs').replace(/_/g, ' ')}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {/* RIGHT PANEL: Driver Scanned Uploads + Accounting Verification Controls */}
        <div className="xl:col-span-5 card p-5 space-y-5">
          {!selectedTrip ? (
            <div className="text-xs text-slate-400 text-center py-12">Select a load to inspect driver-uploaded BOLs, geofence proof, and accounting status.</div>
          ) : (
            <>
              <div className="flex items-start justify-between gap-2 pb-3 border-b border-white/10">
                <div>
                  <div className="text-xs text-sky-400 font-semibold">Load {selectedTrip.loadNumber}</div>
                  <div className="font-bold text-white">{selectedTrip.customerName || 'Freight Load'}</div>
                  <div className="text-xs text-slate-400 mt-0.5">
                    Detention: {selectedTrip.detentionMinutes || 0} min • {selectedTrip.routeMiles} + {selectedTrip.bonusMiles} bonus mi
                  </div>
                </div>
                {canAccount && (
                  <button
                    onClick={() => openSettlementPacket(selectedTrip.id)}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-indigo-500/20 text-indigo-300 hover:bg-indigo-500/30 text-xs font-semibold"
                  >
                    <Download className="w-3.5 h-3.5" /> Settlement Packet
                  </button>
                )}
              </div>

              {/* Accounting Workflow Controls */}
              {canAccount && (
                <div className="rounded-xl bg-white/5 border border-white/10 p-3.5 space-y-2.5">
                  <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <FileCheck2 className="w-4 h-4 text-indigo-400" /> Accounting Stage
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {(['pending_review', 'verified', 'ready_to_bill', 'settled', 'disputed'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => setAccountingStage(selectedTrip.id, st)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-medium capitalize transition ${
                          selectedTrip.accountingStatus === st
                            ? 'bg-indigo-600 text-white'
                            : 'bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        {st.replace(/_/g, ' ')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Driver / Office Upload Scanner Form */}
              <form onSubmit={uploadDeliveryDoc} className="rounded-xl bg-white/5 border border-white/10 p-3.5 space-y-2.5">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Upload className="w-3.5 h-3.5 text-sky-400" /> Upload / Scan Delivery Paperwork
                </div>
                <div className="flex gap-2">
                  <select value={docType} onChange={(e) => setDocType(e.target.value)} className="sb-input w-36 text-xs">
                    <option value="bol">Signed BOL</option>
                    <option value="pod">POD</option>
                    <option value="rate_con">Rate Con</option>
                    <option value="lumper">Lumper Receipt</option>
                    <option value="scale_ticket">Scale Ticket</option>
                  </select>
                  <input
                    type="file"
                    accept=".pdf,.png,.jpg,.jpeg,.webp"
                    onChange={(e) => setBolFile(e.target.files?.[0] || null)}
                    className="text-xs text-slate-400 flex-1"
                    required
                  />
                </div>
                <button className="w-full rounded-xl bg-sky-600 hover:bg-sky-500 text-white py-2 text-xs font-semibold">
                  Upload &amp; Notify Accounting
                </button>
              </form>

              {/* Uploaded Paperwork List with Accounting Approve/Reject Buttons */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-300">
                  Uploaded Paperwork ({bols.length})
                </div>
                {bols.length === 0 ? (
                  <div className="text-xs text-slate-500 py-4 text-center">No driver scans uploaded for this load yet.</div>
                ) : (
                  bols.map((b) => (
                    <div key={b.id} className="rounded-xl bg-white/5 border border-white/10 p-3 space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-xs font-semibold text-white">{b.title}</div>
                          <div className="text-[11px] text-slate-400">
                            via {b.uploadedVia} • {b.uploadedByEmail || 'driver'}
                          </div>
                        </div>
                        <span
                          className={`text-[10px] px-2 py-0.5 rounded-full uppercase font-semibold ${
                            b.reviewStatus === 'approved'
                              ? 'bg-emerald-500/20 text-emerald-300'
                              : b.reviewStatus === 'rejected'
                                ? 'bg-rose-500/20 text-rose-300'
                                : 'bg-amber-500/20 text-amber-300'
                          }`}
                        >
                          {b.reviewStatus || 'pending'}
                        </span>
                      </div>
                      <div className="flex items-center justify-between pt-1">
                        {b.downloadUrl ? (
                          <a
                            href={b.downloadUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-sky-400 hover:underline"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> View Scan
                          </a>
                        ) : (
                          <span />
                        )}
                        {canAccount && (
                          <div className="flex gap-1.5">
                            <button
                              onClick={() => reviewDocument(b.id, 'approved')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30 text-[11px] font-semibold"
                            >
                              <CheckCircle2 className="w-3 h-3" /> Approve
                            </button>
                            <button
                              onClick={() => reviewDocument(b.id, 'rejected')}
                              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-rose-500/20 text-rose-300 hover:bg-rose-500/30 text-[11px] font-semibold"
                            >
                              <XCircle className="w-3 h-3" /> Reject
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>

              {packet && (
                <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-3.5 text-xs space-y-1.5">
                  <div className="font-semibold text-indigo-300">1-Click Settlement Packet Ready</div>
                  <div className="text-slate-300">
                    Load {packet.trip.loadNumber} • {packet.documents.length} scan(s) • {packet.geofenceProof.length} geofence timestamp(s)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Driver Settlement: ${packet.trip.totalDriverPay} | Billing Revenue: ${packet.trip.loadRevenue}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
