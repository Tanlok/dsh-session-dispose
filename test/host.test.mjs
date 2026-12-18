import { mkdir, writeFile, readdir, rm, stat } from 'node:fs/promises'
import path from 'node:path'
import os from 'node:os'
import { apply } from '../index.js'

const ROOT = path.join(os.tmpdir(), 'sd-test-' + process.pid)
const HOME = path.join(ROOT, 'home')
process.env.DSH_HOME = HOME

const SID = 'session-aaaa-1111'
const CWD = 'D:\\Demo\\proj'
const projectKey = '--D-Demo-proj--'
const sessionDir = path.join(HOME, 'sessions', projectKey, SID)
const projDir = path.join(HOME, 'storages', 'session_projcache', 'sessions')

let loaded = null
let deletedActivity = 0

function makeCtx(state) {
  const ctx = {
    logger: { warn() {}, info() {}, error() {} },
    get(name) {
      if (name === 'sessionPersistence') return state.persistence
      if (name === 'workspaceRegistry') return state.registry
      if (name === 'agents') return state.agents
      if (name === 'sessions') return { get: () => undefined }
      return undefined
    },
    async waterfall(_name, _payload, fallback) {
      if (state.activity.length > 0) return state.activity
      return fallback()
    },
    emit(name, ...args) {
      if (name === 'api-session/removed') state.emitted.push(args[0])
    },
    async parallel(name) {
      if (name === 'workspace/session-stop') deletedActivity += 1
    },
    effect(fn, label) { return fn() },
    inject(names, cb) {
      cb({
        effect(fn) { return fn() },
        webServer: { register(route) { loaded = route; return () => {} } },
      })
    },
  }
  return ctx
}

function fakeRes() {
  const out = { status: 0, headers: {}, body: '' }
  return {
    out,
    writeHead(code, headers) { out.status = code; Object.assign(out.headers, headers || {}) },
    end(text) { out.body = text || '' },
  }
}

async function call(method, payload) {
  const text = payload === undefined ? '' : JSON.stringify(payload)
  const req = {
    method,
    url: '/_dsh/session-dispose',
    destroy() {},
    on(event, cb) {
      if (event === 'data' && text !== '') cb(Buffer.from(text))
      if (event === 'end') cb()
      return this
    },
  }
  const res = fakeRes()
  await loaded.handler(req, res)
  return { status: res.out.status, json: res.out.body === '' ? null : JSON.parse(res.out.body) }
}

const results = []
function check(name, ok, detail) {
  results.push({ name, ok, detail })
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''))
}

// ---- fixture
await mkdir(sessionDir, { recursive: true })
await writeFile(path.join(sessionDir, 'session.v4.jsonl.zstd'), 'x')
await mkdir(projDir, { recursive: true })
await writeFile(path.join(projDir, SID + '.json'), '{}')
await writeFile(path.join(projDir, 'other-session.json'), '{}')

const detached = []
const unpinned = []
const unarchived = []
const state = {
  activity: [],
  emitted: [],
  persistence: {
    async stat(id) {
      // Mirror the real backend: once the artifact is gone, stat reports absence.
      if (id !== SID) return undefined
      const there = await stat(path.join(sessionDir, 'session.v4.jsonl.zstd')).then(() => true, () => false)
      if (!there) return undefined
      return { header: { id }, location: { kind: 'jsonl', path: path.join(sessionDir, 'session.v4.jsonl.zstd') } }
    },
  },
  registry: {
    archivedSessionIds: [SID],
    pinnedSessionIds: [SID],
    list() {
      return [{
        id: 'ws-1',
        sessionIds: [SID],
        async detachSession(id) { detached.push(id) },
      }]
    },
    async unarchiveSession(id) { unarchived.push(id) },
    async unpinSession(id) { unpinned.push(id) },
  },
  agents: { get() { return undefined } },
}

apply(makeCtx(state))
check('route registered', loaded !== null)

// ---- 1. GET health
const health = await call('GET')
check('GET health', health.status === 200 && health.json.ok === true, 'status ' + health.status)

// ---- 2. empty request rejected
const empty = await call('POST', {})
check('empty request 400', empty.status === 400)

// ---- 3. active session refused without stopActivity
state.activity = [{ kind: 'turn' }, { kind: 'job', items: [{ id: 'j1', label: 'build' }] }]
const refused = await call('POST', { sessionId: SID })
const refusedRow = refused.json.results[0]
check('active refused', refused.json.ok === false && refusedRow.code === 'active', refusedRow.reason)
check('active left files intact', await stat(sessionDir).then(() => true, () => false))

// ---- 4. delete with stopActivity
const reply = await call('POST', { sessionId: SID, stopActivity: true })
check('delete ok', reply.json.ok === true, JSON.stringify(reply.json.deleted))
check('log dir removed', await stat(sessionDir).then(() => false, () => true))
check('projection row removed', await stat(path.join(projDir, SID + '.json')).then(() => false, () => true))
check('neighbour projection kept', await stat(path.join(projDir, 'other-session.json')).then(() => true, () => false))
check('workspace detached', detached.includes(SID))
check('unarchived', unarchived.includes(SID))
check('unpinned', unpinned.includes(SID))
check('work stopped', deletedActivity === 1)
// The row only leaves the client list on api-session/removed; a cold Session
// never emits session/disposed, so the plugin must announce it.
check('removal announced to the list', state.emitted.includes(SID), JSON.stringify(state.emitted))

// ---- 5. workspace-scope request expands members
state.activity = []
const wsReply = await call('POST', { workspaceId: 'ws-1' })
const wsRow = wsReply.json.results[0]
check('workspace scope resolves members', wsRow.sessionId === SID, JSON.stringify(wsRow.files))
// Idempotent: nothing left on disk already satisfies "delete this session".
check('already deleted counts as done', wsRow.ok === true && wsRow.files.reason === 'not stored', JSON.stringify(wsRow.files))

// ---- 6. path traversal guard: bogus location is refused
const evilDir = path.join(HOME, 'sessions', projectKey, 'session-other')
await mkdir(evilDir, { recursive: true })
state.agents.get = () => undefined
const evilState = {
  ...state,
  persistence: {
    async stat() {
      return { header: { id: SID }, location: { kind: 'jsonl', path: path.join(evilDir, 'session.v4.jsonl.zstd') } }
    },
  },
  registry: { archivedSessionIds: [], pinnedSessionIds: [], list: () => [] },
}
loaded = null
apply(makeCtx(evilState))
const evilReply = await call('POST', { sessionId: SID })
const evilRow = evilReply.json.results[0]
check('mismatched location refused', evilRow.ok === false && /does not belong/.test(evilRow.files.reason || evilRow.reason || ''), JSON.stringify(evilRow))
check('decoy dir untouched', await stat(evilDir).then(() => true, () => false))

await rm(ROOT, { recursive: true, force: true })
const failed = results.filter(r => !r.ok)
console.log('\n' + (results.length - failed.length) + '/' + results.length + ' passed')
process.exit(failed.length === 0 ? 0 : 1)
