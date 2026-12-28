const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

export function getActiveTenantSlug(): string {
  return localStorage.getItem('fleetcore_tenant_slug') || '';
}

export function setActiveTenantSlug(slug: string) {
  localStorage.setItem('fleetcore_tenant_slug', slug);
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('fleetcore_token');
  const tenant = getActiveTenantSlug();
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };
  if (!(init?.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (tenant) headers['x-tenant-id'] = tenant;

  const resp = await fetch(`${API_BASE}${path}`, { ...init, headers });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || `Request failed (${resp.status})`);
  }
  return resp.json();
}

export const api = {
  health: () => request<any>('/health'),
  summary: () => request<any>('/api/fleet/summary'),
  vehicles: (params: { search?: string; status?: string; page?: number; pageSize?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    qs.set('page', String(params.page || 1));
    qs.set('pageSize', String(params.pageSize || 25));
    return request<any>(`/api/vehicles?${qs.toString()}`);
  },
  createVehicle: (body: any) => request<any>('/api/vehicles', { method: 'POST', body: JSON.stringify(body) }),

  modules: () => request<any>('/api/modules'),
  createModule: (body: any) => request<any>('/api/modules', { method: 'POST', body: JSON.stringify(body) }),
  updateModule: (id: string, body: any) =>
    request<any>(`/api/modules/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  deleteModule: (id: string) => request<any>(`/api/modules/${id}`, { method: 'DELETE' }),
  uploadIcon: (file: File) => {
    const fd = new FormData();
    fd.append('icon', file);
    return request<{ s3Key: string; url: string }>('/api/config/icons/upload', { method: 'POST', body: fd });
  },

  documents: (params: { search?: string; expiry?: string; page?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.expiry) qs.set('expiry', params.expiry);
    qs.set('page', String(params.page || 1));
    qs.set('pageSize', '40');
    return request<any>(`/api/documents?${qs.toString()}`);
  },
  uploadDocument: (fd: FormData) => request<any>('/api/documents/upload', { method: 'POST', body: fd }),
  deleteDocument: (id: string) => request<any>(`/api/documents/${id}`, { method: 'DELETE' }),

  alerts: (severity?: string) => request<any>(`/api/reminders/alerts${severity ? `?severity=${severity}` : ''}`),
  acknowledgeAlert: (id: string) => request<any>(`/api/reminders/alerts/${id}/acknowledge`, { method: 'POST' }),
  runReminderScan: () => request<any>('/api/reminders/run-scan', { method: 'POST' }),
  reminderRules: () => request<any>('/api/reminders/rules'),
  authProviders: () => request<any>('/api/auth/providers'),

  // Service 2: Trips, BOL Scanner, Driver Pay & Accounting
  trips: (search?: string) => request<any>(`/api/trips${search ? `?search=${encodeURIComponent(search)}` : ''}`),
  createTrip: (body: any) => request<any>('/api/trips', { method: 'POST', body: JSON.stringify(body) }),
  updateTrip: (id: string, body: any) => request<any>(`/api/trips/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  tripBols: (id: string) => request<any>(`/api/trips/${id}/bols`),
  uploadBol: (tripId: string, fd: FormData) =>
    request<any>(`/api/trips/${tripId}/bols`, { method: 'POST', body: fd }),
  geofenceEvents: (tripId: string) => request<any>(`/api/trips/${tripId}/geofence-events`),
  simulateGeofence: (tripId: string, body: any) =>
    request<any>(`/api/trips/${tripId}/geofence-event`, { method: 'POST', body: JSON.stringify(body) }),
  accountingSummary: () => request<any>('/api/trips/accounting/summary'),
  accountingCsvUrl: () => `${API_BASE}/api/trips/accounting/export.csv`,

  // Multi-Tenant Ops, S3 Quotas & Jenkins Parameter Control
  tenants: () => request<any>('/api/ops/tenants'),
  createTenant: (body: any) => request<any>('/api/ops/tenants', { method: 'POST', body: JSON.stringify(body) }),
  upgradeS3Quota: (slug: string, s3QuotaGb: number) =>
    request<any>(`/api/ops/tenants/${slug}/s3-quota`, {
      method: 'PUT',
      body: JSON.stringify({ s3QuotaGb, storageClass: 'INTELLIGENT_TIERING', triggeredBy: 'admin_portal' }),
    }),
  recalcS3: (slug: string) => request<any>(`/api/ops/tenants/${slug}/s3-recalc`, { method: 'POST' }),
  scaleResources: (slug: string, body: any) =>
    request<any>(`/api/ops/tenants/${slug}/resources`, { method: 'PUT', body: JSON.stringify({ ...body, triggeredBy: 'admin_portal' }) }),
  updateGeofence: (slug: string, body: any) =>
    request<any>(`/api/ops/tenants/${slug}/geofence`, { method: 'PUT', body: JSON.stringify({ ...body, triggeredBy: 'admin_portal' }) }),
  opsEvents: () => request<any>('/api/ops/events'),
};
