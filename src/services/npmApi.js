/**
 * Nginx Proxy Manager API service for Sun-Panel V2 micro-app (v1.1.0).
 * Features:
 * - Primary + fallback URL automatic failover
 * - Server-side templateReplacements for Authorization Bearer token injection
 * - Audit log retrieval, host enable/disable toggle, SSL manual renew
 * - Live host reachability & latency probe (with safe browser fallback)
 * - Pinned host preferences persisted in dataNode.user (npmPrefs)
 */

export const DEFAULT_NPM_URL = '';
export const INTERNAL_NPM_URL = '';
export const DEFAULT_HTTPS_PORT = '';
export const DEFAULT_HTTP_PORT = '';
export const CACHE_KEY_SNAPSHOT = 'npm_snapshot';

function sanitizePort(value) {
  const digits = String(value ?? '').trim().replace(/[^\d]/g, '');
  if (!digits) return '';
  const num = Number(digits);
  if (!Number.isInteger(num) || num < 1 || num > 65535) return '';
  return String(num);
}

/**
 * Builds the external URL for a proxy host using configurable HTTPS/HTTP ports.
 * Omits the port suffix when empty or matching the standard 443/80 port.
 */
export function buildPublicUrl(host, domain, portOpts = {}) {
  const targetDomain = String(domain || host?.domains?.[0] || '').trim();
  if (!targetDomain) return '';
  const isHttps = Boolean(host?.sslForced || host?.certId);
  const scheme = isHttps ? 'https' : 'http';
  const rawPort = isHttps
    ? (portOpts?.httpsPort !== undefined ? portOpts.httpsPort : DEFAULT_HTTPS_PORT)
    : (portOpts?.httpPort !== undefined ? portOpts.httpPort : DEFAULT_HTTP_PORT);
  const port = sanitizePort(rawPort);
  const isDefaultPort = (isHttps && port === '443') || (!isHttps && port === '80');
  return port && !isDefaultPort ? `${scheme}://${targetDomain}:${port}` : `${scheme}://${targetDomain}`;
}

const HOST_SEGMENTS = {
  proxy: 'proxy-hosts',
  redirection: 'redirection-hosts',
  stream: 'streams',
  dead: 'dead-hosts',
};

export function normalizeUrl(url) {
  const raw = String(url || '').trim();
  if (!raw) return '';
  return raw.replace(/\/+$/, '');
}

export function parseNpmDate(value) {
  if (!value) return null;
  if (typeof value === 'number') return new Date(value);
  let str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/.test(str)) {
    str = str.replace(' ', 'T');
    if (!/[Z+-]\d{0,2}:?\d{0,2}$/.test(str)) {
      str += 'Z';
    }
  }
  const d = new Date(str);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function calcDaysLeft(expiresOn) {
  const d = parseNpmDate(expiresOn);
  if (!d) return null;
  return Math.floor((d.getTime() - Date.now()) / 86400000);
}

