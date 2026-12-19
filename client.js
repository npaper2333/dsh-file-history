window.__ModuleLoader__.load({
  id: '@local/dsh-file-history',
  factory(require) {
    const React = require('react')
    const ReactDOM = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const NS = 'fileHistory'
    const DICT = {
      zh: {
        sectionTitle: '文件历史',
        loading: '正在读取历史文件…',
        loadFailed: '读取历史文件失败',
        retry: '重试',
        empty: '还没有发送过文件',
        imageAlt: '图片',
        unknownFile: '文件',
        downloadTitle: '下载 {name}',
        openFileTitle: '打开 {name}',
        previewTitle: '查看 {name}',
        closePreview: '关闭预览',
        imageLoadFailed: '图片加载失败',
      },
      en: {
        sectionTitle: 'File history',
        loading: 'Loading file history…',
        loadFailed: 'Failed to load file history',
        retry: 'Retry',
        empty: 'No files sent yet',
        imageAlt: 'Image',
        unknownFile: 'File',
        downloadTitle: 'Download {name}',
        openFileTitle: 'Open {name}',
        previewTitle: 'View {name}',
        closePreview: 'Close preview',
        imageLoadFailed: 'Image failed to load',
      },
    }

    const CSS = `
.fh-root{display:flex;flex-direction:column;min-width:0;font-family:inherit;color:var(--dsw-alias-label-primary);}
.fh-list{display:flex;flex-direction:column;gap:2px;max-height:240px;overflow-y:auto;padding:1px 0;overscroll-behavior:contain;}
.fh-item{appearance:none;display:flex;align-items:center;gap:8px;width:100%;min-width:0;box-sizing:border-box;margin:0;padding:4px 6px;border:0;border-radius:7px;background:transparent;color:inherit;font:inherit;text-align:left;text-decoration:none;cursor:pointer;}
.fh-item:hover{background:var(--dsw-alias-interactive-bg-hover);}
.fh-item:focus-visible,.fh-retry:focus-visible{outline:2px solid var(--dsw-alias-state-business-primary);outline-offset:-1px;}
.fh-thumb{position:relative;display:grid;place-items:center;flex:none;width:36px;height:36px;border-radius:6px;overflow:hidden;background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border:1px solid var(--dsw-alias-border-l1);box-sizing:border-box;}
.fh-thumb-wrap{display:inline-flex;flex:none;}
.fh-thumb img{display:block;width:100%;height:100%;object-fit:cover;}
.fh-thumb svg{width:17px;height:17px;}
.fh-meta{display:flex;flex-direction:column;gap:2px;min-width:0;flex:1 1 auto;}
.fh-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:12px;line-height:1.4;color:var(--dsw-alias-label-primary);}
.fh-sub{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:10.5px;line-height:1.35;color:var(--dsw-alias-label-secondary);}
.fh-error{display:flex;align-items:center;justify-content:space-between;gap:8px;padding:4px 2px;font-size:11.5px;line-height:1.5;color:var(--dsw-alias-state-error-primary);}
.fh-retry{appearance:none;flex:none;padding:2px 7px;border:1px solid var(--dsw-alias-border-l2);border-radius:5px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;line-height:1.4;cursor:pointer;}
.fh-lightbox{position:fixed;inset:0;z-index:10000;display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(0,0,0,.72);cursor:zoom-out;}
.fh-lightbox img{display:block;max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;box-shadow:0 10px 40px rgba(0,0,0,.35);cursor:default;background:var(--dsw-alias-bg-layer-1);}
`

    function formatBytes(value) {
      const bytes = Number(value)
      if (!Number.isFinite(bytes) || bytes < 0) return ''
      if (bytes < 1024) return bytes + ' B'
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(bytes < 10240 ? 1 : 0) + ' KB'
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
    }

    function formatTime(value) {
      const ms = Number(value)
      if (!Number.isFinite(ms) || ms <= 0) return ''
      const date = new Date(ms)
      const now = new Date()
      const pad = n => String(n).padStart(2, '0')
      const time = pad(date.getHours()) + ':' + pad(date.getMinutes())
      if (date.getFullYear() === now.getFullYear()) return pad(date.getMonth() + 1) + '-' + pad(date.getDate()) + ' ' + time
      return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    }

    function fileExt(name) {
      const base = String(name || '')
      const index = base.lastIndexOf('.')
      if (index <= 0 || index === base.length - 1) return ''
      return base.slice(index + 1).toUpperCase().slice(0, 8)
    }

    function listUrl(sessionId) {
      return '/session-file-history/list?sessionId=' + encodeURIComponent(sessionId) + '&fresh=1'
    }

    function imageUrl(sessionId, attachmentId) {
      return '/session-file-history/image?sessionId=' + encodeURIComponent(sessionId) + '&attachmentId=' + encodeURIComponent(attachmentId)
    }

    function fileUrl(sessionId, attachmentId) {
      return '/session-file-history/file?sessionId=' + encodeURIComponent(sessionId) + '&attachmentId=' + encodeURIComponent(attachmentId)
    }

    function sessionDirectory(sessions, sessionId) {
      let live
      try {
        live = sessions.binding(sessionId)?.session.projections.faceOf('workingDirectory').getSnapshot()
      } catch { /* ignore */ }
      if (typeof live === 'string') return live
      const state = sessions.list.getSnapshot()
      const row = state.byId && state.byId[sessionId]
      const projected = state.projectionsBySession && state.projectionsBySession[sessionId]
      const fromProjection = projected && projected.values ? Reflect.get(projected.values, 'workingDirectory') : undefined
      if (typeof fromProjection === 'string') return fromProjection
      const fromSummary = row && row.projectionValues ? Reflect.get(row.projectionValues, 'workingDirectory') : undefined
      if (typeof fromSummary === 'string') return fromSummary
      return row && typeof row.cwd === 'string' ? row.cwd : undefined
    }

    function isAbsolutePath(path) {
      return path.startsWith('/') || /^[A-Za-z]:[/\\]/.test(path) || path.startsWith('\\\\')
    }

    function resolveWorkspacePath(cwd, path) {
      if (isAbsolutePath(path)) return path
      if (!cwd) return path
      const separator = /^[A-Za-z]:[/\\]/.test(cwd) && cwd.includes('\\') ? '\\' : '/'
      return cwd.replace(/[/\\]+$/, '') + separator + path.replace(/^(?:\.?[/\\])+/, '')
    }

    function sessionFileAddress(sessionId, path) {
      const encodeSegment = segment => encodeURIComponent(segment).replace(/%3A/gi, ':')
      const normalized = path.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '')
      return 'dsh-resource://file/session/' + encodeSegment(sessionId) + '/' + normalized.split('/').map(encodeSegment).join('/')
    }

    function FileIcon() {
      return h('svg', { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': 'true' },
        h('path', { d: 'M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8l-5-5Z' }),
        h('path', { d: 'M14 3v5h5' }),
      )
    }

    function ImageThumb({ sessionId, item, t }) {
      const [failed, setFailed] = useState(false)
      if (failed) return h('span', { className: 'fh-thumb', title: t('imageLoadFailed') }, h(FileIcon))
      return h('span', { className: 'fh-thumb' },
        h('img', {
          src: imageUrl(sessionId, item.attachmentId),
          alt: item.name || t('imageAlt'),
          loading: 'lazy',
          onError: () => setFailed(true),
        }),
      )
    }

    function selectTurnCount(snapshot) {
      try {
        return snapshot && snapshot.navigation && typeof snapshot.navigation.items === 'function'
          ? snapshot.navigation.items().length
          : 0
      } catch { return 0 }
    }

    function useLocaleTick(locale) {
      const [, setTick] = useState(0)
      useEffect(() => {
        if (!locale || typeof locale.subscribe !== 'function') return undefined
        const off = locale.subscribe(() => setTick(value => value + 1))
        return typeof off === 'function' ? off : undefined
      }, [locale])
    }

    function FileHistorySection({ sessionId, useChat, t, locale, sidebarRight, sessions }) {
      useLocaleTick(locale)
      const turnCount = typeof useChat === 'function' ? useChat(selectTurnCount) : 0
      const [state, setState] = useState({ status: 'loading', files: [], error: null })
      const [reload, setReload] = useState(0)
      const [preview, setPreview] = useState(null)
      const aliveRef = useRef(true)

      useEffect(() => {
        let alive = true
        aliveRef.current = true
        setState(prev => ({
          status: prev.files.length > 0 ? 'ready' : 'loading',
          files: prev.files,
          error: null,
        }))
        fetch(listUrl(sessionId), { credentials: 'same-origin', cache: 'no-store' })
          .then(async (response) => {
            if (!response.ok) throw new Error('HTTP ' + response.status)
            const payload = await response.json()
            const files = payload && Array.isArray(payload.files) ? payload.files : []
            return files.filter(item => item && (
              ((item.kind === 'image' || item.kind === 'file') && typeof item.attachmentId === 'string')
              || (item.kind === 'reference' && typeof item.path === 'string' && item.path !== '')
            ))
          })
          .then((files) => {
            if (!alive) return
            setState({ status: 'ready', files, error: null })
          })
          .catch((error) => {
            if (!alive) return
            const message = error && error.message ? error.message : String(error)
            setState(prev => ({
              status: prev.files.length > 0 ? 'ready' : 'error',
              files: prev.files,
              error: message,
            }))
          })
        return () => { alive = false }
      }, [sessionId, turnCount, reload])

      useEffect(() => {
        if (!preview) return undefined
        const onKey = (event) => { if (event.key === 'Escape') setPreview(null) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
      }, [preview])

      if (state.files.length === 0) {
        if (state.status === 'error') {
          return h(React.Fragment, null,
            h('style', null, CSS),
            h('div', { className: 'fh-error' },
              h('span', null, t('loadFailed')),
              h('button', { type: 'button', className: 'fh-retry', onClick: () => setReload(value => value + 1) }, t('retry')),
            ),
          )
        }
        return null
      }

      const lightbox = preview && ReactDOM && typeof ReactDOM.createPortal === 'function'
        ? ReactDOM.createPortal(
            h('div', {
              className: 'fh-lightbox', role: 'dialog', 'aria-modal': 'true',
              'aria-label': preview.name || t('imageAlt'), title: t('closePreview'),
              onClick: () => setPreview(null),
            },
              h('img', {
                src: imageUrl(sessionId, preview.attachmentId),
                alt: preview.name || t('imageAlt'),
                onClick: event => event.stopPropagation(),
              }),
            ),
            document.body,
          )
        : null

      const openReference = (item) => {
        try {
          const cwd = sessionDirectory(sessions, sessionId)
          const path = resolveWorkspacePath(cwd, item.path)
          sidebarRight.openResource(sessionFileAddress(sessionId, path))
        } catch (error) {
          console.warn('[file-history] failed to open referenced file:', error)
        }
      }

      return h(React.Fragment, null,
        h('style', null, CSS),
        h('div', { className: 'fh-root' },
          h('div', { className: 'fh-list' },
            state.files.map((item) => {
              const name = item.name || (item.kind === 'image' ? t('imageAlt') : t('unknownFile'))
              const ext = item.kind === 'image' ? String(item.mediaType || 'IMAGE').split('/').pop().toUpperCase() : fileExt(name)
              const sub = [ext, formatBytes(item.bytes), formatTime(item.time)].filter(Boolean).join(' · ')
              const thumb = item.kind === 'image'
                ? h(ImageThumb, { sessionId, item, t })
                : h('span', { className: 'fh-thumb', 'aria-hidden': 'true' }, h(FileIcon))
              const inner = [
                h('span', { key: 'thumb', className: 'fh-thumb-wrap' }, thumb),
                h('span', { key: 'meta', className: 'fh-meta' },
                  h('span', { className: 'fh-name' }, name),
                  sub ? h('span', { className: 'fh-sub' }, sub) : null,
                ),
              ]
              if (item.kind === 'image') {
                return h('button', {
                  key: 'image:' + item.attachmentId, type: 'button', className: 'fh-item',
                  title: t('previewTitle', { name }),
                  onClick: () => setPreview(item),
                }, ...inner)
              }
              if (item.kind === 'reference') {
                return h('button', {
                  key: 'reference:' + item.path, type: 'button', className: 'fh-item',
                  title: item.path, 'aria-label': t('openFileTitle', { name }),
                  onClick: () => openReference(item),
                }, ...inner)
              }
              return h('a', {
                key: 'file:' + item.attachmentId, className: 'fh-item',
                href: fileUrl(sessionId, item.attachmentId), download: name,
                title: t('downloadTitle', { name }),
              }, ...inner)
            }),
          ),
        ),
        lightbox,
      )
    }

    return {
      inject: ['slots', 'locale', 'sidebarRight', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => {
          const offs = [
            ctx.locale.register(NS, 'zh', DICT.zh),
            ctx.locale.register(NS, 'en', DICT.en),
          ]
          return () => { for (const off of offs) { try { if (typeof off === 'function') off() } catch { /* ignore */ } } }
        }, 'file-history: locale dictionaries')

        const Section = (props) => h(FileHistorySection, {
          ...props, t, locale: ctx.locale, sidebarRight: ctx.sidebarRight, sessions: ctx.sessions,
        })
        ctx.slots.inject('conversation.session.panel.section', () => ctx.slots.register({
          name: 'conversation.session.panel.section', id: 'file-history', order: 10, label: () => t('sectionTitle'),
        }, Section))
      },
    }
  },
})
