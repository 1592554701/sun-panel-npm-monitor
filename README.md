# NPM 代理监控（Sun-Panel V2 微应用）

实时监控 **Nginx Proxy Manager** 的反向代理、重定向、流转发（TCP/UDP）、404 主机、SSL 证书到期状态及操作日志。采用通透磨砂玻璃设计，完美适配 Sun-Panel V2 深浅色主题。

## 界面预览

### 多尺寸玻璃卡片
![多尺寸玻璃卡片](./docs/gallery-1-widgets.png)

### 全功能监控详情与实时探测
![全功能监控详情](./docs/gallery-2-dashboard.png)

### 主备回退、自定义端口、SSL 续签与操作日志
![主备回退与特性展示](./docs/gallery-3-features.png)

## 主要功能

- **全尺寸自适应卡片**：支持 `1x1` / `1x2` / `2x1` / `2x2` / `2x4` / `4x4` / `1xfull`，点击卡片任意位置直接打开详情面板。
- **主备地址自动回退**：支持配置主 NPM API 地址及可选备用地址（如 Docker 内网地址），主地址无法连通时自动回退。
- **自定义访问端口**：支持配置非默认 HTTPS / HTTP 端口（留空或填 `443` / `80` 时自动省略端口号），统一用于测活、域名跳转与复制。
- **一键测活 & 单条测活**：全部通过 Sun-Panel 平台 `spCtx.api.network.request` 服务端代理测活并显示响应延迟（ms）；待测活域名需在微应用联网权限白名单中放行。
- **常用代理置顶（★）**：置顶状态保存在用户私有数据节点，自动排在小部件顶部。
- **快捷操作与二次确认**：
  - 反向代理一键复制公网域名 / 内网目标地址
  - 反向代理启用 / 停用开关（内联二次确认）
  - Let's Encrypt SSL 证书手动续签（内联二次确认）
  - 操作日志 Tab 查看最近 50 条 NPM 变更记录
- **证书临期预警**：证书剩余 ≤ 14 天或已过期时，小部件边框自动高亮提醒。

## 权限与安全说明

| 权限 / 节点 | 说明 |
| --- | --- |
| `network` | 访问用户自行配置的 NPM API（默认白名单为空，无任何硬编码外部地址） |
| `dataNode` (`npmConfig`, user, private) | 仅对当前登录用户可见，保存 NPM 地址、端口、账号与密码 |
| `dataNode` (`npmAuth`, user, private) | 缓存登录 Token，通过 Sun-Panel 服务端 `templateReplacements` 注入 `Authorization` 请求头 |
| `dataNode` (`npmPrefs`, user, private) | 保存置顶的反向代理 ID 列表 |

- 所有定时任务严格使用 Sun-Panel 平台 `spCtx.api.timer` 接口，组件卸载时自动清理，无内存泄漏。

## 安装与配置

1. 在 Sun-Panel V2 打开 **微应用管理 → 本地安装**（或在微应用商店安装），上传 `nixx-npm-monitor-1.2.1.zip`。
2. **放行联网权限**：在 **微应用管理 → 找到 NPM 代理监控 → 管理 → 联网权限** 中添加你的 NPM 管理地址与端口（例如 `192.168.1.100:81`）。
3. 回到面板点击 **添加小部件 → NPM 监控**，选择喜欢的大小。
4. 点击卡片进入配置页，填写 NPM 主地址（及可选备用地址）、HTTPS/HTTP 访问端口、管理员邮箱与密码，点击 **测试连接** 确认无误后点击 **保存配置**。

## 本地开发与构建

```bash
npm install

# 本地开发（microAppId 自动加 -dev 后缀）
npm run dev

# 测试包构建（microAppId 自动加 -test 后缀并开启 debug）
npm run pack:test

# 生产包构建（输出到 packages/）
npm run pack
```

## License

[MIT](./LICENSE)
