/**
 * NPM Monitor Widget (v1.1.0)
 * - Click anywhere on the card to open Detail Dashboard (top-right expand button removed)
 * - Translucent glassmorphism matching Sun-Panel starfield theme
 * - Compact 2x4 left KPI column so SSL countdown is never clipped
 * - Pinned proxy hosts always appear first with golden star indicator
 * - SSL <=14d expiry highlight border warning
 */
import { SunPanelWidgetElement } from '@sun-panel/micro-app';
import { html, css } from 'lit';
import {
  CACHE_KEY_SNAPSHOT,
  buildPublicUrl,
  fetchNpmOverview,
  formatTime,
  loadConfig,
  loadPinnedIds,
} from '../../services/npmApi.js';

export class NpmMonitorWidget extends SunPanelWidgetElement {
  static properties = {
    _snapshot: { state: true },
    _pinnedIds: { state: true },
    _loading: { state: true },
    _error: { state: true },
    _notConfigured: { state: true },
    _filter: { state: true },
    _refreshInterval: { state: true },
    _showDisabled: { state: true },
    _title: { state: true },
  };

  constructor() {
    super();
    this._snapshot = null;
    this._pinnedIds = [];
    this._loading = false;
    this._error = '';
    this._notConfigured = false;
    this._filter = 'all';
    this._refreshInterval = 60;
    this._showDisabled = true;
    this._title = 'NPM 监控';
    this._timerId = null;
  }

  _isDark() {
    if (typeof this.spCtx?.darkMode === 'boolean') {
      return this.spCtx.darkMode;
    }
    const bg = this.spCtx?.widgetInfo?.background;
    return bg === '' || bg === 'black' || bg === 'transparent';
  }

  _applyConfig(info) {
    const cfg = info?.config || {};
    const interval = Number(cfg.refreshInterval);
    this._refreshInterval = Number.isFinite(interval) && interval >= 0 ? interval : 60;
    this._showDisabled = cfg.showDisabled !== false;
    this._title = cfg.title ? String(cfg.title).trim() : 'NPM 监控';
  }

  async onInitialized() {
    this._applyConfig(this.spCtx?.widgetInfo);
    this._pinnedIds = await loadPinnedIds(this.spCtx);
    await this._loadCached();
    await this._refresh();
    this._setupTimer();
  }

  onWidgetInfoChanged(newInfo, oldInfo) {
    const prevInterval = this._refreshInterval;
    this._applyConfig(newInfo);
    if (prevInterval !== this._refreshInterval) {
      this._setupTimer();
    }
    if (oldInfo?.config !== newInfo?.config) {
      this._refresh();
    }
  }

  onDarkModeChanged() {
    this.requestUpdate();
  }

  onDisconnected() {
    this._clearTimer();
  }

  _clearTimer() {
    if (this._timerId !== null && this.spCtx?.api?.timer) {
      this.spCtx.api.timer.clearInterval(this._timerId);
      this._timerId = null;
    }
  }

  _setupTimer() {
    this._clearTimer();
    if (!this._refreshInterval || this._refreshInterval <= 0) return;
    if (!this.spCtx?.api?.timer) return;
    this._timerId = this.spCtx.api.timer.setInterval(() => {
      this._refresh({ silent: true });
    }, this._refreshInterval * 1000);
  }

  async _loadCached() {
    try {
      const cached = await this.spCtx.api.localCache.user.get(CACHE_KEY_SNAPSHOT);
      if (cached && cached.summary) {
        this._snapshot = cached;
      }
    } catch {
      // ignore
    }
  }

