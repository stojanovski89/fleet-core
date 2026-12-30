const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

// In production, tenant is bound strictly to window.location.hostname (custom domain).
// On localhost, developers can select a seeded custom domain to test multi-client isolation.
export function getActiveDomain(): string {
  const host = window.location.hostname.toLowerCase();
  if (host !== 'localhost' && host !== '127.0.0.1') {
    return host;
  }
  const urlParam = new URLSearchParams(window.location.search).get('domain');
  if (urlParam) {
    sessionStorage.setItem('sb1_dev_domain', urlParam.toLowerCase());
    return urlParam.toLowerCase();
  }
  return sessionStorage.getItem('sb1_dev_domain') || 'express.stonebridgeone.local';
}

export function setDevDomain(domain: string) {
  sessionStorage.setItem('sb1_dev_domain', domain.toLowerCase());
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    'X-Tenant-Domain': getActiveDomain(),
    ...(init?.headers as Record<string, string>),
  };
  if (!(init?.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  // Zero localStorage tokens: authentication travels exclusively in HttpOnly Secure cookies!
  const resp = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });

  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    const error = new Error(err.error || `Request failed (${resp.status})`) as Error & {
      code?: string;
      status?: number;
    };
    error.code = err.code;
    error.status = resp.status;
    throw error;
  }
  return resp.json();
}

export const clientApi = {
  // Custom-domain discovery & Auth
  tenantContext: () => request<any>('/api/auth/tenant-context'),
  me: () => request<any>('/api/auth/me'),
  login: (body: { email: string; password: string; totpCode?: string }) =>
    request<any>('/api/auth/login', { method: 'POST', body: JSON.stringify(body) }),
  loginMfa: (body: { mfaChallengeToken: string; totpCode: string }) =>
    request<any>('/api/auth/login/mfa', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<any>('/api/auth/logout', { method: 'POST' }),
  mfaSetup: () => request<any>('/api/auth/mfa/setup', { method: 'POST' }),
  mfaVerify: (code: string) =>
    request<any>('/api/auth/mfa/verify', { method: 'POST', body: JSON.stringify({ code }) }),
  users: () => request<any>('/api/auth/users'),
  createUser: (body: { email: string; fullName: string; password: string; role: string }) =>
    request<any>('/api/auth/users', { method: 'POST', body: JSON.stringify(body) }),

  // APP 1: Permit Vault
  fleetSummary: () => request<any>('/api/fleet/summary'),
  vehicles: (params: { search?: string; status?: string; page?: number; pageSize?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.status) qs.set('status', params.status);
    qs.set('page', String(params.page || 1));
    qs.set('pageSize', String(params.pageSize || 30));
    return request<any>(`/api/vehicles?${qs.toString()}`);
  },
  createVehicle: (body: any) => request<any>('/api/vehicles', { method: 'POST', body: JSON.stringify(body) }),
  modules: () => request<any>('/api/modules'),
  documents: (params: { search?: string; expiry?: string; page?: number } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.expiry) qs.set('expiry', params.expiry);
    qs.set('page', String(params.page || 1));
    qs.set('pageSize', '40');
    return request<any>(`/api/documents?${qs.toString()}`);
  },
  uploadDocument: (fd: FormData) => request<any>('/api/documents/upload', { method: 'POST', body: fd }),
  deleteDocument: (id: string) => request<any>(`/api/documents/${id}`, { method: 'DELETE' }),
  createRoadsidePass: (body: { unitNumber: string; pin: string; ttlMinutes?: number }) =>
    request<any>('/api/documents/roadside-pass', { method: 'POST', body: JSON.stringify(body) }),
  verifyRoadsidePass: (body: { passCode: string; pin: string }) =>
    request<any>('/api/documents/verify-pass', { method: 'POST', body: JSON.stringify(body) }),
  alerts: (severity?: string) =>
    request<any>(`/api/reminders/alerts${severity ? `?severity=${severity}` : ''}`),
  acknowledgeAlert: (id: string) =>
    request<any>(`/api/reminders/alerts/${id}/acknowledge`, { method: 'POST' }),
  runReminderScan: () => request<any>('/api/reminders/run-scan', { method: 'POST' }),

  // APP 2: Drop Bridge (Driver Uploads + Dispatch + Accounting)
  trips: (params: { search?: string; accountingStatus?: string } = {}) => {
    const qs = new URLSearchParams();
    if (params.search) qs.set('search', params.search);
    if (params.accountingStatus) qs.set('accountingStatus', params.accountingStatus);
    const q = qs.toString();
    return request<any>(`/api/trips${q ? `?${q}` : ''}`);
  },
  complianceCheck: (unitNumber: string) =>
    request<any>(`/api/trips/compliance-check/${encodeURIComponent(unitNumber)}`),
  createTrip: (body: any) => request<any>('/api/trips', { method: 'POST', body: JSON.stringify(body) }),
  updateTrip: (id: string, body: any) =>
    request<any>(`/api/trips/${id}`, { method: 'PUT', body: JSON.stringify(body) }),
  updateAccountingStatus: (id: string, body: { accountingStatus: string; accountingNotes?: string }) =>
    request<any>(`/api/trips/${id}/accounting`, { method: 'PUT', body: JSON.stringify(body) }),
  tripBols: (id: string) => request<any>(`/api/trips/${id}/bols`),
  uploadBol: (tripId: string, fd: FormData) =>
    request<any>(`/api/trips/${tripId}/bols`, { method: 'POST', body: fd }),
  reviewBol: (tripId: string, bolId: string, body: { reviewStatus: string; reviewNotes?: string }) =>
    request<any>(`/api/trips/${tripId}/bols/${bolId}/review`, { method: 'PUT', body: JSON.stringify(body) }),
  settlementPacket: (tripId: string) => request<any>(`/api/trips/${tripId}/settlement-packet`),
  accountingSummary: () => request<any>('/api/trips/accounting/summary'),
  accountingCsvUrl: () => `${API_BASE}/api/trips/accounting/export.csv`,
};
