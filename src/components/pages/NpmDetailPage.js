/**
 * NPM Monitor Detail Dashboard Page (v1.1.0)
 * Features:
 * - One-click reachability & latency probe (with per-row retry)
 * - Pin/unpin favorite proxy hosts synced to widget
 * - One-click copy domain URL / upstream target
 * - Safe inline two-step enable/disable toggle for proxy hosts
 * - Manual SSL certificate renewal with inline confirmation
 * - NPM Audit Log tab
 * - Primary / Fallback URL indicator
 */
import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, css } from 'lit';
import {
  CACHE_KEY_SNAPSHOT,
  buildPublicUrl,
  fetchNpmOverview,
  formatDateTime,
  formatShortDate,
  formatTime,
  loadConfig,
  loadPinnedIds,
  probeHost,
  renewCertificate,
  savePinnedIds,
  toggleHostEnabled,
} from '../../services/npmApi.js';

const ACTION_LABELS = {
  created: '创建',
  updated: '更新',
  deleted: '删除',
  enabled: '启用',
  disabled: '停用',
  renewed: '续签',
};

const OBJECT_TYPE_LABELS = {
  'proxy-host': '反向代理',
  'redirection-host': '重定向',
  stream: '流转发',
  'dead-host': '404 主机',
  certificate: 'SSL 证书',
  'access-list': '访问控制',
  user: '用户',
  setting: '设置',
};

export class NpmDetailPage extends SunPanelPageElement {
  static properties = {
    _snapshot: { state: true },
    _pinnedIds: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _notConfigured: { state: true },
    _activeTab: { state: true },
    _search: { state: true },
    _statusFilter: { state: true },
    _probeMap: { state: true },
    _probingAll: { state: true },
    _confirmToggleKey: { state: true },
    _busyToggleKey: { state: true },
    _confirmRenewId: { state: true },
    _busyRenewId: { state: true },
    _toast: { state: true },
  };

  constructor() {
    super();
    this._snapshot = null;
    this._pinnedIds = [];
    this._loading = false;
    this._error = '';
    this._notConfigured = false;
    this._activeTab = 'proxy';
    this._search = '';
    this._statusFilter = 'all';
    this._probeMap = {};
    this._probingAll = false;
    this._confirmToggleKey = '';
    this._busyToggleKey = '';
    this._confirmRenewId = null;
    this._busyRenewId = null;
    this._toast = null;
    this._toastTimer = null;
  }

  async onInitialized(params) {
    if (params?.customParam?.initialTab) {
      this._activeTab = params.customParam.initialTab;
    }
    this._pinnedIds = await loadPinnedIds(this.spCtx);
    try {
      const cached = await this.spCtx.api.localCache.user.get(CACHE_KEY_SNAPSHOT);
      if (cached && cached.summary) {
        this._snapshot = cached;
      }
    } catch {
      // ignore
    }
    await this._refresh();
  }

  onDarkModeChanged() {
    this.requestUpdate();
  }

  onDisconnected() {
    if (this._toastTimer !== null && this.spCtx?.api?.timer) {
      this.spCtx.api.timer.clearTimeout(this._toastTimer);
      this._toastTimer = null;
    }
  }

  _showToast(text, isError = false) {
    this._toast = { text, isError };
    if (this._toastTimer !== null && this.spCtx?.api?.timer) {
      this.spCtx.api.timer.clearTimeout(this._toastTimer);
    }
    if (this.spCtx?.api?.timer) {
      this._toastTimer = this.spCtx.api.timer.setTimeout(() => {
        this._toast = null;
      }, 3000);
    }
  }

  async _refresh() {
    if (this._loading) return;
    this._loading = true;
    this._error = '';
    try {
      const cfg = await loadConfig(this.spCtx);
      if (!cfg.configured) {
        this._notConfigured = true;
        this._snapshot = null;
        return;
      }
      this._notConfigured = false;
      const [snap, pinned] = await Promise.all([
        fetchNpmOverview(this.spCtx),
        loadPinnedIds(this.spCtx),
      ]);
      this._snapshot = snap;
      this._pinnedIds = pinned;
    } catch (err) {
      if (err?.code === 'NOT_CONFIGURED') this._notConfigured = true;
      else this._error = err?.message || '获取 NPM 数据失败';
    } finally {
      this._loading = false;
    }
  }

