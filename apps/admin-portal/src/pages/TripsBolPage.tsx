import React, { useEffect, useState } from 'react';
import {
  MapPin,
  Plus,
  Upload,
  Download,
  DollarSign,
  Award,
  CheckCircle2,
  Navigation,
  FileScan,
  Radio,
  ExternalLink,
} from 'lucide-react';
import { api } from '../lib/api';

function money(n: number) {
  return `$${Number(n || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function mapsUrl(pickup: string, delivery: string) {
  return `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(pickup)}&destination=${encodeURIComponent(delivery)}`;
}

export function TripsBolPage({ tenantKey }: { tenantKey: string }) {
  const [trips, setTrips] = useState<any[]>([]);
  const [summary, setSummary] = useState<any>(null);
  const [geofenceCfg, setGeofenceCfg] = useState<any>(null);
  const [selected, setSelected] = useState<any>(null);
  const [bols, setBols] = useState<any[]>([]);
  const [geoEvents, setGeoEvents] = useState<any[]>([]);
  const [showNew, setShowNew] = useState(false);

  // New load form
  const [loadNumber, setLoadNumber] = useState('FC-8402');
  const [customerName, setCustomerName] = useState('Midwest Distribution');
  const [unitNumber, setUnitNumber] = useState('1001');
  const [driverName, setDriverName] = useState('Marcus Driver');
  const [driverEmail, setDriverEmail] = useState('driver1001@fleetcore.local');
  const [pickupName, setPickupName] = useState('Chicago Logistics Hub');
  const [pickupAddress, setPickupAddress] = useState('Chicago, IL');
  const [deliveryName, setDeliveryName] = useState('Indianapolis DC #4');
  const [deliveryAddress, setDeliveryAddress] = useState('Indianapolis, IN');
  const [routeMiles, setRouteMiles] = useState(300);
  const [bonusMiles, setBonusMiles] = useState(200);
  const [bonusReason, setBonusReason] = useState('Priority wait & off-route bonus');
  const [payModel, setPayModel] = useState<'per_mile' | 'percent_of_load' | 'flat'>('per_mile');
  const [ratePerMile, setRatePerMile] = useState(0.68);
  const [loadRevenue, setLoadRevenue] = useState(3200);
  const [driverPercent, setDriverPercent] = useState(26);
  const [flatRate, setFlatRate] = useState(650);
  const [accessorialPay, setAccessorialPay] = useState(0);

  const previewPay =
    payModel === 'per_mile'
      ? (routeMiles + bonusMiles) * ratePerMile + accessorialPay
      : payModel === 'percent_of_load'
        ? (loadRevenue * driverPercent) / 100 + accessorialPay
        : flatRate + accessorialPay;

  async function loadAll() {
    const [tRes, sRes] = await Promise.all([api.trips(), api.accountingSummary()]);
    setTrips(tRes.items || []);
    setGeofenceCfg(tRes.tenant || null);
    setSummary(sRes);
    if (selected) {
      const refreshed = (tRes.items || []).find((x: any) => x.id === selected.id);
      if (refreshed) setSelected(refreshed);
    }
  }

  async function openTrip(trip: any) {
    setSelected(trip);
    const [bRes, gRes] = await Promise.all([api.tripBols(trip.id), api.geofenceEvents(trip.id)]);
    setBols(bRes.items || []);
    setGeoEvents(gRes.items || []);
  }

  useEffect(() => {
    setSelected(null);
    loadAll().catch(() => {});
  }, [tenantKey]);

  async function handleCreateTrip(e: React.FormEvent) {
    e.preventDefault();
    await api.createTrip({
      loadNumber,
      customerName,
      unitNumber,
      driverName,
      driverEmail,
      pickupName,
      pickupAddress,
      deliveryName,
      deliveryAddress,
      routeMiles: Number(routeMiles),
      bonusMiles: Number(bonusMiles),
      bonusReason,
      payModel,
      ratePerMile: Number(ratePerMile),
      loadRevenue: Number(loadRevenue),
      driverPercent: Number(driverPercent),
      flatRate: Number(flatRate),
      accessorialPay: Number(accessorialPay),
    });
    setShowNew(false);
    setLoadNumber(`FC-${Math.floor(8403 + Math.random() * 900)}`);
    await loadAll();
  }

  async function handleBolUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file || !selected) return;
    const fd = new FormData();
    fd.append('file', file);
    fd.append('docType', 'bol');
    fd.append('title', `BOL — ${selected.loadNumber}`);
    fd.append('uploadedVia', 'admin_portal');
    await api.uploadBol(selected.id, fd);
    await openTrip(selected);
    await loadAll();
  }

  async function simulateStop(stopType: 'pickup' | 'delivery', eventType: 'DWELL_CHECKIN' | 'EXIT_CHECKOUT', dwell: number) {
    if (!selected) return;
    await api.simulateGeofence(selected.id, {
      stopType,
      eventType,
      distanceMiles: 0.22,
      dwellMinutesObserved: dwell,
      batteryPercent: 88,
    });
    await openTrip(selected);
    await loadAll();
  }

  async function awardExtraBonus(extra: number) {
    if (!selected) return;
    await api.updateTrip(selected.id, {
      bonusMiles: Number(selected.bonusMiles) + extra,
      bonusReason: `Dispatcher awarded +${extra} bonus miles`,
    });
    await loadAll();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-[11px] uppercase tracking-[0.2em] text-cyan-400 font-semibold">Service Hub 2</div>
          <h1 className="text-2xl font-bold text-white mt-0.5">Trips, BOL Scanner & Accounting</h1>
          <p className="text-sm text-slate-400 mt-1">
            Dispatch loads with Google Maps routing, CPM + bonus miles or % of load pay, battery-smart geofence auto check-in/out, and S3 BOL vault.
          </p>
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <a
            href={api.accountingCsvUrl()}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-2 rounded-xl border border-white/10 bg-white/5 hover:bg-white/10 px-4 py-2.5 text-sm font-medium text-slate-200"
          >
            <Download className="w-4 h-4 text-cyan-400" />
            Export Accounting CSV
          </a>
          <button
            onClick={() => setShowNew((v) => !v)}
            className="inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 hover:brightness-110 text-white px-4 py-2.5 text-sm font-semibold shadow-lg shadow-blue-600/25"
          >
            <Plus className="w-4 h-4" />
            Assign New Trip
          </button>
        </div>
      </div>

      {/* Accounting Summary Bento */}
      <div className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="card p-4">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Load Revenue</div>
          <div className="text-2xl font-bold text-white mt-1 tabular-nums">{money(summary?.totalRevenue || 0)}</div>
          <div className="text-xs text-cyan-400 mt-1">{summary?.totalTrips ?? 0} total trips</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Driver Pay</div>
          <div className="text-2xl font-bold text-emerald-400 mt-1 tabular-nums">{money(summary?.totalDriverPay || 0)}</div>
          <div className="text-xs text-slate-400 mt-1">CPM / % / Flat</div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Paid Miles</div>
          <div className="text-2xl font-bold text-white mt-1 tabular-nums">
            {(summary?.totalPaidMiles ?? 0).toLocaleString()}
          </div>
          <div className="text-xs text-amber-400 mt-1">
            +{(summary?.totalBonusMiles ?? 0).toLocaleString()} bonus mi
          </div>
        </div>
        <div className="card p-4">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Gross Margin</div>
          <div className="text-2xl font-bold text-cyan-300 mt-1 tabular-nums">{money(summary?.grossMargin || 0)}</div>
          <div className="text-xs text-slate-400 mt-1">{summary?.marginPercent ?? 0}% margin</div>
        </div>
        <div className="card p-4 col-span-2 lg:col-span-1">
          <div className="text-[11px] uppercase tracking-wide text-slate-400">Auto Geofence</div>
          <div className="text-lg font-bold text-white mt-1">
            {geofenceCfg?.geofenceRadiusMiles ?? 0.5} mi / {geofenceCfg?.geofenceDwellMinutes ?? 5} min
          </div>
          <div className="text-xs text-emerald-400 mt-1 capitalize">
            {geofenceCfg?.geofenceBatteryMode ?? 'balanced'} battery
          </div>
        </div>
      </div>

      {/* Assign New Trip Form */}
      {showNew && (
        <form onSubmit={handleCreateTrip} className="card p-6 space-y-5 border-cyan-500/30">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold text-white">Create & Assign Trip (Route, Pay & Bonus Miles)</h2>
            <span className="text-xs text-emerald-400 font-semibold">
              Live Driver Pay Preview: {money(previewPay)}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-4 gap-3.5">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Load #</label>
              <input className="fc-input" value={loadNumber} onChange={(e) => setLoadNumber(e.target.value)} required />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Customer</label>
              <input className="fc-input" value={customerName} onChange={(e) => setCustomerName(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Truck Unit #</label>
              <input className="fc-input" value={unitNumber} onChange={(e) => setUnitNumber(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Driver Name</label>
              <input className="fc-input" value={driverName} onChange={(e) => setDriverName(e.target.value)} />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Pickup Name</label>
              <input className="fc-input" value={pickupName} onChange={(e) => setPickupName(e.target.value)} required />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Pickup Address</label>
              <input className="fc-input" value={pickupAddress} onChange={(e) => setPickupAddress(e.target.value)} required />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Delivery Name</label>
              <input className="fc-input" value={deliveryName} onChange={(e) => setDeliveryName(e.target.value)} required />
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Delivery Address</label>
              <input className="fc-input" value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} required />
            </div>
          </div>

          {/* Pay Model Switcher */}
          <div className="grid grid-cols-1 md:grid-cols-5 gap-3.5 items-end pt-2 border-t border-white/10">
            <div>
              <label className="text-xs text-slate-400 block mb-1">Pay Model</label>
              <select className="fc-input" value={payModel} onChange={(e) => setPayModel(e.target.value as any)}>
                <option value="per_mile">Per Mile (CPM + Bonus)</option>
                <option value="percent_of_load">% of Load Revenue</option>
                <option value="flat">Flat Rate</option>
              </select>
            </div>
            <div>
              <label className="text-xs text-slate-400 block mb-1">Route Miles</label>
              <input type="number" className="fc-input" value={routeMiles} onChange={(e) => setRouteMiles(Number(e.target.value))} />
            </div>
            <div>
              <label className="text-xs text-amber-300 block mb-1">Bonus Miles Awarded</label>
              <input type="number" className="fc-input border-amber-500/40" value={bonusMiles} onChange={(e) => setBonusMiles(Number(e.target.value))} />
            </div>
            {payModel === 'per_mile' && (
              <div>
                <label className="text-xs text-slate-400 block mb-1">Rate / Mile ($)</label>
                <input type="number" step="0.01" className="fc-input" value={ratePerMile} onChange={(e) => setRatePerMile(Number(e.target.value))} />
              </div>
            )}
            {payModel === 'percent_of_load' && (
              <div>
                <label className="text-xs text-slate-400 block mb-1">Driver %</label>
                <input type="number" step="0.5" className="fc-input" value={driverPercent} onChange={(e) => setDriverPercent(Number(e.target.value))} />
              </div>
            )}
            {payModel === 'flat' && (
              <div>
                <label className="text-xs text-slate-400 block mb-1">Flat Pay ($)</label>
                <input type="number" className="fc-input" value={flatRate} onChange={(e) => setFlatRate(Number(e.target.value))} />
              </div>
            )}
            <div>
              <label className="text-xs text-slate-400 block mb-1">Load Revenue ($)</label>
              <input type="number" className="fc-input" value={loadRevenue} onChange={(e) => setLoadRevenue(Number(e.target.value))} />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3.5 items-end">
            <div className="md:col-span-2">
              <label className="text-xs text-slate-400 block mb-1">Bonus Reason (visible to driver in app)</label>
              <input className="fc-input" value={bonusReason} onChange={(e) => setBonusReason(e.target.value)} />
            </div>
            <button type="submit" className="rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 text-white py-2.5 text-sm font-semibold">
              Save & Dispatch to Driver
            </button>
          </div>
        </form>
      )}

      {/* Trips Table + Detail Inspector */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="card xl:col-span-2 overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b border-white/10 text-[11px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="text-left px-4 py-3">Load</th>
                <th className="text-left px-4 py-3">Route</th>
                <th className="text-left px-4 py-3">Miles</th>
                <th className="text-left px-4 py-3">Driver Pay</th>
                <th className="text-left px-4 py-3">BOL</th>
                <th className="text-left px-4 py-3">Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5">
              {trips.map((t) => (
                <tr
                  key={t.id}
                  onClick={() => openTrip(t)}
                  className={`cursor-pointer transition ${
                    selected?.id === t.id ? 'bg-cyan-500/10' : 'hover:bg-white/5'
                  }`}
                >
                  <td className="px-4 py-3">
                    <div className="font-semibold text-white">{t.loadNumber}</div>
                    <div className="text-xs text-slate-400">Unit #{t.unitNumber || '—'} • {t.driverName || 'Unassigned'}</div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-300">
                    <div>{t.pickupAddress}</div>
                    <div className="text-cyan-400">→ {t.deliveryAddress}</div>
                  </td>
                  <td className="px-4 py-3 tabular-nums text-xs">
                    <div className="text-white font-medium">{t.routeMiles} mi</div>
                    {t.bonusMiles > 0 && (
                      <div className="text-amber-400 font-semibold">+{t.bonusMiles} bonus</div>
                    )}
                  </td>
                  <td className="px-4 py-3 tabular-nums">
                    <div className="font-semibold text-emerald-400">{money(t.totalDriverPay)}</div>
                    <div className="text-[11px] text-slate-400">
                      {t.payModel === 'percent_of_load' ? `${t.driverPercent}% of ${money(t.loadRevenue)}` : t.payModel === 'per_mile' ? `$${t.ratePerMile}/mi` : 'Flat'}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs">
                    <span className={`px-2 py-0.5 rounded-full ${t.bolCount > 0 ? 'bg-emerald-500/15 text-emerald-300' : 'bg-white/10 text-slate-400'}`}>
                      {t.bolCount} file(s)
                    </span>
                  </td>
                  <td className="px-4 py-3">
                    <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-blue-500/15 text-blue-300 capitalize">
                      {String(t.status).replace(/_/g, ' ')}
                    </span>
                  </td>
                </tr>
              ))}
              {trips.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-400">
                    No trips yet for this fleet. Click <strong>Assign New Trip</strong> to dispatch your first load.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Selected Trip Inspector */}
        <div className="card p-5 space-y-4">
          {!selected ? (
            <div className="py-12 text-center text-sm text-slate-400">
              Select a trip to inspect its Google Maps route, BOL scans, bonus miles, and geofence auto check-in/out log.
            </div>
          ) : (
            <>
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-lg font-bold text-white">{selected.loadNumber}</div>
                  <div className="text-xs text-slate-400">{selected.customerName || 'Direct Shipper'} • Unit #{selected.unitNumber}</div>
                </div>
                <a
                  href={mapsUrl(selected.pickupAddress, selected.deliveryAddress)}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-cyan-400 hover:text-cyan-300"
                >
                  <Navigation className="w-3.5 h-3.5" /> Google Maps <ExternalLink className="w-3 h-3" />
                </a>
              </div>

              <div className="rounded-xl bg-white/5 border border-white/10 p-3 text-xs space-y-1.5">
                <div className="flex items-center gap-2 text-slate-200"><MapPin className="w-3.5 h-3.5 text-emerald-400" /> <strong>Pickup:</strong> {selected.pickupName} ({selected.pickupAddress})</div>
                <div className="flex items-center gap-2 text-slate-200"><MapPin className="w-3.5 h-3.5 text-cyan-400" /> <strong>Delivery:</strong> {selected.deliveryName} ({selected.deliveryAddress})</div>
              </div>

              {/* Driver Pay & Bonus Miles */}
              <div className="rounded-xl bg-gradient-to-br from-emerald-500/10 to-cyan-500/10 border border-emerald-500/20 p-3.5 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-slate-300 flex items-center gap-1"><DollarSign className="w-3.5 h-3.5 text-emerald-400" /> Driver Settlement</span>
                  <span className="font-bold text-emerald-400 text-base tabular-nums">{money(selected.totalDriverPay)}</span>
                </div>
                <div className="text-[11px] text-slate-300">
                  Route: <strong>{selected.routeMiles} mi</strong> + Bonus: <strong className="text-amber-300">{selected.bonusMiles} mi</strong>
                  {selected.bonusReason ? ` (${selected.bonusReason})` : ''}
                </div>
                <button
                  onClick={() => awardExtraBonus(50)}
                  className="inline-flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1 rounded-lg bg-amber-500/20 text-amber-300 hover:bg-amber-500/30"
                >
                  <Award className="w-3 h-3" /> Award +50 Bonus Miles
                </button>
              </div>

              {/* Geofence Auto Check-In / Out Controls */}
              <div className="space-y-2">
                <div className="text-xs font-semibold text-white flex items-center gap-1.5">
                  <Radio className="w-3.5 h-3.5 text-cyan-400" /> Geofence Auto Check-In / Out
                </div>
                <div className="text-[11px] text-slate-400">
                  Pickup: {selected.pickupCheckinAt ? new Date(selected.pickupCheckinAt).toLocaleTimeString() : 'Waiting'} → {selected.pickupCheckoutAt ? new Date(selected.pickupCheckoutAt).toLocaleTimeString() : '—'}
                </div>
                <div className="text-[11px] text-slate-400">
                  Delivery: {selected.deliveryCheckinAt ? new Date(selected.deliveryCheckinAt).toLocaleTimeString() : 'Waiting'} → {selected.deliveryCheckoutAt ? new Date(selected.deliveryCheckoutAt).toLocaleTimeString() : '—'}
                </div>
                <div className="flex gap-1.5 flex-wrap pt-1">
                  <button onClick={() => simulateStop('pickup', 'DWELL_CHECKIN', 6)} className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-emerald-300">
                    Test Auto Check-In (6m dwell)
                  </button>
                  <button onClick={() => simulateStop('pickup', 'DWELL_CHECKIN', 2)} className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-amber-300">
                    Test Pass-By (2m ignored)
                  </button>
                  <button onClick={() => simulateStop('pickup', 'EXIT_CHECKOUT', 0)} className="text-[11px] px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/15 text-cyan-300">
                    Test Auto Check-Out
                  </button>
                </div>
                {geoEvents.slice(0, 3).map((ev) => (
                  <div key={ev.id} className="text-[11px] text-slate-400 flex items-center justify-between">
                    <span>{ev.stopType} • {ev.eventType}</span>
                    <span>{ev.dwellMinutesObserved ?? '—'}m dwell / {ev.batteryPercent ?? '—'}% bat</span>
                  </div>
                ))}
              </div>

              {/* BOL Scanner / Upload */}
              <div className="space-y-2 pt-2 border-t border-white/10">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-white flex items-center gap-1.5">
                    <FileScan className="w-3.5 h-3.5 text-cyan-400" /> Scanned BOLs ({bols.length})
                  </span>
                  <label className="cursor-pointer inline-flex items-center gap-1 text-[11px] font-semibold text-cyan-400 hover:text-cyan-300">
                    <Upload className="w-3.5 h-3.5" /> Upload BOL
                    <input type="file" accept=".pdf,.png,.jpg,.jpeg" className="hidden" onChange={handleBolUpload} />
                  </label>
                </div>
                {bols.map((b) => (
                  <div key={b.id} className="flex items-center justify-between rounded-lg bg-white/5 px-3 py-2 text-xs">
                    <span className="flex items-center gap-1.5 text-slate-200 truncate">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" /> {b.title}
                    </span>
                    {b.downloadUrl && (
                      <a href={b.downloadUrl} target="_blank" rel="noreferrer" className="text-cyan-400 ml-2">Open</a>
                    )}
                  </div>
                ))}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