export function formatShortDate(value) {
  const d = parseNpmDate(value);
  if (!d) return '-';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function formatDateTime(value) {
  const d = parseNpmDate(value);
  if (!d) return '-';
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

export function formatTime(ts) {
  if (!ts) return '-';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '-';
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

export function getHostStatus(host) {
  if (!host) return 'disabled';
  const enabled = host.enabled === true || host.enabled === 1;
  if (!enabled) return 'disabled';
  if (host.meta && host.meta.nginx_online === false) return 'offline';
  return 'online';
}

function tryParseJson(value) {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed);
  } catch {
    return value;
  }
}

function createApiError(message, status = 0, code = '') {
  const err = new Error(message || 'NPM 请求失败');
  err.status = status;
  err.code = code;
  return err;
}

/**
 * Unwraps Sun-Panel V2 network.request responses robustly across SDK variations.
 */
function unwrapResponse(res) {
  if (res === null || res === undefined) {
    throw createApiError('NPM 接口返回为空');
  }

  let status = 200;
  let payload = res;

  if (typeof res === 'object' && !Array.isArray(res)) {
    const detectedStatus =
      typeof res.statusCode === 'number'
        ? res.statusCode
        : typeof res.status === 'number'
          ? res.status
          : typeof res.httpStatus === 'number'
            ? res.httpStatus
            : null;

    if (detectedStatus !== null) {
      status = detectedStatus;
      if ('data' in res) payload = res.data;
      else if ('body' in res) payload = res.body;
      else if ('response' in res) payload = res.response;
    } else if (typeof res.status === 'string' && res.status === 'OK') {
      return res;
    } else if ('body' in res && ('headers' in res || 'statusText' in res || 'ok' in res)) {
      payload = res.body;
      if (res.ok === false && status < 400) status = 500;
    } else if ('data' in res && ('headers' in res || 'statusText' in res || 'ok' in res)) {
      payload = res.data;
      if (res.ok === false && status < 400) status = 500;
    }
  }

  payload = tryParseJson(payload);

  if (status >= 400) {
    const msg =
      payload?.error?.message ||
      payload?.message ||
      (typeof payload === 'string' ? payload.slice(0, 180) : `HTTP ${status}`);
    throw createApiError(msg, status, payload?.error?.message_i18n || '');
  }

  if (payload && typeof payload === 'object' && !Array.isArray(payload) && payload.error) {
    const errCode = Number(payload.error.code || 0);
    const msg = payload.error.message || payload.error.message_i18n || 'NPM API 错误';
    throw createApiError(msg, errCode || 400, payload.error.message_i18n || '');
  }

  return payload;
}

async function rawRequest(
  spCtx,
  { targetUrl, method = 'GET', headers = {}, body, templateReplacements }
) {
  const request = { targetUrl, method, headers };
  if (body !== undefined) {
    request.body = typeof body === 'string' ? body : JSON.stringify(body);
  }
  const options = { request };
  if (Array.isArray(templateReplacements) && templateReplacements.length > 0) {
    options.templateReplacements = templateReplacements;
  }
  try {
    const res = await spCtx.api.network.request(options);
    return unwrapResponse(res);
  } catch (err) {
    if (err && typeof err.status === 'number' && err.status > 0) {
      throw err;
    }
    const rawMsg = err?.message || String(err || '网络请求失败');
    const isAuth = /401|403|unauthorized|forbidden|invalid token|token expired/i.test(rawMsg);
    const isPerm = err?.name === 'SpNetworkRequestError' && err?.type === 'microApp';
    const message = isPerm ? `网络权限或白名单未放行：${rawMsg}` : rawMsg;
    throw createApiError(message, isAuth ? 401 : 0, err?.type || '');
  }
}

export async function loadConfig(spCtx) {
  try {
    const data = await spCtx.api.dataNode.user.getByKeys('npmConfig', [
      'url',
      'fallbackUrl',
      'httpsPort',
      'httpPort',
      'identity',
      'secret',
    ]);
    if (!data || typeof data !== 'object') {
      return {
        url: '',
        fallbackUrl: '',
        httpsPort: '',
        httpPort: '',
        identity: '',
        secret: '',
        configured: false,
      };
    }
    const url = data.url ? normalizeUrl(data.url) : '';
    const fallbackUrl = data.fallbackUrl ? normalizeUrl(data.fallbackUrl) : '';
    const httpsPort = data.httpsPort ? sanitizePort(data.httpsPort) : '';
    const httpPort = data.httpPort ? sanitizePort(data.httpPort) : '';
    const identity = data.identity ? String(data.identity).trim() : '';
    const secret = data.secret ? String(data.secret) : '';
    return {
      url,
      fallbackUrl,
      httpsPort,
      httpPort,
      identity,
      secret,
      configured: Boolean(url && identity && secret),
    };
  } catch {
    return {
      url: '',
      fallbackUrl: '',
      httpsPort: '',
      httpPort: '',
      identity: '',
      secret: '',
      configured: false,
    };
  }
}

export async function saveConfig(spCtx, { url, fallbackUrl, httpsPort, httpPort, identity, secret }) {
  const normalized = {
    url: normalizeUrl(url),
    fallbackUrl: normalizeUrl(fallbackUrl),
    httpsPort: sanitizePort(httpsPort),
    httpPort: sanitizePort(httpPort),
    identity: String(identity || '').trim(),
    secret: String(secret || ''),
  };
  await spCtx.api.dataNode.user.setByKeys('npmConfig', normalized);
  await clearAuthToken(spCtx);
  return normalized;
}

export async function clearAuthToken(spCtx) {
  try {
    await spCtx.api.dataNode.user.setByKeys('npmAuth', { token: '', expires: '' });
  } catch {
    // ignore
  }
}

async function loadAuthToken(spCtx) {
  try {
    const data = await spCtx.api.dataNode.user.getByKeys('npmAuth', ['token', 'expires']);
    if (!data || !data.token) return null;
    return {
      token: String(data.token),
      expires: data.expires ? String(data.expires) : '',
    };
  } catch {
    return null;
  }
}

export async function loadPinnedIds(spCtx) {
  try {
    const data = await spCtx.api.dataNode.user.getByKey('npmPrefs', 'pinnedIds');
    if (Array.isArray(data)) {
      return data.map((x) => Number(x)).filter((x) => Number.isFinite(x));
    }
    return [];
  } catch {
    return [];
  }
}

export async function savePinnedIds(spCtx, ids) {
  const clean = [...new Set((ids || []).map((x) => Number(x)).filter((x) => Number.isFinite(x)))];
  await spCtx.api.dataNode.user.setByKey('npmPrefs', 'pinnedIds', clean);
  return clean;
}

function isAuthError(err) {
  return err?.status === 401 || err?.status === 403;
}

function isPermissionError(err) {
  return err?.code === 'microApp';
}

async function withFailover(config, fn) {
  const primary = normalizeUrl(config.url);
  const fallback = normalizeUrl(config.fallbackUrl);
  const candidates = [primary];
  if (fallback && fallback !== primary) {
    candidates.push(fallback);
  }
  let lastErr;
  for (let i = 0; i < candidates.length; i++) {
    const activeUrl = candidates[i];
    try {
      const value = await fn(activeUrl);
      return { value, activeUrl, usedFallback: i > 0 };
    } catch (err) {
      lastErr = err;
      // Do not failover on authentication errors — credentials are wrong regardless of URL.
      if (isAuthError(err) || err?.status === 400) {
        throw err;
      }
      // Continue to fallback on network/timeout/5xx/permission errors.
    }
  }
  throw lastErr;
}

export async function authenticate(spCtx, config, baseUrlOverride = '', { persist = true } = {}) {
  const baseUrl = normalizeUrl(baseUrlOverride || config.url);
  const res = await rawRequest(spCtx, {
    targetUrl: `${baseUrl}/api/tokens`,
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: {
      identity: String(config.identity || '').trim(),
      secret: String(config.secret || ''),
    },
  });

  const token = res?.token;
  const expires = res?.expires || '';
  if (!token) {
    throw createApiError('登录成功但未返回 token', 401);
  }

  if (persist) {
    try {
      await spCtx.api.dataNode.user.setByKeys('npmAuth', { token, expires });
    } catch {
      // non-fatal
    }
  }
  return { token, expires };
}

export async function ensureValidToken(spCtx, config, baseUrl, forceRefresh = false) {
  if (!forceRefresh) {
    const cached = await loadAuthToken(spCtx);
    if (cached?.token) {
      const expDate = parseNpmDate(cached.expires);
      if (!expDate || expDate.getTime() - Date.now() > 5 * 60 * 1000) {
        return cached.token;
      }
    }
  }
  const fresh = await authenticate(spCtx, config, baseUrl, { persist: true });
  return fresh.token;
}

/**
 * Authenticated request using Sun-Panel server-side templateReplacements
 * so the Bearer token is injected by the backend without exposing raw credentials.
 */
async function fetchAuthed(spCtx, baseUrl, path, { method = 'GET', body, extraHeaders = {} } = {}) {
  return rawRequest(spCtx, {
    targetUrl: `${baseUrl}${path}`,
    method,
    headers: {
      Authorization: 'Bearer {{token}}',
      Accept: 'application/json',
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...extraHeaders,
    },
    body,
    templateReplacements: [
      {
        placeholder: '{{token}}',
        fields: ['headers'],
        dataNodeKey: 'npmAuth.token',
      },
    ],
  });
}

function fetchWithDirectToken(spCtx, baseUrl, token, path) {
  return rawRequest(spCtx, {
    targetUrl: `${baseUrl}${path}`,
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: 'application/json',
    },
  });
}

