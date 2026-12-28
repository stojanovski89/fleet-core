import React, { useEffect, useState } from 'react';
import {
  Building2,
  HardDrive,
  Cpu,
  Radio,
  Plus,
  RefreshCw,
  Terminal,
  ArrowUpRight,
} from 'lucide-react';
import { api } from '../lib/api';

const JENKINS_JOBS = [
  { name: 'fleet-core-monitor', desc: 'Checks service health, CPU/RAM/disk & S3 quotas every 15m', file: 'infra/jenkins/Jenkinsfile.monitor' },
  { name: 'fleet-core-service-control', desc: 'Start / stop / restart any microservice per tenant stack', file: 'infra/jenkins/Jenkinsfile.service-control' },
  { name: 'fleet-core-scale-resources', desc: 'Increase Memory MB, CPU, replicas, & RDS machine/disk size', file: 'infra/jenkins/Jenkinsfile.scale-resources' },
  { name: 'fleet-core-s3-upgrade', desc: 'Upgrade client S3 prefix quota GB & enable Intelligent-Tiering', file: 'infra/jenkins/Jenkinsfile.s3-upgrade' },
  { name: 'fleet-core-geofence-config', desc: 'Reconfigure 0.5mi radius, 5m dwell wait & battery mode live', file: 'infra/jenkins/Jenkinsfile.geofence-config' },
];