  async _refresh({ silent = false } = {}) {
    if (this._loading) return;
    if (!silent) this._loading = true;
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
      if (err?.code === 'NOT_CONFIGURED') {
        this._notConfigured = true;
      } else {
        this._error = err?.message || '获取 NPM 数据失败';
      }
    } finally {
      if (!silent) this._loading = false;
    }
  }

  _openConfig(e) {
    if (e) e.stopPropagation();
    this.spCtx.api.window.open({
      componentName: 'npm-config-page',
      title: 'NPM 监控配置',
      windowConfig: {
        width: 480,
        height: 600,
        background: this._isDark() ? '#141923' : '#ffffff',
      },
    });
  }

  _openDetail(e, initialTab = 'proxy') {
    if (e) e.stopPropagation();
    if (this._notConfigured) {
      this._openConfig(e);
      return;
    }
    this.spCtx.api.window.open({
      componentName: 'npm-detail-page',
      title: 'Nginx Proxy Manager 监控详情',
      windowConfig: {
        width: 980,
        height: 690,
        background: this._isDark() ? '#0f141e' : '#f8fafc',
      },
      customParam: { initialTab },
    });
  }

  _openUrl(e, url) {
    if (e) e.stopPropagation();
    if (!url) return;
    window.open(url, '_blank', 'noopener,noreferrer');
  }

  _getVisibleHosts() {
    const hosts = this._snapshot?.proxyHosts || [];
    const pinSet = new Set(this._pinnedIds || []);
    let filtered = this._showDisabled ? [...hosts] : hosts.filter((h) => h.status !== 'disabled');
    if (this._filter === 'online') filtered = filtered.filter((h) => h.status === 'online');
    if (this._filter === 'offline') filtered = filtered.filter((h) => h.status === 'offline');
    if (this._filter === 'disabled') filtered = filtered.filter((h) => h.status === 'disabled');

    const rank = { offline: 0, online: 1, disabled: 2 };
    filtered.sort((a, b) => {
      const pa = pinSet.has(a.id) ? 0 : 1;
      const pb = pinSet.has(b.id) ? 0 : 1;
      if (pa !== pb) return pa - pb;
      return (
        rank[a.status] - rank[b.status] ||
        (a.domains[0] || '').localeCompare(b.domains[0] || '')
      );
    });
    return filtered;
  }

  _getHealthClass(s) {
    if (!s) return 'idle';
    if (s.totalOffline > 0) return 'err';
    if (s.expiringCertCount > 0) return 'warn';
    return 'ok';
  }

  _getSslBorderClass(s) {
    if (!s || s.soonestCertDays === null || s.soonestCertDays === undefined) return '';
    if (s.soonestCertDays < 0) return 'ssl-expired';
    if (s.soonestCertDays <= 14) return 'ssl-warn';
    return '';
  }

  _formatCertDays(days) {
    if (days === null || days === undefined) return '-';
    if (days < 0) return `过期${Math.abs(days)}天`;
    return `${days}天`;
  }

  _renderIcon(name) {
    if (name === 'refresh') {
      return html`<svg viewBox="0 0 24 24" class="ico ${this._loading ? 'spin' : ''}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.64-6.36"/><polyline points="21 3 21 9 15 9"/></svg>`;
    }
    if (name === 'settings') {
      return html`<svg viewBox="0 0 24 24" class="ico" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>`;
    }
    if (name === 'ext') {
      return html`<svg viewBox="0 0 24 24" class="ico xs" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/></svg>`;
    }
    return html`<svg viewBox="0 0 24 24" class="ico shield" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
  }

  _renderEmptyOrError(compact = false) {
    if (this._notConfigured) {
      return html`
        <div class="state-box ${compact ? 'compact' : ''}">
          ${compact
            ? html`<button class="btn-primary sm" @click=${this._openConfig}>配置 NPM</button>`
            : html`
                <div class="state-title">尚未配置 NPM</div>
                <div class="state-desc">请填写 Nginx Proxy Manager 地址与账号</div>
                <button class="btn-primary" @click=${this._openConfig}>前往配置</button>
              `}
        </div>
      `;
    }
    return html`
      <div class="state-box ${compact ? 'compact' : ''}">
        <div class="state-title err-text">${compact ? '连接异常' : '数据获取失败'}</div>
        ${compact ? '' : html`<div class="state-desc">${this._error}</div>`}
        <div class="state-actions">
          <button class="btn-primary sm" @click=${(e) => { e.stopPropagation(); this._refresh(); }}>重试</button>
          <button class="btn-ghost sm" @click=${this._openConfig}>设置</button>
        </div>
      </div>
    `;
  }

  render() {
    const size = this.spCtx?.widgetInfo?.gridSize || '2x4';
    const dark = this._isDark();
    const sslClass = this._getSslBorderClass(this._snapshot?.summary);
    return html`
      <div
        class="card size-${size} ${sslClass}"
        ?dark=${dark}
        title="${this._notConfigured ? '点击配置 NPM' : '点击卡片查看 NPM 详情'}"
        @click=${(e) => this._openDetail(e, 'proxy')}
      >
        ${this._renderBySize(size)}
      </div>
    `;
  }

  _renderBySize(size) {
    if (size === '1x1') return this._render1x1();
    if (size === '1x2') return this._render1x2();
    if (size === '2x1') return this._render2x1();
    if (size === '2x2') return this._render2x2();
    if (size === '4x4') return this._render4x4();
    return this._render2x4();
  }

  _render1x1() {
    if (this._notConfigured || (this._error && !this._snapshot)) {
      return html`<div class="mini-wrap">
        <span class="dot ${this._notConfigured ? 'idle' : 'err'}"></span>
        <span class="mini-label">${this._notConfigured ? '未配置' : '异常'}</span>
      </div>`;
    }
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    return html`
      <div class="mini-wrap">
        <div class="mini-top">
          <span class="dot ${health}"></span>
          <span class="mini-brand">NPM</span>
        </div>
        <div class="mini-num">${s ? `${s.proxyOnline}` : '--'}<span class="mini-sub">/${s ? s.proxyTotal : '-'}</span></div>
        <div class="mini-foot ${s?.expiringCertCount > 0 ? 'warn-text' : ''}">
          ${s && s.soonestCertDays !== null ? `SSL ${s.soonestCertDays}d` : '反向代理'}
        </div>
      </div>
    `;
  }

  _render1x2() {
    if (this._notConfigured || (this._error && !this._snapshot)) {
      return this._renderEmptyOrError(true);
    }
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    return html`
      <div class="bar-wrap">
        <div class="bar-left">
          <span class="badge-icon ${health}">${this._renderIcon('shield')}</span>
          <div class="bar-title-group">
            <div class="bar-title">${this._title}</div>
            <div class="bar-sub">
              <span class="dot sm ${health}"></span>
              ${s?.totalOffline > 0 ? `${s.totalOffline} 项异常` : '运行正常'}
            </div>
          </div>
        </div>
        <div class="bar-metrics">
          <div class="b-metric">
            <span class="b-val ok-text">${s?.proxyOnline ?? '-'}/${s?.proxyTotal ?? '-'}</span>
            <span class="b-lbl">反代</span>
          </div>
          <div class="b-metric">
            <span class="b-val">${(s?.streamTotal ?? 0) + (s?.redirectionTotal ?? 0)}</span>
            <span class="b-lbl">流/跳转</span>
          </div>
          <div class="b-metric">
            <span class="b-val ${s?.expiringCertCount > 0 ? 'warn-text' : ''}">${s?.soonestCertDays != null ? `${s.soonestCertDays}d` : '-'}</span>
            <span class="b-lbl">SSL</span>
          </div>
        </div>
        <button class="icon-btn" title="刷新" @click=${(e) => { e.stopPropagation(); this._refresh(); }}>
          ${this._renderIcon('refresh')}
        </button>
      </div>
    `;
  }

  _render2x1() {
    if (this._notConfigured || (this._error && !this._snapshot)) {
      return this._renderEmptyOrError(true);
    }
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    return html`
      <div class="tall-wrap">
        <div class="tall-head">
          <span class="dot ${health}"></span>
          <span class="tall-title">NPM</span>
        </div>
        <div class="tall-main">
          <div class="tall-big">${s?.proxyOnline ?? '--'}</div>
          <div class="tall-sub">在线 / ${s?.proxyTotal ?? '-'} 反代</div>
        </div>
        <div class="tall-stats">
          <div class="t-row"><span>异常</span><b class="${s?.totalOffline > 0 ? 'err-text' : ''}">${s?.totalOffline ?? 0}</b></div>
          <div class="t-row"><span>停用</span><b>${s?.proxyDisabled ?? 0}</b></div>
          <div class="t-row"><span>流转发</span><b>${s?.streamTotal ?? 0}</b></div>
          <div class="t-row"><span>SSL</span><b class="${s?.expiringCertCount > 0 ? 'warn-text' : ''}">${this._formatCertDays(s?.soonestCertDays)}</b></div>
        </div>
      </div>
    `;
  }

  _render2x2() {
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    const topHosts = this._getVisibleHosts().slice(0, 3);
    return html`
      <div class="col-wrap">
        <div class="hdr">
          <div class="hdr-left">
            <span class="dot ${health}"></span>
            <span class="hdr-title">${this._title}</span>
          </div>
          <div class="hdr-actions">
            <button class="icon-btn" title="刷新" @click=${(e) => { e.stopPropagation(); this._refresh(); }}>${this._renderIcon('refresh')}</button>
            <button class="icon-btn" title="配置" @click=${this._openConfig}>${this._renderIcon('settings')}</button>
          </div>
        </div>
        ${this._notConfigured || (this._error && !this._snapshot)
          ? this._renderEmptyOrError(false)
          : html`
              <div class="kpi-grid-2">
                <div class="kpi-chip">
                  <span class="k-lbl">在线反代</span>
                  <span class="k-val ok-text">${s?.proxyOnline ?? 0}<small>/${s?.proxyTotal ?? 0}</small></span>
                </div>
                <div class="kpi-chip">
                  <span class="k-lbl">异常/停用</span>
                  <span class="k-val ${s?.totalOffline > 0 ? 'err-text' : ''}">${s?.totalOffline ?? 0}<small>/${s?.proxyDisabled ?? 0}</small></span>
                </div>
                <div class="kpi-chip" @click=${(e) => this._openDetail(e, 'stream')}>
                  <span class="k-lbl">流 / 跳转</span>
                  <span class="k-val">${s?.streamTotal ?? 0}<small>/${s?.redirectionTotal ?? 0}</small></span>
                </div>
                <div class="kpi-chip" @click=${(e) => this._openDetail(e, 'certificates')}>
                  <span class="k-lbl">SSL 到期</span>
                  <span class="k-val ${s?.expiringCertCount > 0 ? 'warn-text' : ''}">${this._formatCertDays(s?.soonestCertDays)}</span>
                </div>
              </div>
              <div class="mini-list">
                ${topHosts.length === 0
                  ? html`<div class="empty-hint">暂无代理记录</div>`
                  : topHosts.map((h) => this._renderHostRow(h, true))}
              </div>
            `}
      </div>
    `;
  }

  _render2x4() {
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    const hosts = this._getVisibleHosts();
    return html`
      <div class="col-wrap">
        <div class="hdr">
          <div class="hdr-left">
            <span class="badge-icon sm ${health}">${this._renderIcon('shield')}</span>
            <span class="hdr-title">${this._title}</span>
            ${this._snapshot?.usedFallback ? html`<span class="fb-pill">回退</span>` : ''}
          </div>
          <div class="hdr-actions">
            <span class="time-txt">${this._snapshot ? formatTime(this._snapshot.fetchedAt) : ''}</span>
            <button class="icon-btn" title="刷新" @click=${(e) => { e.stopPropagation(); this._refresh(); }}>${this._renderIcon('refresh')}</button>
            <button class="icon-btn" title="配置" @click=${this._openConfig}>${this._renderIcon('settings')}</button>
          </div>
        </div>
        ${this._notConfigured || (this._error && !this._snapshot)
          ? this._renderEmptyOrError(false)
          : html`
              <div class="split-body">
                <div class="side-kpi">
                  <div class="hero-stat">
                    <div class="hero-num ${health}-text">${s?.proxyOnline ?? 0}<small>/${s?.proxyTotal ?? 0}</small></div>
                    <div class="hero-lbl">反代在线</div>
                  </div>
                  <div class="side-grid">
                    <div class="s-pill">
                      <span>异常</span>
                      <b class="${s?.totalOffline > 0 ? 'err-text' : 'ok-text'}">${s?.totalOffline ?? 0}</b>
                    </div>
                    <div class="s-pill">
                      <span>停用</span>
                      <b>${s?.proxyDisabled ?? 0}</b>
                    </div>
                    <div class="s-pill" @click=${(e) => this._openDetail(e, 'stream')}>
                      <span>流转发</span>
                      <b>${s?.streamTotal ?? 0}</b>
                    </div>
                    <div class="s-pill" @click=${(e) => this._openDetail(e, 'redirection')}>
                      <span>跳转</span>
                      <b>${s?.redirectionTotal ?? 0}</b>
                    </div>
                  </div>
                  <div
                    class="cert-chip ${s?.soonestCertDays != null && s.soonestCertDays < 0 ? 'err' : s?.expiringCertCount > 0 ? 'warn' : ''}"
                    @click=${(e) => this._openDetail(e, 'certificates')}
                  >
                    <span>SSL (${s?.certTotal ?? 0})</span>
                    <b>${this._formatCertDays(s?.soonestCertDays)}</b>
                  </div>
                </div>
                <div class="host-list">
                  ${hosts.length === 0
                    ? html`<div class="empty-hint">暂无代理记录</div>`
                    : hosts.map((h) => this._renderHostRow(h, false))}
                </div>
              </div>
              ${this._error ? html`<div class="err-bar">刷新失败：${this._error}</div>` : ''}
            `}
      </div>
    `;
  }

  _render4x4() {
    const s = this._snapshot?.summary;
    const health = this._getHealthClass(s);
    const hosts = this._getVisibleHosts();
    return html`
      <div class="col-wrap">
        <div class="hdr">
          <div class="hdr-left">
            <span class="badge-icon sm ${health}">${this._renderIcon('shield')}</span>
            <span class="hdr-title">${this._title}</span>
            ${this._snapshot?.usedFallback ? html`<span class="fb-pill">回退</span>` : ''}
          </div>
          <div class="hdr-actions">
            <span class="time-txt">${this._snapshot ? `更新 ${formatTime(this._snapshot.fetchedAt)}` : ''}</span>
            <button class="icon-btn" title="刷新" @click=${(e) => { e.stopPropagation(); this._refresh(); }}>${this._renderIcon('refresh')}</button>
            <button class="icon-btn" title="配置" @click=${this._openConfig}>${this._renderIcon('settings')}</button>
          </div>
        </div>
        ${this._notConfigured || (this._error && !this._snapshot)
          ? this._renderEmptyOrError(false)
          : html`
              <div class="kpi-strip">
                <div class="kpi-chip">
                  <span class="k-lbl">反向代理</span>
                  <span class="k-val ok-text">${s?.proxyOnline ?? 0}<small>/${s?.proxyTotal ?? 0}</small></span>
                </div>
                <div class="kpi-chip">
                  <span class="k-lbl">异常</span>
                  <span class="k-val ${s?.totalOffline > 0 ? 'err-text' : ''}">${s?.totalOffline ?? 0}</span>
                </div>
                <div class="kpi-chip" @click=${(e) => this._openDetail(e, 'stream')}>
                  <span class="k-lbl">流转发</span>
                  <span class="k-val">${s?.streamTotal ?? 0}</span>
                </div>
                <div class="kpi-chip" @click=${(e) => this._openDetail(e, 'redirection')}>
                  <span class="k-lbl">重定向</span>
                  <span class="k-val">${s?.redirectionTotal ?? 0}</span>
                </div>
                <div class="kpi-chip" @click=${(e) => this._openDetail(e, 'certificates')}>
                  <span class="k-lbl">SSL 剩余</span>
                  <span class="k-val ${s?.expiringCertCount > 0 ? 'warn-text' : ''}">${this._formatCertDays(s?.soonestCertDays)}</span>
                </div>
              </div>
              <div class="filter-bar">
                ${[
                  ['all', `全部 ${s?.proxyTotal ?? 0}`],
                  ['online', `在线 ${s?.proxyOnline ?? 0}`],
                  ['offline', `异常 ${s?.proxyOffline ?? 0}`],
                  ['disabled', `停用 ${s?.proxyDisabled ?? 0}`],
                ].map(
                  ([key, label]) => html`
                    <button
                      class="pill-btn ${this._filter === key ? 'active' : ''}"
                      @click=${(e) => { e.stopPropagation(); this._filter = key; }}
                    >${label}</button>
                  `
                )}
              </div>
              <div class="host-list">
                ${hosts.length === 0
                  ? html`<div class="empty-hint">当前筛选无代理规则</div>`
                  : hosts.map((h) => this._renderHostRow(h, false))}
              </div>
              ${this._error ? html`<div class="err-bar">刷新失败：${this._error}</div>` : ''}
            `}
      </div>
    `;
  }

  _renderHostRow(h, compact) {
    const primaryDomain = h.domains[0] || `Host #${h.id}`;
    const targetUrl = buildPublicUrl(h, primaryDomain, this._snapshot);
    const upstream = `${h.forwardScheme}://${h.forwardHost}:${h.forwardPort}`;
    const pinned = (this._pinnedIds || []).includes(h.id);
    return html`
      <div class="host-row ${h.status}" title="点击查看详情 · ${primaryDomain} → ${upstream}">
        <span class="dot sm ${h.status === 'online' ? 'ok' : h.status === 'offline' ? 'err' : 'idle'}"></span>
        <div class="host-main">
          <div class="host-domain">
            ${pinned ? html`<span class="pin-star" title="已置顶">★</span>` : ''}
            ${primaryDomain}${h.domains.length > 1 ? html`<span class="more-cnt">+${h.domains.length - 1}</span>` : ''}
          </div>
          ${compact ? '' : html`<div class="host-upstream">${upstream}</div>`}
        </div>
        <div class="host-tags">
          ${h.sslForced ? html`<span class="tag ssl">SSL</span>` : ''}
          ${compact
            ? html`<span class="port-txt">:${h.forwardPort}</span>`
            : h.websocket ? html`<span class="tag ws">WS</span>` : ''}
          <button
            class="row-ext-btn"
            title="新标签打开 ${targetUrl}"
            @click=${(e) => this._openUrl(e, targetUrl)}
          >${this._renderIcon('ext')}</button>
        </div>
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

    .card {
      width: 100%;
      height: 100%;
      padding: 9px 11px;
      border-radius: 12px;
      color: #0f172a;
      background: rgba(255, 255, 255, 0.72);
      border: 1px solid rgba(15, 23, 42, 0.08);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      display: flex;
      flex-direction: column;
      overflow: hidden;
      cursor: pointer;
      font-variant-numeric: tabular-nums;
      transition: border-color 0.18s ease, background 0.18s ease;
      --surface: rgba(15, 23, 42, 0.045);
      --surface-hover: rgba(15, 23, 42, 0.09);
      --border: rgba(15, 23, 42, 0.08);
      --muted: #64748b;
      --text: #0f172a;
      --ok: #10b981;
      --warn: #f59e0b;
      --err: #ef4444;
      --idle: #94a3b8;
      --accent: #0d9488;
    }

    .card:hover {
      border-color: rgba(13, 148, 136, 0.35);
    }

    .card[dark] {
      color: #f1f5f9;
      background: rgba(15, 23, 42, 0.18);
      border: 1px solid rgba(255, 255, 255, 0.10);
      --surface: rgba(255, 255, 255, 0.055);
      --surface-hover: rgba(255, 255, 255, 0.11);
      --border: rgba(255, 255, 255, 0.09);
      --muted: rgba(226, 232, 240, 0.62);
      --text: #f1f5f9;
      --idle: #64748b;
    }

    .card[dark]:hover {
      border-color: rgba(255, 255, 255, 0.22);
      background: rgba(15, 23, 42, 0.24);
    }

    .card.ssl-warn {
      border-color: rgba(245, 158, 11, 0.65) !important;
      box-shadow: inset 0 0 0 1px rgba(245, 158, 11, 0.22);
    }

    .card.ssl-expired {
      border-color: rgba(239, 68, 68, 0.72) !important;
      box-shadow: inset 0 0 0 1px rgba(239, 68, 68, 0.25);
    }

    .card.size-1x1,
    .card.size-1x2,
    .card.size-2x1 {
      padding: 8px 10px;
    }

    .col-wrap {
      display: flex;
      flex-direction: column;
      height: 100%;
      min-height: 0;
      gap: 6px;
    }

    .hdr {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 6px;
      flex-shrink: 0;
    }

    .hdr-left {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .hdr-title {
      font-size: 12.5px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .fb-pill {
      font-size: 9px;
      padding: 1px 4px;
      border-radius: 4px;
      background: rgba(245, 158, 11, 0.2);
      color: var(--warn);
      font-weight: 600;
    }

    .hdr-actions {
      display: flex;
      align-items: center;
      gap: 2px;
      flex-shrink: 0;
    }

    .time-txt {
      font-size: 10px;
      color: var(--muted);
      margin-right: 2px;
    }

    .icon-btn {
      width: 22px;
      height: 22px;
      border: none;
      border-radius: 6px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      transition: background 0.15s, color 0.15s;
    }

    .icon-btn:hover {
      background: var(--surface-hover);
      color: var(--text);
    }

    .ico { width: 13px; height: 13px; }
    .ico.xs { width: 11px; height: 11px; }
    .ico.spin { animation: spin 0.9s linear infinite; }

    @keyframes spin {
      from { transform: rotate(0deg); }
      to { transform: rotate(360deg); }
    }

    .dot {
      width: 8px;
      height: 8px;
      border-radius: 50%;
      flex-shrink: 0;
      background: var(--idle);
    }

    .dot.sm { width: 6px; height: 6px; }
    .dot.ok { background: var(--ok); box-shadow: 0 0 0 2px rgba(16, 185, 129, 0.22); }
    .dot.warn { background: var(--warn); box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.22); }
    .dot.err { background: var(--err); box-shadow: 0 0 0 2px rgba(239, 68, 68, 0.22); }

    .badge-icon {
      width: 24px;
      height: 24px;
      border-radius: 7px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      background: rgba(16, 185, 129, 0.18);
      color: var(--ok);
      flex-shrink: 0;
    }

    .badge-icon.sm { width: 19px; height: 19px; border-radius: 6px; }
    .badge-icon.err { background: rgba(239, 68, 68, 0.2); color: var(--err); }
    .badge-icon.warn { background: rgba(245, 158, 11, 0.2); color: var(--warn); }

    .ok-text { color: var(--ok) !important; }
    .warn-text { color: var(--warn) !important; }
    .err-text { color: var(--err) !important; }

    /* 1x1 */
    .mini-wrap {
      height: 100%;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 2px;
      text-align: center;
    }
    .mini-top { display: flex; align-items: center; gap: 4px; }
    .mini-brand { font-size: 10px; font-weight: 700; color: var(--muted); }
    .mini-num { font-size: 20px; font-weight: 700; line-height: 1.1; }
    .mini-sub { font-size: 11px; font-weight: 500; color: var(--muted); }
    .mini-foot { font-size: 10px; color: var(--muted); }
    .mini-label { font-size: 11px; font-weight: 600; margin-top: 4px; }

    /* 1x2 */
    .bar-wrap {
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
    }
    .bar-left { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .bar-title-group { min-width: 0; }
    .bar-title { font-size: 12px; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
    .bar-sub { font-size: 10px; color: var(--muted); display: flex; align-items: center; gap: 4px; }
    .bar-metrics { display: flex; align-items: center; gap: 10px; margin-left: auto; }
    .b-metric { display: flex; flex-direction: column; align-items: center; line-height: 1.15; }
    .b-val { font-size: 12px; font-weight: 700; }
    .b-lbl { font-size: 9px; color: var(--muted); }

    /* 2x1 */
    .tall-wrap { height: 100%; display: flex; flex-direction: column; justify-content: space-between; }
    .tall-head { display: flex; align-items: center; justify-content: center; gap: 5px; }
    .tall-title { font-size: 11px; font-weight: 700; color: var(--muted); }
    .tall-main { text-align: center; }
    .tall-big { font-size: 28px; font-weight: 700; color: var(--ok); line-height: 1; }
    .tall-sub { font-size: 10px; color: var(--muted); margin-top: 3px; }
    .tall-stats { display: flex; flex-direction: column; gap: 3px; background: var(--surface); padding: 6px; border-radius: 8px; }
    .t-row { display: flex; justify-content: space-between; font-size: 10px; color: var(--muted); }
    .t-row b { color: var(--text); font-weight: 600; }

    /* 2x2 */
    .kpi-grid-2 { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; }
    .kpi-chip {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 5px 7px;
      display: flex;
      flex-direction: column;
      transition: background 0.15s;
    }
    .kpi-chip:hover { background: var(--surface-hover); }
    .k-lbl { font-size: 9.5px; color: var(--muted); }
    .k-val { font-size: 14px; font-weight: 700; line-height: 1.2; }
    .k-val small { font-size: 10.5px; font-weight: 500; color: var(--muted); }
    .mini-list { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 3px; overflow-y: auto; }

    /* 2x4 split — tightened left KPI column so SSL fits cleanly without clipping */
    .split-body {
      flex: 1;
      min-height: 0;
      display: flex;
      gap: 9px;
      overflow: hidden;
    }

    .side-kpi {
      width: 112px;
      flex-shrink: 0;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      gap: 4px;
      min-height: 0;
    }

    .hero-stat {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 8px;
      padding: 5px 6px;
      display: flex;
      align-items: baseline;
      justify-content: center;
      gap: 5px;
    }

    .hero-num {
      font-size: 19px;
      font-weight: 700;
      line-height: 1.05;
    }

    .hero-num small {
      font-size: 11px;
      color: var(--muted);
      font-weight: 500;
    }

    .hero-lbl {
      font-size: 9.5px;
      color: var(--muted);
    }

    .side-grid {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 4px;
    }

    .s-pill {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 6px;
      padding: 3px 5px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 9.5px;
      color: var(--muted);
      line-height: 1.2;
    }

    .s-pill b {
      font-size: 11px;
      color: var(--text);
      font-weight: 700;
    }

    .cert-chip {
      background: rgba(16, 185, 129, 0.14);
      border: 1px solid rgba(16, 185, 129, 0.28);
      border-radius: 7px;
      padding: 4px 7px;
      display: flex;
      align-items: center;
      justify-content: space-between;
      font-size: 10px;
      line-height: 1.2;
      flex-shrink: 0;
    }

    .cert-chip.warn {
      background: rgba(245, 158, 11, 0.16);
      border-color: rgba(245, 158, 11, 0.42);
      color: var(--warn);
    }

    .cert-chip.err {
      background: rgba(239, 68, 68, 0.16);
      border-color: rgba(239, 68, 68, 0.45);
      color: var(--err);
    }

    /* 4x4 */
    .kpi-strip { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; }
    .filter-bar { display: flex; gap: 5px; flex-shrink: 0; }
    .pill-btn {
      border: 1px solid var(--border);
      background: var(--surface);
      color: var(--muted);
      border-radius: 999px;
      padding: 2px 9px;
      font-size: 10px;
      cursor: pointer;
    }
    .pill-btn.active { background: var(--accent); border-color: var(--accent); color: #fff; }

    /* Host list */
    .host-list {
      flex: 1;
      min-width: 0;
      min-height: 0;
      overflow-y: auto;
      display: flex;
      flex-direction: column;
      gap: 3.5px;
      padding-right: 2px;
    }

    .host-list::-webkit-scrollbar,
    .mini-list::-webkit-scrollbar { width: 3px; }
    .host-list::-webkit-scrollbar-thumb,
    .mini-list::-webkit-scrollbar-thumb {
      background: rgba(148, 163, 184, 0.32);
      border-radius: 999px;
    }

    .host-row {
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 4px 7px;
      border-radius: 7px;
      background: var(--surface);
      border: 1px solid transparent;
      transition: background 0.15s, border-color 0.15s;
    }

    .host-row:hover {
      background: var(--surface-hover);
      border-color: var(--border);
    }

    .host-row.offline {
      border-color: rgba(239, 68, 68, 0.38);
      background: rgba(239, 68, 68, 0.09);
    }

    .host-row.disabled { opacity: 0.58; }

    .host-main { flex: 1; min-width: 0; }
    .host-domain {
      font-size: 11px;
      font-weight: 600;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      display: flex;
      align-items: center;
      gap: 3px;
    }

    .pin-star {
      color: #f59e0b;
      font-size: 10px;
      flex-shrink: 0;
    }

    .more-cnt { font-size: 9px; color: var(--muted); font-weight: 500; }
    .host-upstream {
      font-size: 9.5px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }

    .host-tags { display: flex; align-items: center; gap: 3px; flex-shrink: 0; }
    .tag { font-size: 8.5px; font-weight: 600; padding: 1px 4px; border-radius: 4px; }
    .tag.ssl { background: rgba(16, 185, 129, 0.16); color: var(--ok); }
    .tag.ws { background: rgba(14, 165, 233, 0.16); color: #0284c7; }
    .card[dark] .tag.ws { color: #38bdf8; }
    .port-txt { font-size: 10px; color: var(--muted); }

    .row-ext-btn {
      width: 18px;
      height: 18px;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      opacity: 0.6;
      transition: opacity 0.15s, background 0.15s, color 0.15s;
    }

    .host-row:hover .row-ext-btn { opacity: 1; }
    .row-ext-btn:hover { background: var(--surface-hover); color: var(--accent); }

    .state-box {
      flex: 1;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      text-align: center;
      gap: 6px;
      padding: 6px;
    }

    .state-box.compact { height: 100%; }
    .state-title { font-size: 12px; font-weight: 600; }
    .state-desc { font-size: 10.5px; color: var(--muted); max-width: 240px; line-height: 1.4; }
    .state-actions { display: flex; gap: 6px; }

    .btn-primary {
      border: none;
      border-radius: 7px;
      background: var(--accent);
      color: #fff;
      font-size: 11px;
      font-weight: 600;
      padding: 5px 12px;
      cursor: pointer;
    }
    .btn-primary.sm { padding: 3px 9px; font-size: 10.5px; }
    .btn-ghost {
      border: 1px solid var(--border);
      border-radius: 7px;
      background: transparent;
      color: var(--text);
      font-size: 10.5px;
      padding: 3px 9px;
      cursor: pointer;
    }

    .empty-hint { font-size: 11px; color: var(--muted); text-align: center; padding: 14px 0; }
    .err-bar {
      font-size: 10px;
      color: var(--err);
      background: rgba(239, 68, 68, 0.1);
      padding: 2px 7px;
      border-radius: 5px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      flex-shrink: 0;
    }
  `;
}
