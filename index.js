/**
 * session-dispose — Host half.
 *
 * Deletes one Session for real (and, through the API, every Session a
 * Workspace accounts):
 *   1. refuse while the Session still runs any work (turn / subagent / job /
 *      schedule) unless the caller asked to stop it;
 *   2. retire a live Agent through its own lifecycle effect so the Session
 *      leaves the live registries instead of being resurrected on next append;
 *   3. drop Workspace accounting, archive and pin membership;
 *   4. delete the stored JSONL log directory and this Session's projection
 *      checkpoint.
 *
 * The work runs behind one same-origin route so the browser half can drive it.
 * No harness package is imported: the plugin uses services already present on
 * the host context plus node builtins, so a linked local directory loads
 * without installing dependencies.
 */
import { readdir, rm, unlink } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'

/** Cordis plugin name; also the row id in the bundle patch. */
export const name = 'session-dispose'

/** Everything this plugin needs is reached optionally at call time. */
export const inject = []

/** Same-origin endpoint the browser half calls. */
const ROUTE = '/_dsh/session-dispose'

/** Reject oversized request bodies instead of buffering them. */
const MAX_BODY_BYTES = 256 * 1024

/** Resolve the Harness home exactly as the shared helper does. */
function dshHome() {
  const configured = process.env.DSH_HOME
  if (typeof configured === 'string' && configured.trim() !== '') return configured
  return path.join(os.homedir(), '.dsh')
}

/**
 * Encode a Session id as the single safe path segment the JSONL backend uses.
 * Copied from the shipped backend so the plugin can verify it is about to
 * delete the directory that belongs to this Session and not a neighbour.
 * @param raw - session id.
 * @returns the escaped segment.
 */
function encodeSegment(raw) {
  if (raw.length === 0) throw new Error('cannot encode an empty path segment')
  if (raw === '.') return '~002E'
  if (raw === '..') return '~002E~002E'
  let out = ''
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    const ch = String.fromCharCode(code)
    if (ch !== '~' && /^[A-Za-z0-9._-]$/.test(ch)) out += ch
    else out += '~' + code.toString(16).toUpperCase().padStart(4, '0')
  }
  return out
}

/** Read a JSON request body with a hard size cap. */
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > MAX_BODY_BYTES) {
        reject(new Error('request body too large'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')))
    req.on('error', reject)
  })
}

/** Write one JSON response. */
function sendJson(res, code, value) {
  const body = JSON.stringify(value)
  res.writeHead(code, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  })
  res.end(body)
}

/**
 * Resolve a Host service without declaring an inject dependency.
 *
 * `ctx.get(name)` reads the service store directly and never enforces inject.
 * `ctx[name]` is the traced accessor: on a real Cordis plugin context it
 * THROWS `cannot get property "..." without inject`. Reading the property
 * first and catching around both calls therefore swallowed the exception and
 * skipped `ctx.get()` entirely, which made every optional service look absent
 * (most importantly `sessions`, so live Agents were never retired and the
 * deleted Session kept being listed until a restart). Read `ctx.get()` first
 * and fall back to the property only when that accessor is unavailable.
 */
function serviceOf(ctx, name) {
  let direct
  try {
    direct = ctx.get?.(name)
  } catch {
    direct = undefined
  }
  if (direct !== undefined) return direct
  try {
    return ctx[name]
  } catch {
    return undefined
  }
}

/** Whether a Session is attached to a live Session store. */
function isLive(ctx, sessionId) {
  return serviceOf(ctx, 'sessions')?.get?.(sessionId) !== undefined
}

/** The cordis service instance behind a traced proxy. */
function originalOf(service) {
  if (service === null || typeof service !== 'object') return service
  try {
    return service[Symbol.for('cordis.original')] ?? service
  } catch {
    return service
  }
}

/**
 * What still runs for this Session, in provider order.
 * @param ctx - host context.
 * @param sessionId - Session to inspect.
 * @returns reported activity families; empty when nothing runs.
 */
async function activityOf(ctx, sessionId) {
  try {
    return await ctx.waterfall('workspace/session-activity', { sessionId }, () => Promise.resolve([]))
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: activity probe failed: %s', error)
    return []
  }
}

/** One human line per activity family, for the refusal message. */
function describeActivity(activity) {
  return activity.map((entry) => {
    const items = entry.items ?? []
    const names = items.map((item) => item.label ?? item.id).join(', ')
    return names === '' ? entry.kind : entry.kind + ' (' + names + ')'
  }).join('; ')
}