export function OpsTenantsPage({ onTenantsChanged }: { onTenantsChanged: () => void }) {
  const [tenants, setTenants] = useState<any[]>([]);
  const [events, setEvents] = useState<any[]>([]);
  const [newName, setNewName] = useState('');
  const [newQuota, setNewQuota] = useState(100);
  const [newTier, setNewTier] = useState<'shared' | 'dedicated'>('shared');

  const [geoRadius, setGeoRadius] = useState(0.5);
  const [geoDwell, setGeoDwell] = useState(5);
  const [geoDebounce, setGeoDebounce] = useState(3);
  const [geoBattery, setGeoBattery] = useState('balanced');
  const [msg, setMsg] = useState<string | null>(null);

  async function load() {
    const [tRes, eRes] = await Promise.all([api.tenants(), api.opsEvents()]);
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
    load().catch(() => {});
  }, []);

  async function createFleet(e: React.FormEvent) {
    e.preventDefault();
    if (!newName.trim()) return;
    await api.createTenant({ name: newName.trim(), s3QuotaGb: Number(newQuota), serviceTier: newTier });
    setNewName('');
    setMsg('New isolated fleet/client tenant created with dedicated S3 prefix!');
    await load();
    onTenantsChanged();
  }

  async function upgradeQuota(slug: string, currentGb: number) {
    const next = currentGb + 100;
    await api.upgradeS3Quota(slug, next);
    setMsg(`Upgraded S3 quota for "${slug}" to ${next} GB (INTELLIGENT_TIERING).`);
    await load();
  }

  async function boostMemory(t: any) {
    const nextMem = t.memoryLimitMb + 1024;
    await api.scaleResources(t.slug, {
      memoryLimitMb: nextMem,
      cpuLimitMillicores: t.cpuLimitMillicores + 500,
      serviceTier: 'dedicated',
    });
    setMsg(`Scaled "${t.slug}" compute to ${nextMem} MB RAM / ${t.cpuLimitMillicores + 500}m CPU.`);
    await load();
  }

  async function saveGeofence() {
    await api.updateGeofence('all', {
      geofenceRadiusMiles: Number(geoRadius),
      geofenceDwellMinutes: Number(geoDwell),
      geofenceCheckoutDebounceMinutes: Number(geoDebounce),
      geofenceBatteryMode: geoBattery,
    });
    setMsg(`Updated geofence globally (${geoRadius} mi radius, ${geoDwell} min dwell wait, ${geoBattery}).`);
    await load();
  }

  return (
    <div className="space-y-6">
      <div>
        <div className="text-[11px] uppercase tracking-[0.2em] text-cyan-400 font-semibold">Cloud Control Plane</div>
        <h1 className="text-2xl font-bold text-white mt-0.5">Multi-Tenant Fleets, S3 Quotas & Jenkins Ops</h1>
        <p className="text-sm text-slate-400 mt-1">
          Keep every client independent with isolated S3 prefixes, upgradable storage quotas, resizable compute, and Jenkins-controlled geofence parameters.
        </p>
      </div>

      {msg && (
        <div className="rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-200 px-4 py-3 text-sm">
          {msg}
        </div>
      )}

      {/* Create Tenant */}
      <form onSubmit={createFleet} className="card p-5 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
        <div>
          <label className="text-xs text-slate-400 block mb-1">New Client / Fleet Name</label>
          <input className="fc-input" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="e.g. Apex Freight LLC" required />
        </div>
        <div>
          <label className="text-xs text-slate-400 block mb-1">Starting S3 Quota (GB)</label>
          <input type="number" className="fc-input" value={newQuota} onChange={(e) => setNewQuota(Number(e.target.value))} />
        </div>
        <div>
          <label className="text-xs text-slate-400 block mb-1">Service Isolation Tier</label>
          <select className="fc-input" value={newTier} onChange={(e) => setNewTier(e.target.value as any)}>
            <option value="shared">Shared Core Cluster (Isolated S3 Prefix)</option>
            <option value="dedicated">Dedicated Tenant Services</option>
          </select>
        </div>
        <button className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-blue-600 to-cyan-500 text-white py-2.5 text-sm font-semibold">
          <Plus className="w-4 h-4" /> Provision Client Space
        </button>
      </form>

      {/* Tenants Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {tenants.map((t) => {
          const usedMb = t.s3UsedBytes / (1024 * 1024);
          const pct = Math.min(100, Math.round((t.s3UsedBytes / (t.s3QuotaGb * 1024 * 1024 * 1024)) * 1000) / 10);
          return (
            <div key={t.id} className="card p-5 space-y-4">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-600 to-cyan-500 flex items-center justify-center text-white">
                    <Building2 className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="font-bold text-white">{t.name}</div>
                    <div className="text-xs font-mono text-cyan-400">{t.s3Prefix}</div>
                  </div>
                </div>
                <span className={`text-[11px] px-2.5 py-0.5 rounded-full capitalize ${t.serviceTier === 'dedicated' ? 'bg-purple-500/20 text-purple-300' : 'bg-white/10 text-slate-300'}`}>
                  {t.serviceTier}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-xl bg-white/5 p-2"><div className="text-white font-bold">{t.vehicleCount}</div><div className="text-slate-400">Trucks</div></div>
                <div className="rounded-xl bg-white/5 p-2"><div className="text-white font-bold">{t.documentCount}</div><div className="text-slate-400">Permits</div></div>
                <div className="rounded-xl bg-white/5 p-2"><div className="text-white font-bold">{t.tripCount}</div><div className="text-slate-400">Trips</div></div>
              </div>

              <div>
                <div className="flex items-center justify-between text-xs mb-1">
                  <span className="text-slate-400 flex items-center gap-1"><HardDrive className="w-3.5 h-3.5 text-cyan-400" /> S3 Storage Quota</span>
                  <span className="text-slate-200 tabular-nums">{usedMb.toFixed(1)} MB / {t.s3QuotaGb} GB ({pct}%)</span>
                </div>
                <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                  <div className="h-full bg-gradient-to-r from-blue-500 to-cyan-400" style={{ width: `${Math.max(2, pct)}%` }} />
                </div>
              </div>

              <div className="flex items-center justify-between text-xs text-slate-400">
                <span className="flex items-center gap-1"><Cpu className="w-3.5 h-3.5 text-emerald-400" /> {t.memoryLimitMb} MB RAM • {t.cpuLimitMillicores}m CPU</span>
                <div className="flex gap-2">
                  <button onClick={() => api.recalcS3(t.slug).then(load)} className="px-2.5 py-1 rounded-lg bg-white/5 hover:bg-white/10 text-slate-300">
                    <RefreshCw className="w-3 h-3" />
                  </button>
                  <button onClick={() => upgradeQuota(t.slug, t.s3QuotaGb)} className="px-2.5 py-1 rounded-lg bg-cyan-500/20 text-cyan-300 hover:bg-cyan-500/30 font-medium">
                    +100 GB S3
                  </button>
                  <button onClick={() => boostMemory(t)} className="px-2.5 py-1 rounded-lg bg-purple-500/20 text-purple-300 hover:bg-purple-500/30 font-medium">
                    +1 GB RAM
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Geofence Parameter Control (mirrored by Jenkins job) */}
      <div className="card p-6 space-y-4">
        <div className="flex items-center justify-between">
          <div>
            <h2 className="font-semibold text-white flex items-center gap-2">
              <Radio className="w-4 h-4 text-cyan-400" />
              Geofence Auto Check-In / Out Parameters (Jenkins Mirror)
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Prevent false highway drive-by check-ins by requiring drivers to wait inside the radius before check-in triggers.
            </p>
          </div>
          <button onClick={saveGeofence} className="rounded-xl bg-cyan-500/20 border border-cyan-500/30 hover:bg-cyan-500/30 text-cyan-200 px-4 py-2 text-xs font-semibold">
            Apply Live to All Devices
          </button>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-4 gap-3.5">
          <div>
            <label className="text-xs text-slate-400 block mb-1">Radius (miles)</label>
            <input type="number" step="0.1" className="fc-input" value={geoRadius} onChange={(e) => setGeoRadius(Number(e.target.value))} />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Wait Dwell Time (min)</label>
            <input type="number" className="fc-input" value={geoDwell} onChange={(e) => setGeoDwell(Number(e.target.value))} />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Check-Out Debounce (min)</label>
            <input type="number" className="fc-input" value={geoDebounce} onChange={(e) => setGeoDebounce(Number(e.target.value))} />
          </div>
          <div>
            <label className="text-xs text-slate-400 block mb-1">Battery Profile</label>
            <select className="fc-input" value={geoBattery} onChange={(e) => setGeoBattery(e.target.value)}>
              <option value="low_power">Low Power (Best Battery)</option>
              <option value="balanced">Balanced (Recommended)</option>
              <option value="high_accuracy">High Accuracy</option>
            </select>
          </div>
        </div>
      </div>

      {/* Jenkins Pipelines Catalog + Ops Audit */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="card p-5 space-y-3">
          <h2 className="font-semibold text-white flex items-center gap-2">
            <Terminal className="w-4 h-4 text-cyan-400" />
            Jenkins Automation Jobs (`infra/jenkins/`)
          </h2>
          {JENKINS_JOBS.map((j) => (
            <div key={j.name} className="rounded-xl bg-white/5 border border-white/5 p-3 flex items-start justify-between gap-3">
              <div>
                <div className="font-mono text-xs font-semibold text-cyan-300">{j.name}</div>
                <div className="text-xs text-slate-400 mt-0.5">{j.desc}</div>
              </div>
              <ArrowUpRight className="w-4 h-4 text-slate-500 shrink-0" />
            </div>
          ))}
        </div>

        <div className="card p-5 space-y-3">
          <h2 className="font-semibold text-white">Ops & Scaling Audit Log</h2>
          {events.length === 0 ? (
            <div className="text-xs text-slate-400 py-8 text-center">No scaling or quota events yet.</div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {events.map((ev) => (
                <div key={ev.id} className="rounded-xl bg-white/5 p-3 text-xs flex items-center justify-between">
                  <div>
                    <span className="font-mono text-cyan-300">{ev.action}</span> → <span className="text-white">{ev.target}</span>
                    <div className="text-[11px] text-slate-400 mt-0.5">via {ev.source} • {ev.triggeredBy}</div>
                  </div>
                  <span className="text-[11px] text-slate-500">{new Date(ev.createdAt).toLocaleTimeString()}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
