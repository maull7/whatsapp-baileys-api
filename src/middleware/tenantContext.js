/**
 * Middleware konteks tenant tanpa API key.
 * Default menggunakan tenant "default", atau opsional via header X-Tenant-ID / query ?tenant_id=.
 */
function tenantContext(req, res, next) {
  const raw = req.headers["x-tenant-id"] || req.query.tenant_id || "default";
  const cleaned = String(raw).replace(/[^a-zA-Z0-9_-]/g, "").trim().toLowerCase();
  req.tenantId = cleaned || "default";
  next();
}

module.exports = tenantContext;
