/**
 * NPM Monitor Configuration Page (v1.1.0)
 * Supports primary + fallback URL automatic failover.
 */
import { SunPanelPageElement } from '@sun-panel/micro-app';
import { html, css } from 'lit';
import {
  loadConfig,
  saveConfig,
  testConnection,
} from '../../services/npmApi.js';

export class NpmConfigPage extends SunPanelPageElement {
  static properties = {
    _url: { state: true },
    _fallbackUrl: { state: true },
    _httpsPort: { state: true },
    _httpPort: { state: true },
    _identity: { state: true },
    _secret: { state: true },
    _hasSavedSecret: { state: true },
    _title: { state: true },
    _refreshInterval: { state: true },
    _showDisabled: { state: true },
    _testing: { state: true },
    _saving: { state: true },
    _testResult: { state: true },
    _message: { state: true },
  };

  constructor() {
    super();
    this._url = '';
    this._fallbackUrl = '';
    this._httpsPort = '';
    this._httpPort = '';
    this._identity = '';
    this._secret = '';
    this._hasSavedSecret = false;
    this._title = 'NPM 监控';
    this._refreshInterval = 60;
    this._showDisabled = true;
    this._testing = false;
    this._saving = false;
    this._testResult = null;
    this._message = null;
    this._msgTimer = null;
  }

  async onInitialized() {
    const widgetCfg = this.spCtx?.widgetInfo?.config || {};
    this._title = widgetCfg.title || 'NPM 监控';
    const interval = Number(widgetCfg.refreshInterval);
    this._refreshInterval = Number.isFinite(interval) && interval >= 0 ? interval : 60;
    this._showDisabled = widgetCfg.showDisabled !== false;

    const cfg = await loadConfig(this.spCtx);
    this._url = cfg.url || '';
    this._fallbackUrl = cfg.fallbackUrl || '';
    this._httpsPort = cfg.httpsPort || '';
    this._httpPort = cfg.httpPort || '';
    if (cfg.identity) this._identity = cfg.identity;
    if (cfg.secret) {
      this._secret = cfg.secret;
      this._hasSavedSecret = true;
    }
  }

  onDisconnected() {
    if (this._msgTimer !== null && this.spCtx?.api?.timer) {
      this.spCtx.api.timer.clearTimeout(this._msgTimer);
      this._msgTimer = null;
    }
  }

  _showMessage(text, isError = false) {
    this._message = { text, isError };
    if (this._msgTimer !== null && this.spCtx?.api?.timer) {
      this.spCtx.api.timer.clearTimeout(this._msgTimer);
    }
    if (this.spCtx?.api?.timer) {
      this._msgTimer = this.spCtx.api.timer.setTimeout(() => {
        this._message = null;
      }, 3500);
    }
  }

  async _handleTest() {
    this._testing = true;
    this._testResult = null;
    try {
      const res = await testConnection(this.spCtx, {
        url: this._url,
        identity: this._identity,
        secret: this._secret,
      });
      this._testResult = { ok: true, data: res };
      this._showMessage('连接成功');
    } catch (err) {
      this._testResult = { ok: false, error: err?.message || '连接失败' };
      this._showMessage(err?.message || '连接失败', true);
    } finally {
      this._testing = false;
    }
  }

  async _handleSave(e) {
    e.preventDefault();
    if (!this._url.trim() || !this._identity.trim() || !this._secret) {
      this._showMessage('请完整填写 NPM 地址、邮箱和密码', true);
      return;
    }

    this._saving = true;
    try {
      await saveConfig(this.spCtx, {
        url: this._url,
        fallbackUrl: this._fallbackUrl,
        httpsPort: this._httpsPort,
        httpPort: this._httpPort,
        identity: this._identity,
        secret: this._secret,
      });
      this._hasSavedSecret = true;

      if (this.spCtx?.api?.widget?.save && this.spCtx?.widgetInfo) {
        await this.spCtx.api.widget.save({
          ...this.spCtx.widgetInfo,
          config: {
            ...(this.spCtx.widgetInfo.config || {}),
            title: this._title.trim() || 'NPM 监控',
            refreshInterval: Number(this._refreshInterval),
            showDisabled: Boolean(this._showDisabled),
          },
        });
      }

      this._showMessage('配置已保存，小部件将自动刷新');
    } catch (err) {
      this._showMessage(`保存失败：${err?.message || err}`, true);
    } finally {
      this._saving = false;
    }
  }