  _openConfig() {
    this.spCtx.api.window.open({
      componentName: 'npm-config-page',
      title: 'NPM 监控配置',
      windowConfig: {
        width: 480,
        height: 600,
        background: this.spCtx?.darkMode ? '#141923' : '#ffffff',
      },
    });
  }

  async _copyText(text, label) {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      this._showToast(`已复制${label}：${text}`);
    } catch {
      this._showToast(`复制失败，请手动复制`, true);
    }
  }

  async _togglePin(hostId) {
    const set = new Set(this._pinnedIds || []);
    const willPin = !set.has(hostId);
    if (willPin) set.add(hostId);
    else set.delete(hostId);
    const next = [...set];
    try {
      await savePinnedIds(this.spCtx, next);
      this._pinnedIds = next;
      this._showToast(willPin ? '已置顶到小部件顶部' : '已取消置顶');
    } catch (err) {
      this._showToast(`保存置顶失败：${err?.message || err}`, true);
    }
  }

  async _probeOne(host) {
    this._probeMap = { ...this._probeMap, [host.id]: { state: 'probing' } };
    const result = await probeHost(this.spCtx, host, this._snapshot);
    this._probeMap = { ...this._probeMap, [host.id]: result };
  }

  async _probeAll() {
    if (this._probingAll) return;
    const targets = (this._snapshot?.proxyHosts || []).filter((h) => h.enabled);
    if (targets.length === 0) return;

    this._probingAll = true;
    const nextMap = { ...this._probeMap };
    targets.forEach((h) => { nextMap[h.id] = { state: 'probing' }; });
    this._probeMap = nextMap;

    const concurrency = 4;
    let idx = 0;
    const worker = async () => {
      while (idx < targets.length) {
        const host = targets[idx++];
        const result = await probeHost(this.spCtx, host, this._snapshot);
        this._probeMap = { ...this._probeMap, [host.id]: result };
      }
    };
    await Promise.all(Array.from({ length: Math.min(concurrency, targets.length) }, worker));
    this._probingAll = false;
    const upCount = targets.filter((h) => this._probeMap[h.id]?.state === 'up').length;
    const blockedCount = targets.filter((h) => this._probeMap[h.id]?.state === 'blocked').length;
    this._showToast(
      `测活完成：${upCount}/${targets.length} 可达${blockedCount > 0 ? `（${blockedCount} 项未放行白名单）` : ''}`
    );
  }

  async _doToggleHost(host) {
    const key = `${host.kind}:${host.id}`;
    this._confirmToggleKey = '';
    this._busyToggleKey = key;
    const nextEnable = !host.enabled;
    try {
      await toggleHostEnabled(this.spCtx, host.kind, host.id, nextEnable);
      this._showToast(`${nextEnable ? '已启用' : '已停用'} ${host.domains?.[0] || `#${host.id}`}`);
      await this._refresh();
    } catch (err) {
      this._showToast(`操作失败：${err?.message || err}`, true);
    } finally {
      this._busyToggleKey = '';
    }
  }

  async _doRenewCert(cert) {
    this._confirmRenewId = null;
    this._busyRenewId = cert.id;
    try {
      await renewCertificate(this.spCtx, cert.id);
      this._showToast(`已触发证书续签：${cert.name}`);
      await this._refresh();
    } catch (err) {
      this._showToast(`续签失败：${err?.message || err}`, true);
    } finally {
      this._busyRenewId = null;
    }
  }

  _matchesSearch(fields) {
    const q = this._search.trim().toLowerCase();
    if (!q) return true;
    return fields.some((f) => String(f || '').toLowerCase().includes(q));
  }

  _filterItems(items, fieldGetter) {
    return (items || []).filter((item) => {
      if (this._statusFilter !== 'all' && item.status !== this._statusFilter) {
        return false;
      }
      return this._matchesSearch(fieldGetter(item));
    });
  }

  _renderStatusBadge(status) {
    if (status === 'online') return html`<span class="st-badge ok">在线</span>`;
    if (status === 'offline') return html`<span class="st-badge err">异常</span>`;
    return html`<span class="st-badge idle">已停用</span>`;
  }

  _renderProbePill(probe) {
    if (!probe) return '';
    if (probe.state === 'probing') return html`<span class="probe-pill probing">测活中...</span>`;
    if (probe.state === 'up') {
      const cls = probe.ms > 300 ? 'warn' : 'ok';
      const label = probe.status ? `${probe.status} · ${probe.ms}ms` : `可达 · ${probe.ms}ms`;
      return html`<span class="probe-pill ${cls}">${label}</span>`;
    }
    if (probe.state === 'blocked') {
      return html`<span class="probe-pill warn" title="该域名尚未加入 Sun-Panel 联网权限白名单，请在微应用管理 → 联网权限中放行后重试">${probe.error || '未放行白名单'}</span>`;
    }
    return html`<span class="probe-pill err">${probe.status ? `${probe.status}` : (probe.error || '不可达')} · ${probe.ms}ms</span>`;
  }

  _renderCertDaysBadge(days) {
    if (days === null || days === undefined) return html`<span class="tag neutral">-</span>`;
    if (days < 0) return html`<span class="tag err">已过期 ${Math.abs(days)} 天</span>`;
    if (days <= 14) return html`<span class="tag err">剩余 ${days} 天</span>`;
    if (days <= 30) return html`<span class="tag warn">剩余 ${days} 天</span>`;
    return html`<span class="tag ok">剩余 ${days} 天</span>`;
  }

  render() {
    const dark = Boolean(this.spCtx?.darkMode);
    const s = this._snapshot?.summary;

    return html`
      <div class="page" ?dark=${dark}>
        <header class="topbar">
          <div class="topbar-left">
            <div class="brand-badge">NPM</div>
            <div>
              <div class="page-title">
                Nginx Proxy Manager
                ${this._snapshot?.version ? html`<span class="ver">v${this._snapshot.version}</span>` : ''}
                ${this._snapshot?.usedFallback
                  ? html`<span class="mode-badge warn">内网回退</span>`
                  : this._snapshot ? html`<span class="mode-badge ok">主地址</span>` : ''}
              </div>
              <div class="page-sub">
                ${this._snapshot?.baseUrl || '未连接'}
                ${this._snapshot ? ` · 上次刷新 ${formatTime(this._snapshot.fetchedAt)}` : ''}
              </div>
            </div>
          </div>
          <div class="topbar-actions">
            ${this._snapshot?.baseUrl
              ? html`<a class="btn ghost" href="${this._snapshot.baseUrl}" target="_blank" rel="noopener noreferrer">打开后台</a>`
              : ''}
            ${this._activeTab === 'proxy'
              ? html`<button class="btn ghost" @click=${this._probeAll} ?disabled=${this._probingAll || !this._snapshot}>
                  ${this._probingAll ? '测活中...' : '一键测活'}
                </button>`
              : ''}
            <button class="btn ghost" @click=${this._refresh} ?disabled=${this._loading}>
              ${this._loading ? '刷新中...' : '刷新'}
            </button>
            <button class="btn primary" @click=${this._openConfig}>设置</button>
          </div>
        </header>

        ${this._toast
          ? html`<div class="toast-bar ${this._toast.isError ? 'err' : 'ok'}">${this._toast.text}</div>`
          : ''}

        ${this._notConfigured
          ? html`
              <div class="center-state">
                <h3>尚未配置 Nginx Proxy Manager</h3>
                <p>点击右上角“设置”填写 NPM 地址、账号与密码即可开始监控。</p>
                <button class="btn primary" @click=${this._openConfig}>前往配置</button>
              </div>
            `
          : html`
              ${this._error ? html`<div class="alert-err">${this._error}</div>` : ''}

              <section class="kpi-grid">
                <div class="kpi-card" @click=${() => { this._activeTab = 'proxy'; }}>
                  <div class="kpi-label">反向代理</div>
                  <div class="kpi-val ok-text">${s?.proxyOnline ?? 0}<small> / ${s?.proxyTotal ?? 0}</small></div>
                  <div class="kpi-meta">异常 ${s?.proxyOffline ?? 0} · 停用 ${s?.proxyDisabled ?? 0}</div>
                </div>
                <div class="kpi-card" @click=${() => { this._activeTab = 'redirection'; }}>
                  <div class="kpi-label">重定向主机</div>
                  <div class="kpi-val">${s?.redirectionTotal ?? 0}</div>
                  <div class="kpi-meta">异常 ${s?.redirOffline ?? 0}</div>
                </div>
                <div class="kpi-card" @click=${() => { this._activeTab = 'stream'; }}>
                  <div class="kpi-label">流转发</div>
                  <div class="kpi-val">${s?.streamTotal ?? 0}</div>
                  <div class="kpi-meta">异常 ${s?.streamOffline ?? 0}</div>
                </div>
                <div class="kpi-card" @click=${() => { this._activeTab = 'certificates'; }}>
                  <div class="kpi-label">SSL 证书</div>
                  <div class="kpi-val ${s?.expiringCertCount > 0 ? 'warn-text' : ''}">
                    ${s?.soonestCertDays != null ? `${s.soonestCertDays}d` : '-'}
                  </div>
                  <div class="kpi-meta">共 ${s?.certTotal ?? 0} 张 · 临期 ${s?.expiringCertCount ?? 0}</div>
                </div>
                <div class="kpi-card" @click=${() => { this._activeTab = 'audit'; }}>
                  <div class="kpi-label">操作日志</div>
                  <div class="kpi-val">${s?.auditTotal ?? 0}</div>
                  <div class="kpi-meta">最近变更记录</div>
                </div>
              </section>

              <section class="toolbar">
                <div class="tabs">
                  ${[
                    ['proxy', `反向代理 (${s?.proxyTotal ?? 0})`],
                    ['redirection', `重定向 (${s?.redirectionTotal ?? 0})`],
                    ['stream', `流转发 (${s?.streamTotal ?? 0})`],
                    ['dead', `404 (${s?.deadTotal ?? 0})`],
                    ['certificates', `SSL 证书 (${s?.certTotal ?? 0})`],
                    ['audit', `操作日志 (${s?.auditTotal ?? 0})`],
                  ].map(
                    ([id, label]) => html`
                      <button
                        class="tab ${this._activeTab === id ? 'active' : ''}"
                        @click=${() => { this._activeTab = id; }}
                      >${label}</button>
                    `
                  )}
                </div>
                <div class="filters">
                  ${this._activeTab !== 'certificates' && this._activeTab !== 'audit'
                    ? html`
                        <div class="status-pills">
                          ${[
                            ['all', '全部'],
                            ['online', '在线'],
                            ['offline', '异常'],
                            ['disabled', '已停用'],
                          ].map(
                            ([k, lbl]) => html`
                              <button
                                class="pill ${this._statusFilter === k ? 'active' : ''}"
                                @click=${() => { this._statusFilter = k; }}
                              >${lbl}</button>
                            `
                          )}
                        </div>
                      `
                    : ''}
                  <input
                    type="search"
                    class="search"
                    placeholder="搜索域名 / 地址 / 端口 / 证书..."
                    .value=${this._search}
                    @input=${(e) => { this._search = e.target.value; }}
                  />
                </div>
              </section>

              <section class="content">
                ${this._renderTabContent()}
              </section>
            `}
      </div>
    `;
  }

  _renderTabContent() {
    if (!this._snapshot) {
      return html`<div class="empty">正在加载 NPM 数据...</div>`;
    }
    if (this._activeTab === 'proxy') return this._renderProxyList();
    if (this._activeTab === 'redirection') return this._renderRedirectionList();
    if (this._activeTab === 'stream') return this._renderStreamList();
    if (this._activeTab === 'dead') return this._renderDeadList();
    if (this._activeTab === 'certificates') return this._renderCertificatesList();
    return this._renderAuditList();
  }

  _renderProxyList() {
    const pinSet = new Set(this._pinnedIds || []);
    const items = this._filterItems(this._snapshot.proxyHosts, (h) => [
      ...h.domains,
      h.forwardHost,
      h.forwardPort,
      h.certName,
      h.accessListName,
    ]);
    items.sort((a, b) => {
      const pa = pinSet.has(a.id) ? 0 : 1;
      const pb = pinSet.has(b.id) ? 0 : 1;
      return pa - pb;
    });

    if (items.length === 0) return html`<div class="empty">没有匹配的反向代理规则</div>`;
    return html`
      <div class="list">
        ${items.map((h) => {
          const isPinned = pinSet.has(h.id);
          const primaryDomain = h.domains[0] || `Host #${h.id}`;
          const publicUrl = buildPublicUrl(h, primaryDomain, this._snapshot);
          const upstream = `${h.forwardScheme}://${h.forwardHost}:${h.forwardPort}`;
          const tKey = `${h.kind}:${h.id}`;
          const isConfirming = this._confirmToggleKey === tKey;
          const isBusy = this._busyToggleKey === tKey;
          const probe = this._probeMap[h.id];

          return html`
            <div class="row-card ${h.status} ${isPinned ? 'pinned' : ''}">
              <div class="row-main">
                <div class="row-title">
                  <button
                    class="pin-btn ${isPinned ? 'active' : ''}"
                    title="${isPinned ? '取消置顶' : '置顶到小部件'}"
                    @click=${() => this._togglePin(h.id)}
                  >${isPinned ? '★' : '☆'}</button>
                  ${this._renderStatusBadge(h.status)}
                  <div class="domain-list">
                    ${h.domains.map(
                      (d) => html`
                        <a
                          class="domain-link"
                          href="${buildPublicUrl(h, d, this._snapshot)}"
                          target="_blank"
                          rel="noopener noreferrer"
                        >${d}</a>
                      `
                    )}
                  </div>
                  ${this._renderProbePill(probe)}
                </div>
                <div class="row-sub">
                  <span class="upstream">→ ${upstream}</span>
                  ${h.certName
                    ? html`<span class="meta-item">证书：${h.certName}${h.certDaysLeft != null ? ` (${h.certDaysLeft}d)` : ''}</span>`
                    : html`<span class="meta-item">无 SSL 证书</span>`}
                  ${h.accessListName ? html`<span class="meta-item">ACL：${h.accessListName}</span>` : ''}
                </div>
                ${h.error ? html`<div class="err-detail">Nginx 错误：${h.error}</div>` : ''}
              </div>
              <div class="row-right">
                <div class="row-tags">
                  ${h.sslForced ? html`<span class="tag ok">强制 SSL</span>` : ''}
                  ${h.http2 ? html`<span class="tag info">HTTP/2</span>` : ''}
                  ${h.websocket ? html`<span class="tag info">WS</span>` : ''}
                  ${h.blockExploits ? html`<span class="tag neutral">防漏洞</span>` : ''}
                </div>
                <div class="row-actions">
                  <button class="act-btn" title="测活" @click=${() => this._probeOne(h)}>测活</button>
                  <button class="act-btn" title="复制公网地址" @click=${() => this._copyText(publicUrl, '公网地址')}>复制域名</button>
                  <button class="act-btn" title="复制目标地址" @click=${() => this._copyText(upstream, '目标地址')}>复制目标</button>
                  ${isConfirming
                    ? html`
                        <button class="act-btn danger" @click=${() => this._doToggleHost(h)}>确认${h.enabled ? '停用' : '启用'}</button>
                        <button class="act-btn" @click=${() => { this._confirmToggleKey = ''; }}>取消</button>
                      `
                    : html`
                        <button
                          class="act-btn ${h.enabled ? 'warn-act' : 'ok-act'}"
                          ?disabled=${isBusy}
                          @click=${() => { this._confirmToggleKey = tKey; }}
                        >${isBusy ? '处理中...' : h.enabled ? '停用' : '启用'}</button>
                      `}
                </div>
              </div>
            </div>
          `;
        })}
      </div>
    `;
  }

  _renderRedirectionList() {
    const items = this._filterItems(this._snapshot.redirectionHosts, (h) => [
      ...h.domains,
      h.forwardDomain,
      h.certName,
    ]);
    if (items.length === 0) return html`<div class="empty">暂无重定向规则</div>`;
    return html`
      <div class="list">
        ${items.map(
          (h) => html`
            <div class="row-card ${h.status}">
              <div class="row-main">
                <div class="row-title">
                  ${this._renderStatusBadge(h.status)}
                  <div class="domain-list">
                    ${h.domains.map((d) => html`<span class="domain-text">${d}</span>`)}
                  </div>
                </div>
                <div class="row-sub">
                  <span class="upstream">→ ${h.forwardScheme}://${h.forwardDomain} (HTTP ${h.forwardHttpCode})</span>
                  ${h.preservePath ? html`<span class="meta-item">保留路径</span>` : ''}
                </div>
                ${h.error ? html`<div class="err-detail">Nginx 错误：${h.error}</div>` : ''}
              </div>
              <div class="row-tags">
                ${h.sslForced ? html`<span class="tag ok">强制 SSL</span>` : ''}
                ${h.http2 ? html`<span class="tag info">HTTP/2</span>` : ''}
              </div>
            </div>
          `
        )}
      </div>
    `;
  }

  _renderStreamList() {
    const items = this._filterItems(this._snapshot.streams, (s) => [
      s.incomingPort,
      s.forwardingHost,
      s.forwardingPort,
    ]);
    if (items.length === 0) return html`<div class="empty">暂无流转发规则 (TCP/UDP)</div>`;
    return html`
      <div class="list">
        ${items.map(
          (s) => html`
            <div class="row-card ${s.status}">
              <div class="row-main">
                <div class="row-title">
                  ${this._renderStatusBadge(s.status)}
                  <span class="domain-text">:${s.incomingPort}</span>
                  <span class="upstream">→ ${s.forwardingHost}:${s.forwardingPort}</span>
                </div>
                ${s.error ? html`<div class="err-detail">Nginx 错误：${s.error}</div>` : ''}
              </div>
              <div class="row-tags">
                ${s.tcp ? html`<span class="tag info">TCP</span>` : ''}
                ${s.udp ? html`<span class="tag warn">UDP</span>` : ''}
              </div>
            </div>
          `
        )}
      </div>
    `;
  }

  _renderDeadList() {
    const items = this._filterItems(this._snapshot.deadHosts, (d) => [
      ...d.domains,
      d.certName,
    ]);
    if (items.length === 0) return html`<div class="empty">暂无 404 主机规则</div>`;
    return html`
      <div class="list">
        ${items.map(
          (d) => html`
            <div class="row-card ${d.status}">
              <div class="row-main">
                <div class="row-title">
                  ${this._renderStatusBadge(d.status)}
                  <div class="domain-list">
                    ${d.domains.map((dom) => html`<span class="domain-text">${dom}</span>`)}
                  </div>
                </div>
                ${d.error ? html`<div class="err-detail">Nginx 错误：${d.error}</div>` : ''}
              </div>
              <div class="row-tags">
                ${d.sslForced ? html`<span class="tag ok">强制 SSL</span>` : ''}
                <span class="tag neutral">404</span>
              </div>
            </div>
          `
        )}
      </div>
    `;
  }

  _renderCertificatesList() {
    const items = (this._snapshot.certificates || []).filter((c) =>
      this._matchesSearch([c.name, c.provider, ...c.domains])
    );
    if (items.length === 0) return html`<div class="empty">暂无 SSL 证书</div>`;
    return html`
      <div class="list">
        ${items.map((c) => {
          const isLe = c.provider === 'letsencrypt';
          const confirming = this._confirmRenewId === c.id;
          const busy = this._busyRenewId === c.id;
          return html`
            <div class="row-card ${c.state === 'expired' ? 'offline' : ''}">
              <div class="row-main">
                <div class="row-title">
                  <span class="domain-text">${c.name}</span>
                  <span class="tag info">${isLe ? "Let's Encrypt" : c.provider}</span>
                </div>
                <div class="row-sub">
                  <span>域名：${c.domains.join(', ') || '-'}</span>
                  <span>到期时间：${formatShortDate(c.expiresOn)}</span>
                </div>
              </div>
              <div class="row-right">
                <div class="row-tags">
                  ${this._renderCertDaysBadge(c.daysLeft)}
                </div>
                ${isLe
                  ? html`
                      <div class="row-actions">
                        ${confirming
                          ? html`
                              <button class="act-btn danger" @click=${() => this._doRenewCert(c)}>确认续签</button>
                              <button class="act-btn" @click=${() => { this._confirmRenewId = null; }}>取消</button>
                            `
                          : html`
                              <button
                                class="act-btn ok-act"
                                ?disabled=${busy}
                                @click=${() => { this._confirmRenewId = c.id; }}
                              >${busy ? '续签中...' : '手动续签'}</button>
                            `}
                      </div>
                    `
                  : ''}
              </div>
            </div>
          `;
        })}
      </div>
    `;
  }

  _renderAuditList() {
    const items = (this._snapshot.auditLogs || []).filter((log) =>
      this._matchesSearch([
        log.targetLabel,
        log.action,
        ACTION_LABELS[log.action],
        log.objectType,
        OBJECT_TYPE_LABELS[log.objectType],
        log.userName,
      ])
    );
    if (items.length === 0) return html`<div class="empty">暂无操作日志</div>`;
    return html`
      <div class="list">
        ${items.map((log) => {
          const actLabel = ACTION_LABELS[log.action] || log.action;
          const typeLabel = OBJECT_TYPE_LABELS[log.objectType] || log.objectType;
          const actCls =
            log.action === 'deleted' || log.action === 'disabled'
              ? 'err'
              : log.action === 'created' || log.action === 'enabled' || log.action === 'renewed'
                ? 'ok'
                : 'info';
          return html`
            <div class="row-card audit-row">
              <div class="row-main">
                <div class="row-title">
                  <span class="tag ${actCls}">${actLabel}</span>
                  <span class="tag neutral">${typeLabel}</span>
                  <span class="domain-text audit-target">${log.targetLabel || '-'}</span>
                </div>
                <div class="row-sub">
                  <span>操作人：${log.userName}</span>
                  <span>时间：${formatDateTime(log.createdOn)}</span>
                </div>
              </div>
            </div>
          `;
        })}
      </div>
    `;
  }

  static styles = css`
    :host {
      display: block;
      width: 100%;
      height: 100%;
      box-sizing: border-box;
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif;
    }

    * { box-sizing: border-box; }

    .page {
      height: 100%;
      padding: 16px 20px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      background: #f8fafc;
      color: #0f172a;
      overflow: hidden;
      font-variant-numeric: tabular-nums;
      --surface: #ffffff;
      --border: #e2e8f0;
      --muted: #64748b;
      --accent: #0d9488;
      --ok: #10b981;
      --warn: #f59e0b;
      --err: #ef4444;
    }

    .page[dark] {
      background: #0f141e;
      color: #f1f5f9;
      --surface: #171e2c;
      --border: rgba(255, 255, 255, 0.09);
      --muted: #94a3b8;
    }

    .topbar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      flex-shrink: 0;
      flex-wrap: wrap;
    }

    .topbar-left { display: flex; align-items: center; gap: 10px; }
    .brand-badge {
      width: 38px;
      height: 38px;
      border-radius: 10px;
      background: linear-gradient(135deg, #10b981, #0f766e);
      color: #fff;
      font-weight: 800;
      font-size: 12px;
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .page-title { font-size: 16px; font-weight: 700; display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .ver { font-size: 11px; padding: 1px 7px; border-radius: 999px; background: rgba(16, 185, 129, 0.14); color: var(--ok); font-weight: 600; }
    .mode-badge { font-size: 10px; padding: 1px 6px; border-radius: 5px; font-weight: 600; }
    .mode-badge.ok { background: rgba(13, 148, 136, 0.14); color: var(--accent); }
    .mode-badge.warn { background: rgba(245, 158, 11, 0.18); color: var(--warn); }
    .page-sub { font-size: 12px; color: var(--muted); }
    .topbar-actions { display: flex; gap: 7px; flex-wrap: wrap; }

    .btn {
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 600;
      cursor: pointer;
      border: none;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
    }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn.primary { background: var(--accent); color: #fff; }
    .btn.ghost { background: var(--surface); color: inherit; border: 1px solid var(--border); }

    .toast-bar {
      padding: 6px 12px;
      border-radius: 8px;
      font-size: 12px;
      font-weight: 500;
      flex-shrink: 0;
    }
    .toast-bar.ok { background: rgba(16, 185, 129, 0.14); color: var(--ok); border: 1px solid rgba(16, 185, 129, 0.25); }
    .toast-bar.err { background: rgba(239, 68, 68, 0.14); color: var(--err); border: 1px solid rgba(239, 68, 68, 0.25); }

    .kpi-grid { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 9px; flex-shrink: 0; }
    .kpi-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 10px 13px;
      cursor: pointer;
      transition: border-color 0.15s;
    }
    .kpi-card:hover { border-color: var(--accent); }
    .kpi-label { font-size: 11px; color: var(--muted); }
    .kpi-val { font-size: 21px; font-weight: 700; margin: 2px 0; }
    .kpi-val small { font-size: 12.5px; font-weight: 500; color: var(--muted); }
    .kpi-meta { font-size: 10.5px; color: var(--muted); }

    .ok-text { color: var(--ok); }
    .warn-text { color: var(--warn); }

    .toolbar { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; flex-shrink: 0; }
    .tabs { display: flex; gap: 5px; flex-wrap: wrap; }
    .tab {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      padding: 5px 10px;
      border-radius: 8px;
      font-size: 11.5px;
      font-weight: 600;
      cursor: pointer;
    }
    .tab.active { background: var(--accent); border-color: var(--accent); color: #fff; }

    .filters { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .status-pills { display: flex; gap: 4px; }
    .pill {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted);
      padding: 3px 9px;
      border-radius: 999px;
      font-size: 11px;
      cursor: pointer;
    }
    .pill.active { background: rgba(13, 148, 136, 0.16); border-color: var(--accent); color: var(--accent); font-weight: 600; }

    .search {
      width: 210px;
      padding: 5px 10px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: var(--surface);
      color: inherit;
      font-size: 12px;
      outline: none;
    }
    .search:focus { border-color: var(--accent); }

    .content { flex: 1; min-height: 0; overflow-y: auto; padding-right: 4px; }
    .list { display: flex; flex-direction: column; gap: 8px; }

    .row-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 10px 13px;
      display: flex;
      align-items: flex-start;
      justify-content: space-between;
      gap: 12px;
    }
    .row-card.pinned { border-color: rgba(245, 158, 11, 0.4); }
    .row-card.offline { border-color: rgba(239, 68, 68, 0.45); background: rgba(239, 68, 68, 0.06); }
    .row-card.disabled { opacity: 0.68; }
    .row-card.audit-row { padding: 8px 13px; }

    .row-main { flex: 1; min-width: 0; }
    .row-title { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
    .domain-list { display: flex; flex-wrap: wrap; gap: 8px; }
    .domain-link { font-size: 13px; font-weight: 700; color: inherit; text-decoration: none; }
    .domain-link:hover { color: var(--accent); text-decoration: underline; }
    .domain-text { font-size: 13px; font-weight: 700; }
    .audit-target { font-size: 12.5px; }

    .pin-btn {
      border: none;
      background: transparent;
      color: var(--muted);
      font-size: 14px;
      line-height: 1;
      padding: 0 2px;
      cursor: pointer;
    }
    .pin-btn.active { color: #f59e0b; }

    .row-sub { margin-top: 4px; display: flex; flex-wrap: wrap; gap: 12px; font-size: 11.5px; color: var(--muted); }
    .upstream { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 11.5px; }

    .err-detail {
      margin-top: 6px;
      padding: 6px 8px;
      border-radius: 6px;
      background: rgba(239, 68, 68, 0.12);
      color: var(--err);
      font-size: 11.5px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
      word-break: break-word;
    }

    .row-right { display: flex; flex-direction: column; align-items: flex-end; gap: 6px; flex-shrink: 0; }
    .row-tags { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }
    .row-actions { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; justify-content: flex-end; }

    .act-btn {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted);
      font-size: 10.5px;
      padding: 2px 7px;
      border-radius: 6px;
      cursor: pointer;
      transition: all 0.15s;
    }
    .act-btn:hover { border-color: var(--accent); color: var(--accent); }
    .act-btn.warn-act:hover { border-color: var(--warn); color: var(--warn); }
    .act-btn.ok-act:hover { border-color: var(--ok); color: var(--ok); }
    .act-btn.danger { background: rgba(239, 68, 68, 0.16); border-color: rgba(239, 68, 68, 0.45); color: var(--err); font-weight: 600; }
    .act-btn:disabled { opacity: 0.55; cursor: not-allowed; }

    .probe-pill {
      font-size: 10px;
      font-weight: 600;
      padding: 1px 6px;
      border-radius: 999px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    }
    .probe-pill.probing { background: rgba(148, 163, 184, 0.2); color: var(--muted); }
    .probe-pill.ok { background: rgba(16, 185, 129, 0.16); color: var(--ok); }
    .probe-pill.warn { background: rgba(245, 158, 11, 0.18); color: var(--warn); }
    .probe-pill.err { background: rgba(239, 68, 68, 0.18); color: var(--err); }

    .st-badge { font-size: 10.5px; font-weight: 700; padding: 2px 7px; border-radius: 999px; }
    .st-badge.ok { background: rgba(16, 185, 129, 0.16); color: var(--ok); }
    .st-badge.err { background: rgba(239, 68, 68, 0.16); color: var(--err); }
    .st-badge.idle { background: rgba(148, 163, 184, 0.2); color: var(--muted); }

    .tag { font-size: 10px; font-weight: 600; padding: 2px 6px; border-radius: 5px; }
    .tag.ok { background: rgba(16, 185, 129, 0.14); color: var(--ok); }
    .tag.info { background: rgba(14, 165, 233, 0.14); color: #0284c7; }
    .page[dark] .tag.info { color: #38bdf8; }
    .tag.warn { background: rgba(245, 158, 11, 0.16); color: var(--warn); }
    .tag.err { background: rgba(239, 68, 68, 0.16); color: var(--err); }
    .tag.neutral { background: rgba(148, 163, 184, 0.18); color: var(--muted); }

    .alert-err { padding: 8px 12px; border-radius: 8px; background: rgba(239, 68, 68, 0.12); color: var(--err); font-size: 12px; flex-shrink: 0; }
    .center-state, .empty { text-align: center; color: var(--muted); padding: 48px 16px; }

    @media (max-width: 780px) {
      .kpi-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
      .search { width: 100%; }
      .row-card { flex-direction: column; }
      .row-right { align-items: flex-start; }
    }
  `;
}
