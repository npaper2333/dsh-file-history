# DSH 会话文件历史

DeepSeek Harness（DSH）插件：打开「会话面板」（显示会话面板）后，在面板中新增 **「文件历史」** 分区，列出当前会话历来发送过的所有图片和文件附件。

## 功能

- **完整历史**：Host 端通过 `ctx.sessionPersistence.open(sessionId, 'read')` 读取该会话的完整持久化日志（不是只看当前已加载的消息窗口），因此很早以前放进去的文件也能看到。
- **包含两类文件**：从 `source.kind === 'user'` 的 `user/message` 提取：
  - 上传/粘贴的 `image` / `file` 附件块；
  - 输入框 `@文件` 引用（文本中的 `@路径` / `@"带空格路径"`）。
  分别按附件 ID / 路径规范化去重，按最新在前排序；工具截图、模型输出图片和注入的上下文不算。
- **图片**：小缩略图列表（36×36），点击打开大图浮层预览，Esc 或点击空白关闭。
- **上传文件**：显示文件类型图标、文件名、大小；点击经鉴权路由下载原文件（校验该附件确实属于本会话日志）。
- **@引用文件**：显示文件类型图标、文件名与时间；点击通过 DSH 右侧文档预览打开原文件（复用 `sidebarRight.openResource` 与官方 `sessionFileAddress` 地址格式，按当前会话工作目录解析相对路径）。
- **自动刷新**：会话面板打开时加载；当会话新增回合（例如刚发送带附件的消息）时自动重新拉取。无文件时该分区不显示，不占用面板空间。
- **中英双语**：标题、空状态、加载/错误提示、导出文件名等均有中文和英文。

## 实现概览

- **Host**（`index.js`）：
  - `inject: ['webServer', 'sessionPersistence', 'attachments']`。
  - 注册三个带 `auth: 'required'` 的同源 HTTP 路由：
    - `GET /session-file-history/list?sessionId=...&fresh=1` → `{ files: [{ kind, attachmentId, name, bytes, width?, height?, mediaType?, seq, time }] }`。
    - `GET /session-file-history/image?sessionId=...&attachmentId=...` → 通过 `ctx.attachments.readImage(ref)` 返回图片字节。
    - `GET /session-file-history/file?sessionId=...&attachmentId=...` → 通过 `ctx.attachments.readFileStream(ref)` 流式下载原文件。
  - 读取前若该会话正在 Host 运行，会先尝试 `ctx.sessions.flush(session)` 把最新事件刷入存储。
  - 短 TTL 缓存每个会话的附件索引，避免每张缩略图都重新读取完整日志。
- **Client**（`client.js`）：
  - 注册 `conversation.session.panel.section`：id `file-history`，order 10，标题「文件历史」/「File history」。
  - 通过 `useChat` 选择已加载回合数作为刷新信号，fetch 同源列表；用 `ReactDOM.createPortal` 渲染图片大图浮层。
  - 所有颜色用 DSH 主题变量（`--dsw-alias-*`、`--dsw-specific-selector` 等），无需硬编码主题色。

## 安装

把本目录作为本地插件安装到当前 DSH profile（插件管理器或 `plugin_manager` 的 `install_bundle`），刷新页面后打开会话面板即可看到「文件历史」。

## 限制

- 只展示发送成功的用户附件与 `@文件` 引用（保存在会话日志中的用户消息里）；添加到输入框但未发送或已移除的草稿不会记录。
- 历史中的工具输出图片与助手生成图片不会列在这里。
- 与 DSH 本身的会话权限一致：需要已登录并能打开该会话。
