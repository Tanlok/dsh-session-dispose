import { readFile } from 'node:fs/promises'
import path from 'node:path'

const source = await readFile(new URL('../client.js', import.meta.url), 'utf8')

let registration = null
globalThis.window = {
  addEventListener() {},
  removeEventListener() {},
  __ModuleLoader__: { load(spec) { registration = spec } },
}

await import('data:text/javascript,' + encodeURIComponent(source))

const results = []
function check(name, ok, detail) {
  results.push(ok)
  console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  [' + detail + ']' : ''))
}

check('module registered', registration !== null && registration.id === 'dsh-session-dispose')

// Minimal React stand-in: hooks are called during render only, which this test never does.
const React = {
  Fragment: Symbol('Fragment'),
  createElement: () => null,
  useState: v => [v, () => {}],
  useCallback: f => f,
  useEffect: () => {},
}
const require = id => {
  if (id === 'react') return React
  throw new Error('unexpected require: ' + id)
}

const mod = registration.factory(require)
check('exports apply', typeof mod.apply === 'function')
check('declares inject', Array.isArray(mod.inject) && mod.inject.includes('contextMenus'))
// The deleted row is dropped by re-pulling the Host list, so the service that
// owns refresh() must be a declared dependency rather than an optional lookup.
check('declares sessions service', mod.inject.includes('sessions'))

let refreshCalls = 0
const menus = []
const slots = []
const dictionaries = []
const pendingWrites = []
const listeners = new Map()

function makeSource(initial) {
  let value = initial
  const subs = new Set()
  return {
    getSnapshot: () => value,
    subscribe(fn) { subs.add(fn); return () => subs.delete(fn) },
    set(next) { value = next; for (const fn of [...subs]) fn() },
  }
}

