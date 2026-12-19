# 会话文件历史

## 功能

在会话面板（「显示会话面板」）中加入自定义分区「文件历史」/「File history」，列出当前会话历来发送过的用户附件。

## 数据来源

- Host 侧使用 `ctx.sessionPersistence.open(sessionId, 'read')`，`await handle.read(0, undefined)` 一次读取完整持久化日志，`finally handle.close()`。
- 读取前如 `ctx.get('sessions')?.get(sessionId)` 存在，先尝试 `sessions.flush(live)`，确保最新事件落盘（失败不阻塞，回退读已持久化部分）。
- 仅收集 `event.type === 'user/message'` 且 `event.data.source.kind === 'user'`（缺失 source 的旧日志也接受）中的：
  - `part.type === 'image'` 且 `part.attachment.attachmentId` 存在 → kind `image`。
  - `part.type === 'file'` 且 `part.attachment.attachmentId` 存在 → kind `file`。
  - `part.type === 'text'` 中的 `@路径` / `@"带空格路径"`（正则 `/(?:^|\s)@(?:"([^"\r\n]+)"|([^\s]+))/gu`）→ kind `reference`，记录 `path` 与 basename `name`；Windows 绝对路径/UNC 按小写规范化去重，其他保留路径大小写。
- 从日志尾部向前遍历，文件按最新在前；附件按 `kind + attachmentId` 去重，引用按 `reference:规范化路径` 去重（重复放入同一路径只保留最新一次）。附件返回元数据：`kind, attachmentId, name, bytes, width, height, mediaType, seq, time`；引用返回：`kind:'reference', path, name, seq, time`。
- Host 缓存：`Map<sessionId, { at, entries }>`，TTL 1500ms；list 路由带 `fresh=1` 时强制重读；image/file 路由使用缓存且缓存不存在时读取一次。缓存最多保留约 100 个会话（简单清理）。

## HTTP 路由

均通过 `ctx.webServer.register({ kind: 'exact', path, auth: 'required', handler })` 注册，需同源鉴权，仅接受 GET/HEAD，返回 `Cache-Control: no-store` 的列表 JSON 或附件字节。

1. `/session-file-history/list?sessionId=...&fresh=1`
   - 返回 `{ files: [...] }`。
   - 会话不存在 → 404 `{ error: 'session not found' }`；错误 → 500。
2. `/session-file-history/image?sessionId=...&attachmentId=...`
   - 仅返回本会话日志中确实存在的 image 附件（按 attachmentId 查找）。
   - `ctx.attachments.readImage(ref)` → 200，Content-Type 为 mediaType，Content-Length，Cache-Control private,max-age=3600，X-Content-Type-Options nosniff。
3. `/session-file-history/file?sessionId=...&attachmentId=...`
   - 仅返回本会话日志中确实存在的 file 附件。
   - `ctx.attachments.readFileStream(ref)` → 200 流式响应，Content-Type application/octet-stream，Content-Disposition `attachment; filename*=UTF-8''...`，Content-Length 用 ref.bytes（有效时），支持 backpressure（`res.write` 返回 false 时等 `drain`）。

## 客户端

- `window.__ModuleLoader__.load` 注册 `@local/dsh-file-history`，factory 内 `require('react')` / `require('react-dom')` / createElement，`inject: ['slots','locale']`。
- 注册 locale 命名空间 `fileHistory`：zh/en 字典（标题、空状态、加载中、加载失败、重试、图片、文件、未知类型、关闭预览等）。
- 注册 `conversation.session.panel.section`：id `file-history`，order 10，label 由 locale 的 `sectionTitle` 提供。标准 session props 中 `useChat` 用于读取 `snapshot.navigation.items().length`，回合数变化时触发重新 fetch。
- 组件挂载或 `sessionId`/回合数变化时 fetch `/session-file-history/list?sessionId=<encodeURIComponent>&fresh=1`，`credentials: 'same-origin', cache: 'no-store'`；用 alive 标志防止过期响应写状态。
- 状态：loading 时不占空间返回 null（避免闪烁）；ready 且无文件返回 null（官方 section 空内容自动隐藏）；error 显示小字提示 + 重试按钮。
- 列表：
  - 根 `.fh-list` 纵向 flex，max-height 240px，overflow-y auto，gap 2px。
  - 每项 36px 行：图片用 `<img src="/session-file-history/image?...">` 缩略图（object-fit cover），文件/引用用文件图标；右侧名称 + 元信息（`扩展名 · 大小 · 日期`）。图片项是 button（点击开大图）；上传文件项是 `<a href="/session-file-history/file?..." download={name}>`；`@文件` 引用项是 button，点击调用 `sidebarRight.openResource(sessionFileAddress(sessionId, resolveWorkspacePath(cwd,path)))` 在右侧文档预览中打开（`sessionDirectory` 优先取 live `workingDirectory` projection，再退回 sessions 列表投影/cwd；路径工具函数与官方实现保持一致并内联在 client.js）。
  - 加载失败图片仍可点击打开原图路由；文件大小用 1024 进制格式化。
- 大图：点击图片后用 `ReactDOM.createPortal` 在 document.body 渲染 `.fh-lightbox`，Esc 监听关闭，点击背景关闭，点击图片不关闭。
- 样式全部使用 DSH 主题变量，无外部资源。

## 安装与验证

- `package.json`：`@local/dsh-file-history`，客户端 + Host 路由；`dsh.bundle.patch` 指 `cordis.patch.yml`；`dsh.client.inject` 含 locale、ui-conversation、ui-session-panel、ui-sidebar-right；客户端 `inject: ['slots','locale','sidebarRight','sessions']`。
- 安装：`plugin_manager install_bundle` 指向本目录；验证插件 active，`conversation.session.panel.section` 出现 `file-history` occupant。实际面板视觉需刷新后确认。