function normalizeProxyHost(h) {
  const status = getHostStatus(h);
  const cert = h.certificate || null;
  const certDays = cert?.expires_on ? calcDaysLeft(cert.expires_on) : null;
  return {
    id: h.id,
    kind: 'proxy',
    status,
    enabled: h.enabled === true || h.enabled === 1,
    domains: Array.isArray(h.domain_names) ? h.domain_names : [],
    forwardScheme: h.forward_scheme || 'http',
    forwardHost: h.forward_host || '',
    forwardPort: h.forward_port || '',
    sslForced: Boolean(h.ssl_forced),
    http2: Boolean(h.http2_support),
    websocket: Boolean(h.allow_websocket_upgrade),
    caching: Boolean(h.caching_enabled),
    blockExploits: Boolean(h.block_exploits),
    hsts: Boolean(h.hsts_enabled),
    accessListId: h.access_list_id || 0,
    accessListName: h.access_list?.name || '',
    certId: h.certificate_id || 0,
    certName: cert?.nice_name || '',
    certExpires: cert?.expires_on || '',
    certDaysLeft: certDays,
    error: h.meta?.nginx_err || '',
    createdOn: h.created_on || '',
    modifiedOn: h.modified_on || '',
  };
}

function normalizeRedirectionHost(h) {
  const status = getHostStatus(h);
  const cert = h.certificate || null;
  return {
    id: h.id,
    kind: 'redirection',
    status,
    enabled: h.enabled === true || h.enabled === 1,
    domains: Array.isArray(h.domain_names) ? h.domain_names : [],
    forwardScheme: h.forward_scheme || 'auto',
    forwardDomain: h.forward_domain_name || '',
    forwardHttpCode: h.forward_http_code || 301,
    preservePath: Boolean(h.preserve_path),
    sslForced: Boolean(h.ssl_forced),
    http2: Boolean(h.http2_support),
    certName: cert?.nice_name || '',
    certExpires: cert?.expires_on || '',
    certDaysLeft: cert?.expires_on ? calcDaysLeft(cert.expires_on) : null,
    error: h.meta?.nginx_err || '',
    modifiedOn: h.modified_on || '',
  };
}

