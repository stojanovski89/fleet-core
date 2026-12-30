const API_BASE = import.meta.env.VITE_API_BASE_URL || '';

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers: Record<string, string> = {
    ...(init?.headers as Record<string, string>),
  };
  if (!(init?.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  // Uses separate HttpOnly cookie (`sb1_control_session`) — isolated from client sessions!
  const resp = await fetch(`${API_BASE}${path}`, {
    ...init,
    credentials: 'include',
    headers,
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({ error: resp.statusText }));
    throw new Error(err.error || `Request failed (${resp.status})`);
  }
  return resp.json();
}

export const controlApi = {
  // Separate Platform Admin Auth
  me: () => request<any>('/api/auth/platform/me'),
  login: (body: { email: string; password: string; totpCode?: string }) =>
    request<any>('/api/auth/platform/login', { method: 'POST', body: JSON.stringify(body) }),
  logout: () => request<any>('/api/auth/platform/logout', { method: 'POST' }),

  // Monitoring & Per-Client Container Stacks
  monitorStacks: () => request<any>('/api/ops/monitor/stacks'),
  tenants: () => request<any>('/api/ops/tenants'),
  createTenant: (body: any) => request<any>('/api/ops/tenants', { method: 'POST', body: JSON.stringify(body) }),
  updateEntitlements: (
    slug: string,
    body: {
      permitVault?: 'active' | 'inactive' | 'trial' | 'suspended';
      dropBridge?: 'active' | 'inactive' | 'trial' | 'suspended';
      deploymentMode?: 'dedicated_container' | 'shared';
    },
  ) => request<any>(`/api/ops/tenants/${slug}/entitlements`, { method: 'PUT', body: JSON.stringify(body) }),
  addDomain: (slug: string, body: { domain: string; isPrimary?: boolean; autoVerify?: boolean }) =>
    request<any>(`/api/ops/tenants/${slug}/domains`, { method: 'POST', body: JSON.stringify(body) }),
  upgradeS3Quota: (slug: string, s3QuotaGb: number) =>
    request<any>(`/api/ops/tenants/${slug}/s3-quota`, {
      method: 'PUT',
      body: JSON.stringify({ s3QuotaGb, storageClass: 'INTELLIGENT_TIERING' }),
    }),
  recalcS3: (slug: string) => request<any>(`/api/ops/tenants/${slug}/s3-recalc`, { method: 'POST' }),
  scaleResources: (slug: string, body: any) =>
    request<any>(`/api/ops/tenants/${slug}/resources`, { method: 'PUT', body: JSON.stringify(body) }),
  updateGeofence: (slug: string, body: any) =>
    request<any>(`/api/ops/tenants/${slug}/geofence`, { method: 'PUT', body: JSON.stringify(body) }),
  opsEvents: () => request<any>('/api/ops/events'),
};