  render() {
    const dark = Boolean(this.spCtx?.darkMode);
    return html`
      <div class="page" ?dark=${dark}>
        <form class="form" @submit=${this._handleSave}>
          <div class="section">
            <div class="section-title">NPM 服务连接</div>

            <label class="field">
              <span>主服务地址</span>
              <input
                type="url"
                placeholder="http://192.168.1.100:81"
                .value=${this._url}
                @input=${(e) => { this._url = e.target.value; }}
                required
              />
            </label>

            <label class="field">
              <span>备用地址（可选，自动回退）</span>
              <input
                type="url"
                placeholder="http://npm:81"
                .value=${this._fallbackUrl}
                @input=${(e) => { this._fallbackUrl = e.target.value; }}
              />
              <div class="hint">请先在 Sun-Panel「微应用管理 → 管理 → 联网权限」中放行您填写的 NPM 地址与端口。</div>
            </label>

            <div class="port-row">
              <label class="field">
                <span>HTTPS 访问端口</span>
                <input
                  type="text"
                  inputmode="numeric"
                  placeholder="443（非默认如 18443）"
                  .value=${this._httpsPort}
                  @input=${(e) => { this._httpsPort = e.target.value; }}
                />
              </label>
              <label class="field">
                <span>HTTP 访问端口</span>
                <input
                  type="text"
                  inputmode="numeric"
                  placeholder="80（非默认如 1880）"
                  .value=${this._httpPort}
                  @input=${(e) => { this._httpPort = e.target.value; }}
                />
              </label>
            </div>
            <div class="hint">用于“一键测活”、打开域名和复制地址；留空或填 443 / 80 时自动省略端口。</div>

            <label class="field">
              <span>账号邮箱</span>
              <input
                type="email"
                placeholder="admin@example.com"
                .value=${this._identity}
                @input=${(e) => { this._identity = e.target.value; }}
                required
              />
            </label>

            <label class="field">
              <span>登录密码</span>
              <input
                type="password"
                placeholder=${this._hasSavedSecret ? '已保存（可重新输入修改）' : '请输入 NPM 密码'}
                .value=${this._secret}
                @input=${(e) => { this._secret = e.target.value; }}
                required
              />
            </label>
          </div>

          <div class="section">
            <div class="section-title">显示与刷新</div>

            <label class="field">
              <span>卡片标题</span>
              <input
                type="text"
                placeholder="NPM 监控"
                .value=${this._title}
                @input=${(e) => { this._title = e.target.value; }}
              />
            </label>

            <label class="field">
              <span>自动刷新间隔</span>
              <select
                .value=${String(this._refreshInterval)}
                @change=${(e) => { this._refreshInterval = Number(e.target.value); }}
              >
                <option value="30">每 30 秒</option>
                <option value="60">每 60 秒（推荐）</option>
                <option value="120">每 2 分钟</option>
                <option value="300">每 5 分钟</option>
                <option value="0">仅手动刷新</option>
              </select>
            </label>

            <label class="toggle-row">
              <span>在小部件中显示已停用代理</span>
              <input
                type="checkbox"
                .checked=${this._showDisabled}
                @change=${(e) => { this._showDisabled = e.target.checked; }}
              />
            </label>
          </div>

          ${this._testResult
            ? html`
                <div class="result-box ${this._testResult.ok ? 'ok' : 'err'}">
                  ${this._testResult.ok
                    ? html`
                        <div><strong>连接正常</strong> · NPM ${this._testResult.data.version}</div>
                        <div class="result-sub">
                          反向代理 ${this._testResult.data.proxy} · 重定向 ${this._testResult.data.redirection} ·
                          流转发 ${this._testResult.data.stream} · 404 主机 ${this._testResult.data.dead} ·
                          SSL 证书 ${this._testResult.data.certificates}
                        </div>
                      `
                    : html`<div><strong>连接失败：</strong>${this._testResult.error}</div>`}
                </div>
              `
            : ''}

          ${this._message
            ? html`<div class="toast ${this._message.isError ? 'err' : 'ok'}">${this._message.text}</div>`
            : ''}

          <div class="actions">
            <button type="button" class="btn secondary" ?disabled=${this._testing || this._saving} @click=${this._handleTest}>
              ${this._testing ? '测试中...' : '测试连接'}
            </button>
            <button type="submit" class="btn primary" ?disabled=${this._saving || this._testing}>
              ${this._saving ? '保存中...' : '保存配置'}
            </button>
          </div>
        </form>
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
      padding: 16px;
      overflow-y: auto;
      background: #ffffff;
      color: #0f172a;
      --surface: #f8fafc;
      --border: #e2e8f0;
      --muted: #64748b;
      --accent: #0d9488;
      --ok: #10b981;
      --err: #ef4444;
    }

    .page[dark] {
      background: #141923;
      color: #f1f5f9;
      --surface: #1e2533;
      --border: rgba(255, 255, 255, 0.12);
      --muted: #94a3b8;
    }

    .form { display: flex; flex-direction: column; gap: 12px; }

    .section {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 10px;
      padding: 12px 14px;
      display: flex;
      flex-direction: column;
      gap: 9px;
    }

    .section-title { font-size: 13px; font-weight: 700; }

    .field {
      display: flex;
      flex-direction: column;
      gap: 4px;
      font-size: 12px;
      font-weight: 500;
    }

    input[type='text'],
    input[type='url'],
    input[type='email'],
    input[type='password'],
    select {
      width: 100%;
      padding: 7px 10px;
      border-radius: 8px;
      border: 1px solid var(--border);
      background: #ffffff;
      color: #0f172a;
      font-size: 12.5px;
      outline: none;
    }

    .page[dark] input[type='text'],
    .page[dark] input[type='url'],
    .page[dark] input[type='email'],
    .page[dark] input[type='password'],
    .page[dark] select {
      background: #0f141e;
      color: #f1f5f9;
    }

    input:focus, select:focus { border-color: var(--accent); }

    .quick-row { display: flex; gap: 6px; margin-top: 2px; }
    .port-row { display: grid; grid-template-columns: 1fr 1fr; gap: 10px; }
    .quick-btn {
      border: 1px solid var(--border);
      background: transparent;
      color: var(--muted);
      border-radius: 6px;
      padding: 2px 8px;
      font-size: 11px;
      cursor: pointer;
    }
    .quick-btn:hover { border-color: var(--accent); color: var(--accent); }

    .hint { font-size: 11px; color: var(--muted); font-weight: 400; line-height: 1.4; }
    .toggle-row { display: flex; align-items: center; justify-content: space-between; font-size: 12px; cursor: pointer; }

    .result-box { border-radius: 8px; padding: 10px 12px; font-size: 12px; line-height: 1.45; }
    .result-box.ok { background: rgba(16, 185, 129, 0.12); border: 1px solid rgba(16, 185, 129, 0.3); color: var(--ok); }
    .result-box.err { background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.3); color: var(--err); }
    .result-sub { font-size: 11px; margin-top: 2px; opacity: 0.92; }

    .toast { font-size: 12px; padding: 7px 10px; border-radius: 8px; text-align: center; }
    .toast.ok { background: rgba(13, 148, 136, 0.14); color: var(--accent); }
    .toast.err { background: rgba(239, 68, 68, 0.14); color: var(--err); }

    .actions { display: flex; justify-content: flex-end; gap: 8px; }
    .btn { padding: 8px 16px; border-radius: 8px; font-size: 12.5px; font-weight: 600; cursor: pointer; border: none; }
    .btn:disabled { opacity: 0.6; cursor: not-allowed; }
    .btn.primary { background: var(--accent); color: #ffffff; }
    .btn.secondary { background: var(--surface); color: inherit; border: 1px solid var(--border); }
  `;
}
