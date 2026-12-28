import React, { useEffect, useState } from 'react';
import { Bell, RefreshCw, CheckCircle2, AlertTriangle, XCircle } from 'lucide-react';
import { api } from '../lib/api';

export function RemindersPage() {
  const [alerts, setAlerts] = useState<any[]>([]);
  const [rules, setRules] = useState<any[]>([]);
  const [severityFilter, setSeverityFilter] = useState('');
  const [scanning, setScanning] = useState(false);
  const [scanResult, setScanResult] = useState<string | null>(null);

  async function load() {
    const [aRes, rRes] = await Promise.all([api.alerts(severityFilter), api.reminderRules()]);
    setAlerts(aRes.items || []);
    setRules(rRes.items || []);
  }

  useEffect(() => {
    load().catch(() => {});
  }, [severityFilter]);

  async function triggerScan() {
    setScanning(true);
    setScanResult(null);
    try {
      const res = await api.runReminderScan();
      setScanResult(`Scanned ${res.scanned} documents — ${res.created} new alert(s) created (${res.emailed} email(s) sent).`);
      await load();
    } catch (e: any) {
      setScanResult(`Scan failed: ${e.message}`);
    } finally {
      setScanning(false);
    }
  }

  async function ack(id: string) {
    await api.acknowledgeAlert(id);
    await load();
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Expiration Reminders & Alerts</h1>
          <p className="text-sm text-slate-500 mt-1">
            Automated daily cloud scanner checks all 1,000+ trucks for expiring permits, insurance, and inspections.
          </p>
        </div>
        <button
          onClick={triggerScan}
          disabled={scanning}
          className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-4 py-2.5 text-sm font-medium disabled:opacity-50"
        >
          <RefreshCw className={`w-4 h-4 ${scanning ? 'animate-spin' : ''}`} />
          {scanning ? 'Scanning Fleet...' : 'Run Expiration Scan Now'}
        </button>
      </div>

      {scanResult && (
        <div className="rounded-xl bg-blue-50 border border-blue-200 text-blue-800 px-4 py-3 text-sm">
          {scanResult}
        </div>
      )}

      {/* Rules Summary */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {rules.map((r) => (
          <div key={r.id} className="card p-5">
            <div className="flex items-center justify-between">
              <div className="font-semibold text-slate-900 text-sm flex items-center gap-2">
                <Bell className="w-4 h-4 text-blue-600" />
                {r.name}
              </div>
              <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 font-medium">
                Active
              </span>
            </div>
            <div className="text-xs text-slate-500 mt-2">
              Milestones (days before expiry):{' '}
              <span className="font-medium text-slate-700">{(r.leadDays || []).join(', ')}</span>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Channels: <span className="font-medium text-slate-700">{(r.channels || []).join(', ')}</span>
            </div>
            <div className="text-xs text-slate-500 mt-1">
              Recipients: <span className="font-medium text-slate-700">{(r.recipientEmails || []).join(', ')}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Filters */}
      <div className="flex items-center gap-2">
        {['', 'expired', 'critical', 'warning'].map((sev) => (
          <button
            key={sev || 'all'}
            onClick={() => setSeverityFilter(sev)}
            className={`px-3.5 py-1.5 rounded-full text-xs font-medium transition ${
              severityFilter === sev
                ? 'bg-slate-900 text-white'
                : 'bg-white border border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            {sev ? sev.charAt(0).toUpperCase() + sev.slice(1) : 'All Alerts'}
          </button>
        ))}
      </div>

      {/* Alert Feed */}
      <div className="card divide-y divide-slate-100">
        {alerts.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No alerts yet. Click <strong>Run Expiration Scan Now</strong> to check all documents.
          </div>
        ) : (
          alerts.map((a) => (
            <div key={a.id} className="p-4 flex items-start justify-between gap-4">
              <div className="flex items-start gap-3">
                {a.severity === 'expired' ? (
                  <XCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0 mt-0.5" />
                )}
                <div>
                  <div className="text-sm font-semibold text-slate-900">{a.title}</div>
                  <div className="text-xs text-slate-600 mt-0.5">{a.message}</div>
                  <div className="flex items-center gap-2 mt-1.5 text-[11px] text-slate-400">
                    <span className="uppercase">{a.channel}</span>
                    <span>•</span>
                    <span>{new Date(a.sentAt).toLocaleString()}</span>
                  </div>
                </div>
              </div>
              {a.status === 'acknowledged' ? (
                <span className="inline-flex items-center gap-1 text-xs text-emerald-600 font-medium shrink-0">
                  <CheckCircle2 className="w-4 h-4" /> Ack
                </span>
              ) : (
                <button
                  onClick={() => ack(a.id)}
                  className="text-xs font-medium px-3 py-1.5 rounded-lg border border-slate-200 hover:bg-slate-50 shrink-0"
                >
                  Acknowledge
                </button>
              )}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
