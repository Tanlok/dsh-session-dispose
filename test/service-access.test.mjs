import { mkdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { apply } from '../index.js'

/**
 * The bug this file guards against: in a real Cordis plugin context, reading an
 * undeclared service property (`ctx.sessions`) THROWS
 * `cannot get property "sessions" without inject`. The plugin's optional
 * service lookup used `ctx[name] ?? ctx.get(name)` inside one try/catch, so
 * the throw skipped `ctx.get()` too and every service looked absent. The
 * visible symptom: a deleted Session that was live stayed in the Host list
 * until a restart (the row fell into Ungrouped because Workspace accounting
 * was removed but the Session was never retired).
 *
 * This test builds a context whose service properties throw exactly like
 * Cordis, and drives the real delete route through it.
 */

const ROOT = path.join(os.tmpdir(), 'sd-access-' + process.pid)
const HOME = path.join(ROOT, 'home')
process.env.DSH_HOME = HOME

const SID = 'session-live-1'
const CWD = 'D:\\Demo\\proj'
const projectKey = '--D-Demo-proj--'
const sessionDir = path.join(HOME, 'sessions', projectKey, SID)
const projDir = path.join(HOME, 'storages', 'session_projcache', 'sessions')
await mkdir(sessionDir, { recursive: true })
await mkdir(projDir, { recursive: true })

let loaded = null
const results = []
function check(name, ok, detail) {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''))
}

const effectSymbol = Symbol.for('cordis.effect')
let live = true
let retired = false
const emitted = []

const lifecycle = async () => { retired = true; live = false }
lifecycle[effectSymbol] = { label: 'agentLoop.lifecycle(' + SID + ')', children: [] }
const unrelated = async () => {}
unrelated[effectSymbol] = { label: 'some.other.effect', children: [] }
const ownerFiber = { _disposables: [unrelated, lifecycle] }
const agentsFiber = { _disposables: [] }

const services = {
  sessions: { get: (id) => (id === SID && live ? { id } : undefined) },
  agents: { ctx: { fiber: agentsFiber }, get: () => undefined },
  configEditor: { entries: () => [{ fiber: { ctx: { fiber: ownerFiber } } }] },
  sessionPersistence: {
    async stat(id) {
      if (id !== SID) return undefined
      return { header: { id }, location: { kind: 'jsonl', path: path.join(sessionDir, 'session.v4.jsonl.zstd') } }
    },
  },
  workspaceRegistry: { archivedSessionIds: [], pinnedSessionIds: [], list: () => [] },
}

// Property reads of undeclared services throw, exactly like Cordis' traced context.
const ctx = new Proxy({
  logger: { warn() {}, info() {}, error() {} },
  get(name) { return services[name] },
  async waterfall(_name, _payload, fallback) { return fallback() },
  async parallel() {},
  emit(name, ...args) { if (name === 'api-session/removed') emitted.push(args[0]) },
  effect(fn) { return fn() },
  inject(names, cb) {
    cb({ effect(fn) { return fn() }, webServer: { register(route) { loaded = route; return () => {} } } })
  },
}, {
  get(target, prop) {
    if (prop in target) return target[prop]
    if (typeof prop === 'string' && prop in services) {
      throw new Error('cannot get property "' + prop + '" without inject')
    }
    return undefined
  },
})

apply(ctx)
check('route registered', loaded !== null)

function fakeRes() {
  const out = { status: 0, body: '' }
  return { out, writeHead(c) { out.status = c }, end(t) { out.body = t || '' } }
}
async function call(payload) {
  const text = JSON.stringify(payload)
  const req = {
    method: 'POST', url: '/_dsh/session-dispose', destroy() {},
    on(e, cb) { if (e === 'data') cb(Buffer.from(text)); if (e === 'end') cb(); return this },
  }
  const res = fakeRes()
  await loaded.handler(req, res)
  return { status: res.out.status, json: JSON.parse(res.out.body) }
}

const reply = await call({ sessionId: SID })
check('delete ok', reply.json.ok === true, JSON.stringify(reply.json))
check('live agent was retired (service lookup worked)', retired === true)
check('session no longer live', live === false)
check('log dir removed', await stat(sessionDir).then(() => false, () => true))
// A live Session's own lifecycle teardown emits session/disposed, which the
// Session controller forwards as api-session/removed. The plugin must not
// announce a second removal for the same id.
check('no duplicate removal announced for a live session', !emitted.includes(SID), JSON.stringify(emitted))

await rm(ROOT, { recursive: true, force: true })
const failed = results.filter((ok) => !ok).length
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed')
process.exit(failed === 0 ? 0 : 1)