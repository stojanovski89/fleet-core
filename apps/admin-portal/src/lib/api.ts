const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem('fleetcore_token');
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };
  if (!(init?.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) headers['Authorization'] = `Bearer ${token}`;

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
  deleteVehicle: (id: string) => request<any>(`/api/vehicles/${id}`, { method: 'DELETE' }),
  bulkImportVehicles: (vehicles: any[]) =>
    request<any>('/api/vehicles/bulk-import', { method: 'POST', body: JSON.stringify({ vehicles }) }),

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

  documents: (params: { search?: string; expiry?: string; serviceModuleId?: string; page?: number }) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.expiry) qs.set('expiry', params.expiry);
    if (params.serviceModuleId) qs.set('serviceModuleId', params.serviceModuleId);
    qs.set('page', String(params.page || 1));
    qs.set('pageSize', '40');
    return request<any>(`/api/documents?${qs.toString()}`);
  },
  uploadDocument: (fd: FormData) => request<any>('/api/documents/upload', { method: 'POST', body: fd }),
  deleteDocument: (id: string) => request<any>(`/api/documents/${id}`, { method: 'DELETE' }),

  alerts: (severity?: string) => {
    const qs = severity ? `?severity=${severity}` : '';
    return request<any>(`/api/reminders/alerts${qs}`);
  },
  acknowledgeAlert: (id: string) =>
    request<any>(`/api/reminders/alerts/${id}/acknowledge`, { method: 'POST' }),
  runReminderScan: () => request<any>('/api/reminders/run-scan', { method: 'POST' }),
  reminderRules: () => request<any>('/api/reminders/rules'),
  authProviders: () => request<any>('/api/auth/providers'),
};