const workspaceList = makeSource({
  items: [{ workspaceId: 'ws-1', title: 'Demo', path: 'D:\\Demo', sessionIds: ['session-a', 'session-b'] }],
  archivedSessionIds: [],
  pinnedSessionIds: [],
})
const sessionList = makeSource({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', running: false, retainedBy: { mainView: 1 } } } })

const ctx = {
  effect(fn) { return fn() },
  on() {},
  sessions: { list: sessionList, refresh: async () => { refreshCalls += 1 } },
  get(name) {
    if (name === 'workspaces') return { list: workspaceList }
    return undefined
  },
  uiWorkspace: { startSession(...args) { pendingWrites.push(['startSession', ...args]) } },
  locale: {
    register(ns, dicts) { dictionaries.push([ns, dicts]); return () => {} },
    bind(ns) {
      // Resolve at call time, like the real locale service (bind precedes register).
      const dictOf = () => dictionaries.find(d => d[0] === ns)?.[1].zh ?? {}
      return (key, vars) => {
        const dict = dictOf()
        let text = dict[key] ?? key
        for (const [k, v] of Object.entries(vars ?? {})) text = text.replaceAll('{' + k + '}', String(v))
        return text
      }
    },
    getSnapshot() { return { active: 'zh' } },
  },
  contextMenus: {
    register(contribution) { menus.push(contribution); return () => {} },
  },
  slots: {
    // The real slot runtime consumes generator bodies; drain one here too.
    inject(name, factory) {
      const produced = factory()
      if (produced && typeof produced.next === 'function') {
        for (const _ of produced) { /* registrations happen during iteration */ }
        return () => {}
      }
      return produced
    },
    register(options, component) { slots.push({ options, component }); return () => {} },
  },
}

mod.apply(ctx)

check('two dictionaries', dictionaries.length === 1 && dictionaries[0][1].zh && dictionaries[0][1].en)
check('two menu contributions (no workspace bulk action)', menus.length === 2, menus.map(m => m.id).join(','))
check('two slot entries', slots.length === 2, slots.map(s => s.options.id).join(','))

const sessionMenu = menus.find(m => m.target === 'session')
const headerMenu = menus.find(m => m.target === 'sessionHeader')
check('session menu target', sessionMenu !== undefined)
check('header menu target', headerMenu !== undefined)
check('no workspace target contribution', menus.every(m => m.target !== 'workspace'))

const sessionActions = await sessionMenu.resolve({ sessionId: 'session-a', displayTitle: 'Hello' })
check('session action labelled', sessionActions.length === 1 && sessionActions[0].label === '删除会话', JSON.stringify(sessionActions.map(a => a.label)))
check('session action is danger', sessionActions[0].danger === true)
check('session action reuses shipped trash icon', sessionActions[0].icon?.key === 'workspace.delete', JSON.stringify(sessionActions[0].icon))
check('session action sits in menu footer (below Archive)', sessionActions[0].afterContent === true)
check('session action carries no own separator', sessionActions[0].separatorBefore === undefined)
check('session action order keeps it under Archive(600)', sessionMenu.order > 600 && sessionMenu.order < 800, String(sessionMenu.order))

const headerActions = await headerMenu.resolve({ sessionId: 'session-a' })
check('header action present', headerActions.length === 1 && headerActions[0].danger === true)
check('header action reuses shipped trash icon', headerActions[0].icon?.key === 'workspace.delete')
check('header action sits in menu footer', headerActions[0].afterContent === true)

// Running session raises the stop-first checkbox in the dialog request.
sessionList.set({ ids: ['session-a'], byId: { 'session-a': { id: 'session-a', running: true, retainedBy: { mainView: 1 } } } })
const runningActions = await sessionMenu.resolve({ sessionId: 'session-a', displayTitle: 'Busy' })
runningActions[0].run()
const dialogSlot = slots.find(s => s.options.id === 'session-dispose.dialog')
const pendingHook = dialogSlot.options.inject().hooks.pending
const pendingValue = pendingHook.getSnapshot()
check('dialog opened', pendingValue !== null)
check('dialog marks active session', pendingValue.maybeActive === true)
check('dialog carries ids', JSON.stringify(pendingValue.sessionIds) === JSON.stringify(['session-a']))

// Settling closes it again.
dialogSlot.options.inject().settle()
check('dialog closes on settle', pendingHook.getSnapshot() === null)

// The menu action only opens the confirmation; the delete itself runs from
// the dialog's request.run(). That is the path that must re-pull the list.
globalThis.fetch = async () => ({
  status: 200,
  json: async () => ({ ok: true, deleted: ['session-a'], failed: [], results: [] }),
})
const deleteActions = await sessionMenu.resolve({ sessionId: 'session-a', displayTitle: 'Victim' })
deleteActions[0].run()
const confirmRequest = pendingHook.getSnapshot()
check('menu action opens a request', confirmRequest !== null)
await confirmRequest.run({ stopActivity: false })
check('delete refreshes the session list', refreshCalls > 0, 'refreshCalls=' + refreshCalls)

// The mask must be the translucent wash, not bg-overlay: the latter is a
// solid palette colour and would flatten the whole window.
const clientSource = await readFile(new URL('../client.js', import.meta.url), 'utf8')
check('mask uses translucent bg-mask-1', clientSource.includes('--dsw-alias-bg-mask-1'))
check('mask does not paint bg-overlay', !clientSource.includes('--dsw-alias-bg-overlay'))
// Deleting must never create a Session: an unqualified startSession() opened a
// blank one in the current Workspace, leaving a stray "Hi" conversation.
// Strip comments first: the reason is documented there, only calls matter.
const clientCode = clientSource.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
check('delete never calls startSession', !/\.startSession\s*\(/.test(clientCode))
check('delete does not reference a private clearSelection', !clientSource.includes('clearSelection'))
// Header/description share one gapped-column child so the card's 20px gap
// separates only that column from the action row (the shipped modal anatomy).
check('content column wraps header and body', clientSource.includes('styles.content }'))
check('header keeps the shipped 12px bottom pad', clientSource.includes("'22px 24px 12px'"))

const failed = results.filter(ok => !ok).length
console.log('\n' + (results.length - failed) + '/' + results.length + ' passed')
process.exit(failed === 0 ? 0 : 1)
