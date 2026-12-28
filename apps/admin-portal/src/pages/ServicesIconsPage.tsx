import React, { useEffect, useState } from 'react';
import { Plus, Upload, Smartphone, Trash2, Check, Eye, EyeOff } from 'lucide-react';
import { api } from '../lib/api';
import { AVAILABLE_ICON_KEYS, DynamicIcon } from '../components/DynamicIcon';

const COLOR_PRESETS = ['#2563EB', '#059669', '#D97706', '#DC2626', '#7C3AED', '#0891B2', '#EA580C', '#0F172A'];

export function ServicesIconsPage() {
  const [modules, setModules] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('permits');
  const [iconKey, setIconKey] = useState('shield-check');
  const [customIconUrl, setCustomIconUrl] = useState<string | null>(null);
  const [customIconS3Key, setCustomIconS3Key] = useState<string | null>(null);
  const [colorHex, setColorHex] = useState('#2563EB');
  const [scope, setScope] = useState<'vehicle' | 'fleet' | 'both'>('vehicle');
  const [isRequired, setIsRequired] = useState(true);
  const [hasExpiration, setHasExpiration] = useState(true);
  const [leadDaysStr, setLeadDaysStr] = useState('60, 30, 14, 7, 1, 0');

  async function load() {
    setLoading(true);
    try {
      const res = await api.modules();
      setModules(res.items || []);
      setError(null);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load();
  }, []);

  async function handleIconUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const uploaded = await api.uploadIcon(file);
      setCustomIconUrl(uploaded.url);
      setCustomIconS3Key(uploaded.s3Key);
    } catch (err: any) {
      setError(`Icon upload failed: ${err.message}`);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      const reminderLeadDays = leadDaysStr
        .split(',')
        .map((s) => Number(s.trim()))
        .filter((n) => !Number.isNaN(n));
      await api.createModule({
        name: name.trim(),
        description: description.trim() || null,
        category,
        iconKey,
        customIconUrl,
        customIconS3Key,
        colorHex,
        scope,
        isRequired,
        hasExpiration,
        reminderLeadDays,
        sortOrder: modules.length + 1,
        enabledInMobile: true,
      });
      setName('');
      setDescription('');
      setCustomIconUrl(null);
      setCustomIconS3Key(null);
      await load();
    } catch (err: any) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  async function toggleMobile(mod: any) {
    await api.updateModule(mod.id, { enabledInMobile: !mod.enabledInMobile });
    await load();
  }

  async function removeModule(id: string) {
    try {
      await api.deleteModule(id);
      await load();
    } catch (err: any) {
      setError('Cannot delete module that still has documents attached.');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-slate-900">Services & Icons Builder</h1>
        <p className="text-sm text-slate-500 mt-1">
          Add custom permit services, insurance categories, and icons. Changes push directly to the Android app — no APK rebuild needed.
        </p>
      </div>

      {error && (
        <div className="rounded-xl bg-rose-50 border border-rose-200 text-rose-700 px-4 py-3 text-sm">
          {error}
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Builder Form */}
        <form onSubmit={handleCreate} className="card p-6 xl:col-span-2 space-y-5">
          <h2 className="font-semibold text-slate-900 flex items-center gap-2">
            <Plus className="w-4 h-4 text-blue-600" />
            Add New Compliance Service / App Option
          </h2>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Service Name</label>
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Reefer Inspection, NY HUT, Trailer Lease"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                required
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                <option value="permits">Permits</option>
                <option value="insurance">Insurance</option>
                <option value="registration">Registration</option>
                <option value="safety">Safety / Inspection</option>
                <option value="eld_dot">ELD / DOT</option>
                <option value="custom">Custom Service</option>
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="block text-xs font-medium text-slate-600 mb-1">Description</label>
              <input
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Short helper note shown to admins and drivers"
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">Document Scope</label>
              <select
                value={scope}
                onChange={(e) => setScope(e.target.value as any)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm bg-white"
              >
                <option value="vehicle">Per Truck / Trailer</option>
                <option value="fleet">Fleet-Wide (All Trucks)</option>
                <option value="both">Both Vehicle & Fleet</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-600 mb-1">
                Reminder Lead Days (comma separated)
              </label>
              <input
                value={leadDaysStr}
                onChange={(e) => setLeadDaysStr(e.target.value)}
                className="w-full rounded-xl border border-slate-200 px-3 py-2 text-sm"
              />
            </div>
          </div>

          {/* Color & Icon picker */}
          <div className="space-y-3">
            <label className="block text-xs font-medium text-slate-600">Tile Accent Color</label>
            <div className="flex items-center gap-2 flex-wrap">
              {COLOR_PRESETS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setColorHex(hex)}
                  style={{ backgroundColor: hex }}
                  className={`w-8 h-8 rounded-full flex items-center justify-center transition ${
                    colorHex === hex ? 'ring-2 ring-offset-2 ring-slate-900 scale-105' : ''
                  }`}
                >
                  {colorHex === hex && <Check className="w-4 h-4 text-white" />}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-slate-600">
                Built-In Icon Library or Upload Custom Icon (S3)
              </label>
              <label className="cursor-pointer inline-flex items-center gap-1.5 text-xs font-medium text-blue-600 hover:text-blue-700">
                <Upload className="w-3.5 h-3.5" />
                Upload SVG / PNG
                <input type="file" accept=".svg,.png,.webp" className="hidden" onChange={handleIconUpload} />
              </label>
            </div>
            <div className="grid grid-cols-5 sm:grid-cols-10 gap-2">
              {AVAILABLE_ICON_KEYS.map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    setIconKey(key);
                    setCustomIconUrl(null);
                    setCustomIconS3Key(null);
                  }}
                  title={key}
                  className={`p-2.5 rounded-xl border flex items-center justify-center transition ${
                    iconKey === key && !customIconUrl
                      ? 'border-blue-600 bg-blue-50 text-blue-700'
                      : 'border-slate-200 hover:bg-slate-50 text-slate-600'
                  }`}
                >
                  <DynamicIcon iconKey={key} className="w-5 h-5" />
                </button>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-6 text-sm">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={isRequired} onChange={(e) => setIsRequired(e.target.checked)} />
              <span>Required for DOT compliance</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input type="checkbox" checked={hasExpiration} onChange={(e) => setHasExpiration(e.target.checked)} />
              <span>Tracks expiration date</span>
            </label>
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white px-5 py-2.5 text-sm font-medium transition disabled:opacity-50"
          >
            <Plus className="w-4 h-4" />
            {saving ? 'Saving Service...' : 'Create Service & Sync to App'}
          </button>
        </form>

        {/* Live Android Preview */}
        <div className="card p-6 flex flex-col items-center">
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-slate-500 mb-4">
            <Smartphone className="w-4 h-4" />
            Live Android Tile Preview
          </div>
          <div className="w-full max-w-[270px] rounded-[2rem] border-[6px] border-slate-900 bg-slate-50 p-4 shadow-xl">
            <div className="bg-slate-900 text-white rounded-2xl p-3 mb-3">
              <div className="text-[10px] uppercase text-slate-400">Active Truck</div>
              <div className="text-base font-bold">Unit #1042</div>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="rounded-xl bg-white p-3 border-2 border-blue-500 shadow-sm">
                <div
                  className="w-9 h-9 rounded-lg flex items-center justify-center text-white mb-2"
                  style={{ backgroundColor: colorHex }}
                >
                  <DynamicIcon iconKey={iconKey} customIconUrl={customIconUrl} className="w-5 h-5" />
                </div>
                <div className="text-xs font-semibold text-slate-900 line-clamp-2">
                  {name || 'New Service'}
                </div>
                <div className="text-[10px] text-slate-500 mt-0.5 capitalize">{scope}</div>
              </div>
              {modules.slice(0, 3).map((m) => (
                <div key={m.id} className="rounded-xl bg-white p-3 border border-slate-200 opacity-75">
                  <div
                    className="w-9 h-9 rounded-lg flex items-center justify-center text-white mb-2"
                    style={{ backgroundColor: m.colorHex }}
                  >
                    <DynamicIcon iconKey={m.iconKey} customIconUrl={m.customIconUrl} className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-semibold text-slate-800 line-clamp-2">{m.name}</div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Existing Services Grid */}
      <div className="card p-6">
        <h2 className="font-semibold text-slate-900 mb-4">Active Services ({modules.length})</h2>
        {loading ? (
          <div className="text-sm text-slate-500">Loading services...</div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {modules.map((m) => (
              <div key={m.id} className="rounded-xl border border-slate-200 p-4 flex items-start gap-3.5 bg-slate-50/40">
                <div
                  className="w-11 h-11 rounded-xl flex items-center justify-center text-white shrink-0"
                  style={{ backgroundColor: m.colorHex }}
                >
                  <DynamicIcon iconKey={m.iconKey} customIconUrl={m.customIconUrl} className="w-5 h-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="font-semibold text-sm text-slate-900 truncate">{m.name}</div>
                  <div className="text-xs text-slate-500 mt-0.5 line-clamp-1">{m.description || m.category}</div>
                  <div className="flex items-center gap-2 mt-2 flex-wrap">
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-200/70 text-slate-700 capitalize">
                      {m.scope}
                    </span>
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-blue-50 text-blue-700">
                      {m.documentCount ?? 0} docs
                    </span>
                    {m.isRequired && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700">
                        Required
                      </span>
                    )}
                  </div>
                </div>
                <div className="flex flex-col gap-1">
                  <button
                    onClick={() => toggleMobile(m)}
                    title={m.enabledInMobile ? 'Visible in Android App' : 'Hidden from Android App'}
                    className="p-1.5 rounded-lg hover:bg-slate-200 text-slate-600"
                  >
                    {m.enabledInMobile ? <Eye className="w-4 h-4 text-emerald-600" /> : <EyeOff className="w-4 h-4" />}
                  </button>
                  <button
                    onClick={() => removeModule(m.id)}
                    title="Delete service"
                    className="p-1.5 rounded-lg hover:bg-rose-50 text-slate-400 hover:text-rose-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