/**
 * Retire one live Agent by running its own lifecycle effect.
 *
 * The Agent registry hands the disposal capability only to the factory that
 * created the Agent, so a Host plugin cannot reach a handle. The factory
 * registers that effect on the Agent service's own fiber under the label
 * agentLoop.lifecycle(<id>); invoking it performs exactly the teardown a
 * profile unload does (cancel, drain, unwind scope, close the write handle,
 * leave the Session store), which is what makes deleting the log safe.
 *
 * @param ctx - host context.
 * @param sessionId - Session whose live Agent should go away.
 * @returns whether the Session is no longer live afterwards.
 */
async function retireLiveAgent(ctx, sessionId) {
  if (!isLive(ctx, sessionId)) return true
  const effectSymbol = Symbol.for('cordis.effect')
  const label = 'agentLoop.lifecycle(' + sessionId + ')'
  // The lifecycle effect is owned by whichever fiber created the Agent — the
  // Session controller for a Web Session — so every addressable profile entry
  // is searched instead of assuming one owner.
  const fibers = []
  try {
    const editor = originalOf(serviceOf(ctx, 'configEditor'))
    for (const entry of editor?.entries?.() ?? []) {
      const fiber = entry?.fiber?.ctx?.fiber
      if (fiber !== undefined && !fibers.includes(fiber)) fibers.push(fiber)
    }
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: enumerating profile fibers failed: %s', error)
  }
  // The agents service fiber is checked even when no editor is composed.
  const agentsFiber = originalOf(serviceOf(ctx, 'agents'))?.ctx?.fiber
  if (agentsFiber !== undefined && !fibers.includes(agentsFiber)) fibers.push(agentsFiber)

  let matched = 0
  for (const fiber of fibers) {
    const disposables = fiber?._disposables
    if (disposables === undefined) continue
    const target = [...disposables].find(
      (wrapper) => wrapper?.[effectSymbol]?.label === label,
    )
    if (target === undefined) continue
    matched += 1
    try {
      await target()
    } catch (error) {
      ctx.logger?.warn?.('session-dispose: retiring %s failed: %s', sessionId, error)
    }
  }
  if (matched === 0) {
    ctx.logger?.warn?.(
      'session-dispose: no agentLoop.lifecycle(%s) effect found across %s fiber(s)',
      sessionId, String(fibers.length),
    )
  }
  return !isLive(ctx, sessionId)
}

/**
 * Delete the stored log directory of one Session.
 * The directory is validated against the encoded id, so a malformed location
 * can never remove a sibling Session.
 * @param ctx - host context.
 * @param sessionId - Session to erase from storage.
 * @returns a result describing what happened.
 */
async function removeSessionFiles(ctx, sessionId) {
  const persistence = ctx.get?.('sessionPersistence')
  if (persistence === undefined) return { removed: false, reason: 'no persistence backend' }
  let location
  try {
    location = (await persistence.stat(sessionId))?.location
  } catch (error) {
    return { removed: false, reason: 'stat failed: ' + String(error) }
  }
  if (location === undefined) return { removed: false, reason: 'not stored' }
  if (location.kind !== 'jsonl' || typeof location.path !== 'string') {
    return { removed: false, reason: 'unsupported backend location' }
  }
  const dir = path.dirname(location.path)
  if (path.basename(dir) !== encodeSegment(String(sessionId))) {
    return { removed: false, reason: 'location does not belong to this session' }
  }
  try {
    await rm(dir, { recursive: true, force: true })
    return { removed: true, dir }
  } catch (error) {
    return { removed: false, reason: 'delete failed: ' + String(error) }
  }
}

/**
 * Sweep the projection checkpoint once more after a live Session's disposal
 * flush has had time to land. The cache plugin writes on `session/disposed`,
 * which fires during retirement; without this, its checkpoint can be written
 * after the immediate removal and survive the delete.
 *
 * @param ctx - host context.
 * @param sessionId - Session whose checkpoint should be gone.
 */
function scheduleProjectionCleanup(ctx, sessionId) {
  const timer = setTimeout(() => {
    removeProjectionRows(ctx, sessionId).catch((error) => {
      ctx.logger?.warn?.('session-dispose: deferred projection cleanup for %s failed: %s', sessionId, error)
    })
  }, 1500)
  timer.unref?.()
}

