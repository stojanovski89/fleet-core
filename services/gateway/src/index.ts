import express from 'express';
import cors from 'cors';
import { createProxyMiddleware } from 'http-proxy-middleware';

const app = express();
app.use(cors());

const PORT = Number(process.env.GATEWAY_PORT || 8080);

const SERVICES = {
  auth: process.env.AUTH_SERVICE_URL || 'http://localhost:8081',
  fleet: process.env.FLEET_SERVICE_URL || 'http://localhost:8082',
  documents: process.env.DOCUMENT_SERVICE_URL || 'http://localhost:8083',
  config: process.env.CONFIG_SERVICE_URL || 'http://localhost:8084',
  reminders: process.env.REMINDER_SERVICE_URL || 'http://localhost:8085',
  trips: process.env.TRIPS_SERVICE_URL || 'http://localhost:8086',
  ops: process.env.OPS_SERVICE_URL || 'http://localhost:8087',
};

// Aggregated health check for Admin Portal & AWS ALB target group
app.get('/health', async (_req, res) => {
  const checks = await Promise.all(
    Object.entries(SERVICES).map(async ([name, url]) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 2000);
        const resp = await fetch(`${url}/health`, { signal: controller.signal });
        clearTimeout(timer);
        const data = await resp.json().catch(() => ({}));
        return [name, { status: resp.ok ? 'up' : 'degraded', url, details: data }];
      } catch (err) {
        return [name, { status: 'down', url, error: err instanceof Error ? err.message : 'unreachable' }];
      }
    }),
  );

  const servicesStatus = Object.fromEntries(checks);
  const allUp = Object.values(servicesStatus).every((s: any) => s.status === 'up');
  res.status(allUp ? 200 : 207).json({
    service: 'gateway',
    status: allUp ? 'up' : 'degraded',
    timestamp: new Date().toISOString(),
    services: servicesStatus,
  });
});

// Route requests to domain microservices (pathFilter preserves the full /api/... prefix)
app.use(createProxyMiddleware({ pathFilter: '/api/auth', target: SERVICES.auth, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/vehicles', target: SERVICES.fleet, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/fleet', target: SERVICES.fleet, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/documents', target: SERVICES.documents, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/sync', target: SERVICES.documents, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/config', target: SERVICES.config, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/modules', target: SERVICES.config, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/reminders', target: SERVICES.reminders, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/trips', target: SERVICES.trips, changeOrigin: true }));
app.use(createProxyMiddleware({ pathFilter: '/api/ops', target: SERVICES.ops, changeOrigin: true }));

app.listen(PORT, () => {
  console.log(`[gateway] Fleet Core API Gateway listening on :${PORT}`);
});
