import { mkdir, rm } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { apply } from '../index.js'

const ROOT = path.join(os.tmpdir(), 'sd-retire-' + process.pid)
process.env.DSH_HOME = path.join(ROOT, 'home')

let loaded = null
const results = []
function check(name, ok, detail) {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''))
}

const effectSymbol = Symbol.for('cordis.effect')
const SID = 'session-retire-1'
let live = true
let retired = false

/** Build one fiber whose disposables carry a labelled effect. */
function makeFiber(labels) {
  const disposables = labels.map((label) => {
    const wrapper = async () => {
      if (label === 'agentLoop.lifecycle(' + SID + ')') { retired = true; live = false }
    }
    wrapper[effectSymbol] = { label, children: [] }
    return wrapper
  })
  return { _disposables: disposables }
}

// The lifecycle effect lives on an unrelated entry's fiber, not on the agents service.
const unrelatedFiber = makeFiber(['some.other.effect', 'agentLoop.lifecycle(' + SID + ')'])
const agentsFiber = makeFiber(['agents.initiatorLifecycle()'])

const ctx = {
  logger: { warn() {}, info() {}, error() {} },
  get(name) {
    if (name === 'sessions') return { get: (id) => (id === SID && live ? { id } : undefined) }
    if (name === 'agents') return { ctx: { fiber: agentsFiber }, get: () => undefined }
    if (name === 'configEditor') return { entries: () => [{ fiber: { ctx: { fiber: unrelatedFiber } } }] }
    if (name === 'sessionPersistence') return { stat: async () => undefined }
    if (name === 'workspaceRegistry') return { archivedSessionIds: [], pinnedSessionIds: [], list: () => [] }
    return undefined
  },
  async waterfall(_n, _p, fallback) { return fallback() },
  async parallel() {},
  effect(fn) { return fn() },
  inject(names, cb) { cb({ effect(fn) { return fn() }, webServer: { register(route) { loaded = route; return () => {} } } }) },
}

apply(ctx)
check('route registered', loaded !== null)

function fakeRes() {
  const out = { status: 0, body: '' }
  return { out, writeHead(c) { out.status = c }, end(t) { out.body = t || '' } }
}
async function call(payload) {
  const text = JSON.stringify(payload)
  const req = { method: 'POST', url: '/_dsh/session-dispose', destroy() {}, on(e, cb) { if (e === 'data') cb(Buffer.from(text)); if (e === 'end') cb(); return this } }
  const res = fakeRes()
  await loaded.handler(req, res)
  return { status: res.out.status, json: JSON.parse(res.out.body) }
}

const reply = await call({ sessionId: SID })
check('retirement ran the lifecycle effect', retired === true)
check('session is no longer live', live === false)
check('delete proceeded to storage', reply.json.results[0].files.reason === 'not stored', JSON.stringify(reply.json.results[0].files))

// A session stuck live (no matching effect) must be refused, not half-deleted.
live = true
retired = false
const emptyFiber = makeFiber(['only.other'])
agentsFiber._disposables = emptyFiber._disposables
unrelatedFiber._disposables = makeFiber(['nothing.here'])._disposables
const refused = await call({ sessionId: SID })
check('stuck live session refused', refused.json.results[0].code === 'in-use', JSON.stringify(refused.json.results[0]))
check('nothing was retired', retired === false)

await rm(ROOT, { recursive: true, force: true })
const failed = results.filter((ok) => !ok).length
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed')
process.exit(failed === 0 ? 0 : 1)