function normalizeStream(s) {
  const status = getHostStatus(s);
  return {
    id: s.id,
    kind: 'stream',
    status,
    enabled: s.enabled === true || s.enabled === 1,
    incomingPort: s.incoming_port,
    forwardingHost: s.forwarding_host || '',
    forwardingPort: s.forwarding_port,
    tcp: Boolean(s.tcp_forwarding),
    udp: Boolean(s.udp_forwarding),
    certName: s.certificate?.nice_name || '',
    error: s.meta?.nginx_err || '',
    modifiedOn: s.modified_on || '',
  };
}

function normalizeDeadHost(d) {
  const status = getHostStatus(d);
  const cert = d.certificate || null;
  return {
    id: d.id,
    kind: 'dead',
    status,
    enabled: d.enabled === true || d.enabled === 1,
    domains: Array.isArray(d.domain_names) ? d.domain_names : [],
    sslForced: Boolean(d.ssl_forced),
    http2: Boolean(d.http2_support),
    certName: cert?.nice_name || '',
    certExpires: cert?.expires_on || '',
    certDaysLeft: cert?.expires_on ? calcDaysLeft(cert.expires_on) : null,
    error: d.meta?.nginx_err || '',
    modifiedOn: d.modified_on || '',
  };
}

function normalizeCert(c) {
  const daysLeft = calcDaysLeft(c.expires_on);
  let state = 'valid';
  if (daysLeft !== null) {
    if (daysLeft < 0) state = 'expired';
    else if (daysLeft <= 14) state = 'expiring';
    else if (daysLeft <= 30) state = 'warning';
  }
  return {
    id: c.id,
    name: c.nice_name || (c.domain_names || [])[0] || `Cert #${c.id}`,
    provider: c.provider || 'other',
    domains: Array.isArray(c.domain_names) ? c.domain_names : [],
    expiresOn: c.expires_on || '',
    daysLeft,
    state,
    createdOn: c.created_on || '',
    modifiedOn: c.modified_on || '',
  };
}

