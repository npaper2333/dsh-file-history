export const name = 'file-history'
export const inject = ['webServer', 'sessionPersistence', 'attachments']

const CACHE_TTL_MS = 1500
const CACHE_MAX = 100
const cache = new Map()

function json(res, status, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
    ...extraHeaders,
  })
  res.end(body)
}

function isNotFound(error) {
  return Boolean(error && (error.name === 'SessionPersistenceNotFoundError' || error.code === 'SESSION_NOT_FOUND'))
}

function isReadableMethod(method) {
  return method === 'GET' || method === 'HEAD'
}

const FILE_REFERENCE_RE = /(?:^|\s)@(?:"([^"\r\n]+)"|([^\s]+))/gu

function referenceKey(path) {
  const normalized = path.replace(/\\/g, '/')
  return /^[A-Za-z]:\//.test(normalized) || normalized.startsWith('//')
    ? normalized.toLowerCase()
    : normalized
}

function collectEntries(events) {
  const seen = new Set()
  const entries = []
  for (let index = events.length - 1; index >= 0; index -= 1) {
    const event = events[index]
    if (!event || event.type !== 'user/message') continue
    const data = event.data || {}
    const source = data.source
    if (source && source.kind && source.kind !== 'user') continue
    const content = Array.isArray(data.content) ? data.content : []
    for (let partIndex = content.length - 1; partIndex >= 0; partIndex -= 1) {
      const part = content[partIndex]
      if (!part) continue
      if (part.type === 'text' && typeof part.text === 'string') {
        const matches = Array.from(part.text.matchAll(FILE_REFERENCE_RE))
        for (let matchIndex = matches.length - 1; matchIndex >= 0; matchIndex -= 1) {
          const raw = String(matches[matchIndex][1] || matches[matchIndex][2] || '').trim()
          if (!raw) continue
          const key = 'reference:' + referenceKey(raw)
          if (seen.has(key)) continue
          seen.add(key)
          const segments = raw.split(/[\\/]/)
          entries.push({
            kind: 'reference',
            path: raw,
            name: segments[segments.length - 1] || raw,
            bytes: 0,
            seq: typeof event.seq === 'number' ? event.seq : 0,
            time: typeof event.time === 'number' ? event.time : 0,
          })
        }
        continue
      }
      if (!part.attachment || typeof part.attachment.attachmentId !== 'string') continue
      if (part.type !== 'image' && part.type !== 'file') continue
      const ref = part.attachment
      const key = part.type + ':' + ref.attachmentId
      if (seen.has(key)) continue
      seen.add(key)
      const kind = part.type
      const entry = {
        kind,
        attachmentId: ref.attachmentId,
        name: typeof ref.name === 'string' && ref.name ? ref.name : (kind === 'image' ? 'image' : 'file'),
        bytes: Number.isFinite(Number(ref.bytes)) ? Number(ref.bytes) : 0,
        seq: typeof event.seq === 'number' ? event.seq : 0,
        time: typeof event.time === 'number' ? event.time : 0,
        ref,
      }
      if (kind === 'image') {
        if (typeof ref.mediaType === 'string') entry.mediaType = ref.mediaType
        if (Number.isFinite(Number(ref.width))) entry.width = Number(ref.width)
        if (Number.isFinite(Number(ref.height))) entry.height = Number(ref.height)
      }
      entries.push(entry)
    }
  }
  return entries
}

async function readEvents(ctx, sessionId) {
  const sessions = ctx.get('sessions')
  const live = sessions && typeof sessions.get === 'function' ? sessions.get(sessionId) : undefined
  if (live && typeof sessions.flush === 'function') {
    try { await sessions.flush(live) } catch { /* fall back to persisted prefix */ }
  }
  try {
    const handle = await ctx.sessionPersistence.open(sessionId, 'read')
    try {
      const result = await handle.read(0, undefined)
      return result && Array.isArray(result.events) ? result.events : []
    } finally {
      try { await handle.close() } catch { /* ignore */ }
    }
  } catch (error) {
    if (isNotFound(error) && live && typeof live.snapshotEvents === 'function') {
      try { return Array.from(live.snapshotEvents()) } catch { /* rethrow original */ }
    }
    if (isNotFound(error) && live) return []
    throw error
  }
}

async function entriesFor(ctx, sessionId, force) {
  const now = Date.now()
  const cached = cache.get(sessionId)
  if (!force && cached && now - cached.at < CACHE_TTL_MS) return cached.entries
  const entries = collectEntries(await readEvents(ctx, sessionId))
  cache.set(sessionId, { at: now, entries })
  if (cache.size > CACHE_MAX) {
    const oldest = [...cache.entries()].sort((a, b) => a[1].at - b[1].at)
    for (const [id] of oldest.slice(0, cache.size - CACHE_MAX)) cache.delete(id)
  }
  return entries
}

function publicEntry(entry) {
  if (entry.kind === 'reference') {
    return {
      kind: 'reference',
      path: entry.path,
      name: entry.name,
      seq: entry.seq,
      time: entry.time,
    }
  }
  const result = {
    kind: entry.kind,
    attachmentId: entry.attachmentId,
    name: entry.name,
    bytes: entry.bytes,
    seq: entry.seq,
    time: entry.time,
  }
  if (entry.kind === 'image') {
    if (entry.mediaType) result.mediaType = entry.mediaType
    if (entry.width !== undefined) result.width = entry.width
    if (entry.height !== undefined) result.height = entry.height
  }
  return result
}