/** Delete this Session's projection-checkpoint rows (best effort). */
async function removeProjectionRows(ctx, sessionId) {
  const dir = path.join(dshHome(), 'storages', 'session_projcache', 'sessions')
  let entries
  try {
    entries = await readdir(dir)
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: projection cache unreadable at %s: %s', dir, error)
    return { dir, removed: [], failed: ['<unreadable>'] }
  }
  const prefix = String(sessionId) + '.json'
  const targets = entries.filter((entry) => entry === prefix || entry.startsWith(prefix + '.bak'))
  const removed = []
  const failed = []
  await Promise.all(targets.map(async (entry) => {
    try {
      await unlink(path.join(dir, entry))
      removed.push(entry)
    } catch (error) {
      failed.push(entry + ': ' + String(error))
    }
  }))
  ctx.logger?.info?.(
    'session-dispose: projection cache dir=%s matched=%s removed=%s failed=%s',
    dir, String(targets.length), removed.length, failed.join('|') || 'none',
  )
  return { dir, removed, failed }
}

/**
 * Drop every trace of the Session from Workspace bookkeeping.
 * @param ctx - host context.
 * @param sessionId - Session to release.
 * @returns ids of Workspaces that accounted for it.
 */
async function releaseWorkspaceAccount(ctx, sessionId) {
  const registry = ctx.get?.('workspaceRegistry')
  if (registry === undefined) return []
  const detached = []
  for (const workspace of registry.list()) {
    if (!workspace.sessionIds.includes(sessionId)) continue
    try {
      await workspace.detachSession(sessionId)
      detached.push(String(workspace.id))
    } catch (error) {
      ctx.logger?.warn?.('session-dispose: detaching %s from %s failed: %s', sessionId, workspace.id, error)
    }
  }
  try {
    if (registry.archivedSessionIds.includes(sessionId)) await registry.unarchiveSession(sessionId)
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: unarchive %s failed: %s', sessionId, error)
  }
  try {
    if (registry.pinnedSessionIds.includes(sessionId)) await registry.unpinSession(sessionId)
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: unpin %s failed: %s', sessionId, error)
  }
  return detached
}

/**
 * Tell every list surface that this Session is gone.
 *
 * The client removes a row in response to `api-session/removed`, which the
 * Session controller emits from its own `session/disposed` listener. A cold
 * Session was never loaded in this process, so nothing emits either event and
 * the row would stay on screen; retiring a live Agent through its lifecycle
 * effect likewise bypasses the store's disposal notification. Emitting the
 * wire event ourselves is what actually clears the row.
 *
 * @param ctx - host context.
 * @param sessionId - Session that no longer exists.
 */
function announceRemoval(ctx, sessionId) {
  try {
    const listeners = ctx.events?._hooks?.['api-session/removed']?.length
    ctx.emit('api-session/removed', sessionId)
    ctx.logger?.info?.(
      'session-dispose: announced removal of %s (raw listeners=%s, forwarded=%s)',
      sessionId, String(listeners), String(hasForwardedRemoval(ctx)),
    )
  } catch (error) {
    ctx.logger?.warn?.('session-dispose: announcing %s failed: %s', sessionId, error)
  }
}

/** Whether the app forwards api-session/removed to the browser. */
function hasForwardedRemoval(ctx) {
  try {
    const entries = ctx.get?.('apiRemotes')?.forwardedEvents
    if (Array.isArray(entries)) return entries.some(e => (e && e.event) === 'api-session/removed')
    return 'unknown'
  } catch {
    return 'unknown'
  }
}

/**
 * Delete one Session end to end.
 * @param ctx - host context.
 * @param sessionId - Session to delete.
 * @param options - whether running work is stopped instead of refusing.
 * @returns a result row the browser half shows.
 */