function normalizeAuditLog(entry) {
  const meta = entry?.meta || {};
  let targetLabel = '';
  if (Array.isArray(meta.domain_names) && meta.domain_names.length > 0) {
    targetLabel = meta.domain_names.join(', ');
  } else if (meta.nice_name) {
    targetLabel = meta.nice_name;
  } else if (meta.incoming_port) {
    targetLabel = `:${meta.incoming_port} → ${meta.forwarding_host || ''}:${meta.forwarding_port || ''}`;
  } else if (meta.name) {
    targetLabel = meta.name;
  } else if (meta.email) {
    targetLabel = meta.email;
  } else if (entry.object_id) {
    targetLabel = `#${entry.object_id}`;
  }
  const u = entry?.user;
  return {
    id: entry.id,
    createdOn: entry.created_on || '',
    action: entry.action || '',
    objectType: entry.object_type || '',
    objectId: entry.object_id || 0,
    targetLabel,
    userName: u?.nickname || u?.name || u?.email || `User #${entry.user_id || 0}`,
  };
}

export async function fetchNpmOverview(spCtx, { forceAuth = false } = {}) {
  const config = await loadConfig(spCtx);
  if (!config.configured) {
    throw createApiError('尚未配置 Nginx Proxy Manager 地址与账号', 0, 'NOT_CONFIGURED');
  }

  const { value: raw, activeUrl, usedFallback } = await withFailover(config, async (baseUrl) => {
    await ensureValidToken(spCtx, config, baseUrl, forceAuth);
    const runAll = async () => {
      const [health, reports, proxyRaw, redirRaw, streamRaw, deadRaw, certRaw, auditRaw] =
        await Promise.all([
          fetchAuthed(spCtx, baseUrl, '/api/').catch(() => null),
          fetchAuthed(spCtx, baseUrl, '/api/reports/hosts').catch(() => null),
          fetchAuthed(spCtx, baseUrl, '/api/nginx/proxy-hosts?expand=certificate,access_list'),
          fetchAuthed(spCtx, baseUrl, '/api/nginx/redirection-hosts?expand=certificate'),
          fetchAuthed(spCtx, baseUrl, '/api/nginx/streams?expand=certificate'),
          fetchAuthed(spCtx, baseUrl, '/api/nginx/dead-hosts?expand=certificate'),
          fetchAuthed(spCtx, baseUrl, '/api/nginx/certificates'),
          fetchAuthed(spCtx, baseUrl, '/api/audit-log?expand=user').catch(() => []),
        ]);
      return { health, reports, proxyRaw, redirRaw, streamRaw, deadRaw, certRaw, auditRaw };
    };

    try {
      return await runAll();
    } catch (err) {
      if (!forceAuth && isAuthError(err)) {
        await ensureValidToken(spCtx, config, baseUrl, true);
        return await runAll();
      }
      throw err;
    }
  });

  const proxyHosts = (Array.isArray(raw.proxyRaw) ? raw.proxyRaw : []).map(normalizeProxyHost);
  const redirectionHosts = (Array.isArray(raw.redirRaw) ? raw.redirRaw : []).map(normalizeRedirectionHost);
  const streams = (Array.isArray(raw.streamRaw) ? raw.streamRaw : []).map(normalizeStream);
  const deadHosts = (Array.isArray(raw.deadRaw) ? raw.deadRaw : []).map(normalizeDeadHost);
  const certificates = (Array.isArray(raw.certRaw) ? raw.certRaw : []).map(normalizeCert);
  const auditLogs = (Array.isArray(raw.auditRaw) ? raw.auditRaw : [])
    .slice(0, 50)
    .map(normalizeAuditLog);

  const rank = { offline: 0, online: 1, disabled: 2 };
  proxyHosts.sort(
    (a, b) => rank[a.status] - rank[b.status] || (a.domains[0] || '').localeCompare(b.domains[0] || '')
  );
  redirectionHosts.sort(
    (a, b) => rank[a.status] - rank[b.status] || (a.domains[0] || '').localeCompare(b.domains[0] || '')
  );
  streams.sort(
    (a, b) => rank[a.status] - rank[b.status] || a.incomingPort - b.incomingPort
  );
  deadHosts.sort(
    (a, b) => rank[a.status] - rank[b.status] || (a.domains[0] || '').localeCompare(b.domains[0] || '')
  );
  certificates.sort((a, b) => (a.daysLeft ?? 99999) - (b.daysLeft ?? 99999));

  const proxyOnline = proxyHosts.filter((h) => h.status === 'online').length;
  const proxyOffline = proxyHosts.filter((h) => h.status === 'offline').length;
  const proxyDisabled = proxyHosts.filter((h) => h.status === 'disabled').length;

  const streamOnline = streams.filter((h) => h.status === 'online').length;
  const streamOffline = streams.filter((h) => h.status === 'offline').length;
  const redirOnline = redirectionHosts.filter((h) => h.status === 'online').length;
  const redirOffline = redirectionHosts.filter((h) => h.status === 'offline').length;
  const deadOffline = deadHosts.filter((h) => h.status === 'offline').length;

  const validCertDays = certificates.map((c) => c.daysLeft).filter((d) => typeof d === 'number');
  const soonestCertDays = validCertDays.length > 0 ? Math.min(...validCertDays) : null;
  const expiringCertCount = certificates.filter(
    (c) => typeof c.daysLeft === 'number' && c.daysLeft <= 14
  ).length;

  const v = raw.health?.version;
  const snapshot = {
    baseUrl: activeUrl,
    primaryUrl: normalizeUrl(config.url),
    usedFallback,
    httpsPort: config.httpsPort,
    httpPort: config.httpPort,
    version: v ? `${v.major}.${v.minor}.${v.revision}` : '',
    summary: {
      proxyTotal: proxyHosts.length,
      proxyOnline,
      proxyOffline,
      proxyDisabled,
      redirectionTotal: redirectionHosts.length,
      redirOnline,
      redirOffline,
      streamTotal: streams.length,
      streamOnline,
      streamOffline,
      deadTotal: deadHosts.length,
      deadOffline,
      totalOffline: proxyOffline + streamOffline + redirOffline + deadOffline,
      certTotal: certificates.length,
      soonestCertDays,
      expiringCertCount,
      auditTotal: auditLogs.length,
    },
    proxyHosts,
    redirectionHosts,
    streams,
    deadHosts,
    certificates,
    auditLogs,
    fetchedAt: Date.now(),
  };

  try {
    await spCtx.api.localCache.user.set(CACHE_KEY_SNAPSHOT, snapshot, 3600);
  } catch {
    // non-fatal
  }

  return snapshot;
}