function sessionIdFrom(url) {
  const value = url.searchParams.get('sessionId')
  if (!value || value.length > 200) return null
  return value
}

function attachmentIdFrom(url) {
  const value = url.searchParams.get('attachmentId')
  if (!value || value.length > 256) return null
  return value
}

async function readAttachmentMeta(ctx, sessionId, attachmentId, kind) {
  const entries = await entriesFor(ctx, sessionId, false)
  return entries.find(entry => entry.kind === kind && entry.attachmentId === attachmentId) || null
}

function waitDrain(res) {
  return new Promise(resolve => {
    const done = () => {
      res.removeListener('drain', done)
      res.removeListener('close', done)
      resolve()
    }
    res.once('drain', done)
    res.once('close', done)
  })
}

export function apply(ctx) {
  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/session-file-history/list',
    auth: 'required',
    async handler(req, res) {
      if (!isReadableMethod(req.method)) {
        json(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD' })
        return
      }
      const url = new URL(req.url, 'http://localhost')
      const sessionId = sessionIdFrom(url)
      if (!sessionId) {
        json(res, 400, { error: 'sessionId is required' })
        return
      }
      try {
        const entries = await entriesFor(ctx, sessionId, url.searchParams.has('fresh'))
        const payload = { files: entries.map(publicEntry) }
        if (req.method === 'HEAD') {
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
          res.end()
          return
        }
        json(res, 200, payload)
      } catch (error) {
        if (isNotFound(error)) {
          json(res, 404, { error: 'session not found' })
          return
        }
        console.error('[file-history] failed to list session files:', error)
        json(res, 500, { error: 'failed to read session file history' })
      }
    },
  }), 'file-history: list route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/session-file-history/image',
    auth: 'required',
    async handler(req, res) {
      if (!isReadableMethod(req.method)) {
        json(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD' })
        return
      }
      const url = new URL(req.url, 'http://localhost')
      const sessionId = sessionIdFrom(url)
      const attachmentId = attachmentIdFrom(url)
      if (!sessionId || !attachmentId) {
        json(res, 400, { error: 'sessionId and attachmentId are required' })
        return
      }
      let entry
      try {
        entry = await readAttachmentMeta(ctx, sessionId, attachmentId, 'image')
      } catch (error) {
        if (isNotFound(error)) {
          json(res, 404, { error: 'session not found' })
          return
        }
        console.error('[file-history] failed to resolve image:', error)
        json(res, 500, { error: 'failed to read session image' })
        return
      }
      if (!entry) {
        json(res, 404, { error: 'image not found in session' })
        return
      }
      try {
        const stored = await ctx.attachments.readImage(entry.ref)
        const data = stored && stored.data ? Buffer.from(stored.data) : null
        if (!data) throw new Error('image bytes unavailable')
        const mediaType = (stored.ref && stored.ref.mediaType) || entry.mediaType || 'application/octet-stream'
        res.writeHead(200, {
          'Content-Type': mediaType,
          'Content-Length': data.length,
          'Cache-Control': 'private, max-age=3600',
          'X-Content-Type-Options': 'nosniff',
        })
        if (req.method === 'HEAD') res.end()
        else res.end(data)
      } catch (error) {
        console.error('[file-history] failed to read image:', error)
        if (!res.headersSent) json(res, 500, { error: 'failed to read session image' })
        else res.destroy(error)
      }
    },
  }), 'file-history: image route')

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: '/session-file-history/file',
    auth: 'required',
    async handler(req, res) {
      if (!isReadableMethod(req.method)) {
        json(res, 405, { error: 'method not allowed' }, { Allow: 'GET, HEAD' })
        return
      }
      const url = new URL(req.url, 'http://localhost')
      const sessionId = sessionIdFrom(url)
      const attachmentId = attachmentIdFrom(url)
      if (!sessionId || !attachmentId) {
        json(res, 400, { error: 'sessionId and attachmentId are required' })
        return
      }
      let entry
      try {
        entry = await readAttachmentMeta(ctx, sessionId, attachmentId, 'file')
      } catch (error) {
        if (isNotFound(error)) {
          json(res, 404, { error: 'session not found' })
          return
        }
        console.error('[file-history] failed to resolve file:', error)
        json(res, 500, { error: 'failed to read session file' })
        return
      }
      if (!entry) {
        json(res, 404, { error: 'file not found in session' })
        return
      }
      try {
        const safeName = String(entry.name || 'file').replace(/[\r\n]/g, '')
        const headers = {
          'Content-Type': 'application/octet-stream',
          'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(safeName),
          'Cache-Control': 'private, max-age=300',
          'X-Content-Type-Options': 'nosniff',
        }
        if (Number.isFinite(Number(entry.ref.bytes))) headers['Content-Length'] = Number(entry.ref.bytes)
        res.writeHead(200, headers)
        if (req.method === 'HEAD') {
          res.end()
          return
        }
        for await (const chunk of ctx.attachments.readFileStream(entry.ref)) {
          if (res.destroyed) return
          if (!res.write(Buffer.from(chunk))) await waitDrain(res)
        }
        res.end()
      } catch (error) {
        console.error('[file-history] failed to stream file:', error)
        if (!res.headersSent) json(res, 500, { error: 'failed to read session file' })
        else res.destroy(error)
      }
    },
  }), 'file-history: file route')
}