async function deleteOne(ctx, sessionId, options) {
  if (typeof sessionId !== 'string' || sessionId.trim() === '') {
    return { sessionId: String(sessionId), ok: false, reason: 'invalid session id' }
  }
  const activity = await activityOf(ctx, sessionId)
  if (activity.length > 0 && options.stopActivity !== true) {
    return {
      sessionId,
      ok: false,
      code: 'active',
      reason: 'running work: ' + describeActivity(activity),
      activity,
    }
  }
  if (activity.length > 0) {
    try {
      await ctx.parallel('workspace/session-stop', { sessionId })
    } catch (error) {
      ctx.logger?.warn?.('session-dispose: stop %s failed: %s', sessionId, error)
    }
    try {
      await ctx.get?.('agents')?.get?.(sessionId)?.whenIdle?.()
    } catch {
      // A failing drain still proceeds to retirement below.
    }
  }
  // Remember whether this process had the Session attached. A live Session's
  // own lifecycle teardown emits `session/disposed`, which the Session
  // controller turns into the wire `api-session/removed`; a cold Session has
  // no such path, so only the cold case needs the plugin to announce it.
  const wasLive = isLive(ctx, sessionId)
  const retired = await retireLiveAgent(ctx, sessionId)
  if (!retired) {
    return {
      sessionId,
      ok: false,
      code: 'in-use',
      reason: 'the session is still attached to a live agent in this process; restart DeepSeek Harness and delete it again',
    }
  }
  const files = await removeSessionFiles(ctx, sessionId)
  const cache = await removeProjectionRows(ctx, sessionId)
  // A Session that has no stored artifact is already gone: bookkeeping is
  // still cleaned up, so the caller's intent is satisfied.
  const gone = files.removed || files.reason === 'not stored'
  ctx.logger?.info?.(
    'session-dispose: %s wasLive=%s retired=%s files=%s/%s gone=%s',
    sessionId, wasLive, retired, files.removed, files.reason ?? 'ok', gone,
  )
  // Order matters. The row is cleared first: detaching Workspace accounting
  // before the list drops the row would briefly repaint it under "Ungrouped",
  // which is the flash users see. The artifacts are already gone by this
  // point, so a refresh cannot read the log back in.
  //
  // A Session that was live already emitted its own `session/disposed` during
  // retirement, and the Session controller turned that into the wire event.
  // Re-emitting here would deliver a second `api-session/removed` for the same
  // id; only the cold path, which has no store entry to dispose, needs the
  // plugin to announce the removal itself.
  if (gone && !wasLive) announceRemoval(ctx, sessionId)
  // A live Session's own `session/disposed` listeners write their final
  // projection checkpoint asynchronously (session-projection-cache flushes on
  // dispose). That write can land after the removal above, resurrecting
  // `storages/session_projcache/sessions/<id>.json`. Sweep once more a moment
  // later so the checkpoint does not outlive the Session.
  if (gone && wasLive) scheduleProjectionCleanup(ctx, sessionId)
  const workspaces = await releaseWorkspaceAccount(ctx, sessionId)
  return {
    sessionId,
    ok: gone,
    workspaces,
    files,
    cache,
    ...(gone ? {} : { code: 'files', reason: files.reason }),
  }
}

/** Expand a request into the Session ids it addresses. */
function requestedSessions(ctx, request) {
  if (Array.isArray(request.sessionIds)) {
    return [...new Set(request.sessionIds.filter((id) => typeof id === 'string' && id !== ''))]
  }
  if (typeof request.sessionId === 'string' && request.sessionId !== '') return [request.sessionId]
  if (typeof request.workspaceId === 'string' && request.workspaceId !== '') {
    const registry = ctx.get?.('workspaceRegistry')
    const workspace = registry?.list?.().find((candidate) => String(candidate.id) === request.workspaceId)
    return workspace === undefined ? [] : [...workspace.sessionIds].map(String)
  }
  return []
}

/** Register the same-origin route and drop it with the plugin. */
function registerRoute(ctx) {
  ctx.inject(['webServer'], (webCtx) => {
    webCtx.effect(() => webCtx.webServer.register({
      kind: 'exact',
      path: ROUTE,
      handler: async (req, res) => {
        try {
          if (req.method === 'GET') {
            sendJson(res, 200, {
              ok: true,
              route: ROUTE,
              home: dshHome(),
              workspaces: (ctx.get('workspaceRegistry')?.list?.() ?? []).length,
            })
            return
          }
          if (req.method !== 'POST') {
            sendJson(res, 405, { ok: false, error: 'method not allowed: ' + String(req.method) })
            return
          }
          const text = await readBody(req)
          let request = {}
          if (text.trim() !== '') {
            try {
              request = JSON.parse(text)
            } catch (error) {
              sendJson(res, 400, { ok: false, error: 'body must be JSON: ' + String((error && error.message) || error) })
              return
            }
          }
          const ids = requestedSessions(ctx, request)
          if (ids.length === 0) {
            sendJson(res, 400, { ok: false, error: 'nothing to delete: pass sessionId, sessionIds or workspaceId' })
            return
          }
          const results = []
          for (const id of ids) {
            results.push(await deleteOne(ctx, id, { stopActivity: request.stopActivity === true }))
          }
          const deleted = results.filter((row) => row.ok).map((row) => row.sessionId)
          const failed = results.filter((row) => !row.ok)
          sendJson(res, 200, { ok: failed.length === 0, deleted, failed, results })
        } catch (error) {
          sendJson(res, 500, { ok: false, error: String((error && error.message) || error) })
        }
      },
    }), 'session-dispose: same-origin route')
  })
}

/**
 * Install the route.
 * @param ctx - host context.
 */
export function apply(ctx) {
  registerRoute(ctx)
}