export async function toggleHostEnabled(spCtx, kind, id, enable) {
  const segment = HOST_SEGMENTS[kind];
  if (!segment) throw createApiError(`不支持的主机类型：${kind}`);
  const config = await loadConfig(spCtx);
  if (!config.configured) throw createApiError('尚未配置 NPM', 0, 'NOT_CONFIGURED');

  const action = enable ? 'enable' : 'disable';
  const { value } = await withFailover(config, async (baseUrl) => {
    await ensureValidToken(spCtx, config, baseUrl, false);
    try {
      return await fetchAuthed(spCtx, baseUrl, `/api/nginx/${segment}/${id}/${action}`, {
        method: 'POST',
      });
    } catch (err) {
      if (isAuthError(err)) {
        await ensureValidToken(spCtx, config, baseUrl, true);
        return await fetchAuthed(spCtx, baseUrl, `/api/nginx/${segment}/${id}/${action}`, {
          method: 'POST',
        });
      }
      throw err;
    }
  });
  return value;
}

export async function renewCertificate(spCtx, certId) {
  const config = await loadConfig(spCtx);
  if (!config.configured) throw createApiError('尚未配置 NPM', 0, 'NOT_CONFIGURED');

  const { value } = await withFailover(config, async (baseUrl) => {
    await ensureValidToken(spCtx, config, baseUrl, false);
    try {
      return await fetchAuthed(spCtx, baseUrl, `/api/nginx/certificates/${certId}/renew`, {
        method: 'POST',
      });
    } catch (err) {
      if (isAuthError(err)) {
        await ensureValidToken(spCtx, config, baseUrl, true);
        return await fetchAuthed(spCtx, baseUrl, `/api/nginx/certificates/${certId}/renew`, {
          method: 'POST',
        });
      }
      throw err;
    }
  });
  return value;
}

/**
 * Live reachability & latency probe for a proxy host.
 * First attempts Sun-Panel backend HEAD request; falls back to browser no-cors fetch
 * with timer managed strictly by spCtx.api.timer.
 */
export async function probeHost(spCtx, host, portOpts = {}) {
  const targetUrl = buildPublicUrl(host, host?.domains?.[0], portOpts);
  if (!targetUrl) {
    return { state: 'down', ms: 0, status: null, mode: 'none', error: '无域名' };
  }

  // 1) Try backend proxy probe first (gives real HTTP status if whitelisted)
  const startBackend = performance.now();
  try {
    const res = await spCtx.api.network.request({
      request: { targetUrl, method: 'HEAD' },
    });
    const ms = Math.max(1, Math.round(performance.now() - startBackend));
    const status =
      typeof res?.statusCode === 'number'
        ? res.statusCode
        : typeof res?.status === 'number'
          ? res.status
          : 200;
    return {
      state: status >= 500 ? 'down' : 'up',
      ms,
      status,
      mode: 'backend',
    };
  } catch (err) {
    // Only fall back to browser probe if blocked by whitelist / permission
    if (!isPermissionError(err) && !/whitelist|domain|not allowed|白名单|允许/i.test(err?.message || '')) {
      // Could be target unreachable or SSL error — try browser probe anyway to verify from client perspective
    }
  }

  // 2) Browser no-cors latency probe with spCtx.api.timer timeout cleanup
  const start = performance.now();
  const controller = new AbortController();
  let timerId = null;
  try {
    if (spCtx?.api?.timer) {
      timerId = spCtx.api.timer.setTimeout(() => controller.abort(), 5000);
    }
    await fetch(targetUrl, {
      method: 'GET',
      mode: 'no-cors',
      cache: 'no-store',
      signal: controller.signal,
    });
    const ms = Math.max(1, Math.round(performance.now() - start));
    return { state: 'up', ms, status: null, mode: 'browser' };
  } catch (err) {
    const ms = Math.max(1, Math.round(performance.now() - start));
    const isAbort = err?.name === 'AbortError';
    return {
      state: 'down',
      ms,
      status: null,
      mode: 'browser',
      error: isAbort ? '超时' : '不可达',
    };
  } finally {
    if (timerId !== null && spCtx?.api?.timer) {
      spCtx.api.timer.clearTimeout(timerId);
    }
  }
}

export async function testConnection(spCtx, { url, identity, secret }) {
  const baseUrl = normalizeUrl(url);
  if (!baseUrl || !identity || !secret) {
    throw createApiError('请完整填写地址、账号邮箱和密码');
  }
  const { token } = await authenticate(spCtx, { url: baseUrl, identity, secret }, baseUrl, {
    persist: false,
  });
  const [health, reports, certs] = await Promise.all([
    fetchWithDirectToken(spCtx, baseUrl, token, '/api/').catch(() => null),
    fetchWithDirectToken(spCtx, baseUrl, token, '/api/reports/hosts').catch(() => null),
    fetchWithDirectToken(spCtx, baseUrl, token, '/api/nginx/certificates').catch(() => []),
  ]);
  const v = health?.version;
  return {
    baseUrl,
    version: v ? `v${v.major}.${v.minor}.${v.revision}` : '未知版本',
    proxy: reports?.proxy ?? 0,
    redirection: reports?.redirection ?? 0,
    stream: reports?.stream ?? 0,
    dead: reports?.dead ?? 0,
    certificates: Array.isArray(certs) ? certs.length : 0,
  };
}
