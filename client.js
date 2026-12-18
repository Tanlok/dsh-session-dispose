/**
 * session-dispose — browser half.
 *
 * Adds one destructive action and one confirmation dialog:
 *   - a Session row / conversation header menu entry that deletes exactly
 *     that Session.
 *
 * The delete itself runs on the Host through the plugin's same-origin route,
 * because only the Host can retire a live Agent and remove the stored log.
 * Nothing here imports a Harness Client package: React and the theme tokens
 * come from the page, so the bundle needs no build step.
 */
window.__ModuleLoader__.load({
  id: 'dsh-session-dispose',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const ROUTE = '/_dsh/session-dispose'
    const NS = 'sessionDispose'

    /**
     * The trash glyph the Workspace menu already draws for "delete workspace".
     * ui-workspace registers it under the shared `contextMenu.icon` slot, so
     * naming that key reuses the shipped artwork instead of shipping our own
     * SVG (which would need a Client package this bundle cannot import).
     */
    const ICON = { key: 'workspace.delete' }

    const zh = {
      'menu.deleteSession': '删除会话',
      'dialog.title': '删除会话',
      'dialog.desc': '“{name}”及其全部对话记录会从磁盘删除，无法撤销。',
      'dialog.running': '该会话正在运行任务。勾选后先停止再删除。',
      'dialog.stop': '先停止正在运行的任务',
      'dialog.cancel': '取消',
      'dialog.confirm': '删除',
      'dialog.deleting': '正在删除…',
      'result.done': '已删除 {n} 个会话',
      'result.failed': '删除失败：{reason}',
    }
    const en = {
      'menu.deleteSession': 'Delete session',
      'dialog.title': 'Delete session',
      'dialog.desc': '\u201c{name}\u201d and its whole conversation will be removed from disk. This cannot be undone.',
      'dialog.running': 'This session is still running work. Stop it first to continue.',
      'dialog.stop': 'Stop running work first',
      'dialog.cancel': 'Cancel',
      'dialog.confirm': 'Delete',
      'dialog.deleting': 'Deleting\u2026',
      'result.done': 'Deleted {n} session(s)',
      'result.failed': 'Delete failed: {reason}',
    }

    /** Minimal observable the slot hook system accepts. */
    function source(initial) {
      let value = initial
      const listeners = new Set()
      return {
        getSnapshot: () => value,
        subscribe(listener) {
          listeners.add(listener)
          return () => { listeners.delete(listener) }
        },
        set(next) {
          value = next
          for (const listener of [...listeners]) listener()
        },
      }
    }

    /** One toast-like status line, cleared after a while. */
    function noticeSource() {
      const store = source(null)
      let seq = 0
      let timer
      return {
        ...store,
        show(text, tone) {
          seq += 1
          store.set({ text, tone: tone || 'info', seq })
          clearTimeout(timer)
          timer = setTimeout(() => { store.set(null) }, 6000)
        },
      }
    }

    /** POST one delete request and return the parsed reply. */
    async function sendDelete(body) {
      const response = await fetch(ROUTE, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        cache: 'no-store',
        body: JSON.stringify(body),
      })
      let payload = null
      try {
        payload = await response.json()
      } catch {
        payload = null
      }
      if (payload === null) throw new Error('HTTP ' + String(response.status))
      return payload
    }

    /**
     * Size and colour mirror the shipped Modal and Button primitives rather
     * than approximating them: this bundle may not import a Client package, so
     * the numbers here are copied from Modal.module.css and Button.module.css.
     * The mask is `bg-mask-1` (a translucent wash) — `bg-overlay` is a solid
     * palette colour and would paint the whole window flat grey.
     */
    const styles = {
      overlay: {
        pointerEvents: 'auto',
        position: 'fixed',
        inset: 0,
        // Below the app's own menus and modals so a nested dialog still stacks.
        zIndex: 1000,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
      },
      mask: {
        position: 'absolute',
        inset: 0,
        background: 'var(--dsw-alias-bg-mask-1, rgba(0, 0, 0, 0.24))',
        backdropFilter: 'var(--dsw-mask-blur, none)',
        animation: 'sessionDisposeFade var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease)',
      },
      card: {
        boxSizing: 'border-box',
        position: 'relative',
        zIndex: 1,
        display: 'flex',
        flexDirection: 'column',
        gap: 20,
        width: 'min(380px, 100%)',
        maxHeight: '100%',
        padding: '0 0 24px',
        overflow: 'hidden',
        border: 0,
        borderRadius: 'var(--dsw-radius-panel, 28px)',
        background: 'var(--dsw-alias-bg-layer-2, #2c2c2e)',
        color: 'var(--dsw-alias-label-primary, #ffffff)',
        boxShadow: 'var(--dsw-elevation-prominent, 0 3px 8px rgba(0, 0, 0, 0.04))',
        font: '14px/22px system-ui, -apple-system, "Segoe UI", sans-serif',
        animation: 'sessionDisposeFade var(--ds-transition-duration, 0.2s) var(--ds-ease-in-out, ease)',
      },
      // Header, description and body share one column with NO gap of its own:
      // the card's 20px gap separates this column from the action row only, so
      // the title sits 12px above the description exactly as the shipped modal.
      content: {
        display: 'flex',
        flexDirection: 'column',
        width: '100%',
      },
      header: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 8,
        padding: '22px 24px 12px',
      },
      title: {
        margin: 0,
        fontSize: 16,
        lineHeight: '24px',
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary, #ffffff)',
      },
      close: {
        flex: 'none',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: 28,
        height: 28,
        padding: 0,
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        background: 'transparent',
        cursor: 'pointer',
        color: 'var(--dsw-alias-label-secondary, rgba(255, 255, 255, 0.7))',
        fontSize: 18,
        lineHeight: 1,
      },
      text: {
        margin: 0,
        padding: '0 24px',
        fontSize: 14,
        lineHeight: '22px',
        color: 'var(--dsw-alias-label-primary, #ffffff)',
      },
      body: {
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        minWidth: 0,
        marginTop: 12,
        padding: '0 24px',
      },
      warn: {
        margin: 0,
        padding: '10px 12px',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontSize: 13,
        lineHeight: '20px',
        color: 'var(--dsw-alias-state-warn-label, #ffc58a)',
        background: 'var(--dsw-alias-state-warn-tertiary, rgba(255, 176, 32, 0.16))',
      },
      check: {
        display: 'flex',
        gap: 8,
        alignItems: 'center',
        margin: 0,
        fontSize: 13,
        lineHeight: '20px',
        color: 'var(--dsw-alias-label-primary, #ffffff)',
        cursor: 'pointer',
      },
      footer: {
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'flex-end',
        gap: 8,
        padding: '0 24px',
      },
      button: {
        boxSizing: 'border-box',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: 36,
        padding: '0 14px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-md, 12px)',
        background: 'transparent',
        boxShadow: 'inset 0 0 0 var(--dsh-hairline-width, 0.5px) var(--dsh-button-outline-color, var(--dsw-alias-border-l3, rgba(255, 255, 255, 0.12)))',
        color: 'var(--dsw-alias-label-primary, #ffffff)',
        fontSize: 14,
        lineHeight: '22px',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      danger: {
        boxSizing: 'border-box',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        height: 36,
        padding: '0 14px',
        border: 'none',
        borderRadius: 'var(--dsw-radius-md, 12px)',
        background: 'var(--dsw-alias-state-error-primary, #ef4444)',
        color: '#ffffff',
        fontSize: 14,
        lineHeight: '22px',
        fontFamily: 'inherit',
        cursor: 'pointer',
      },
      disabled: { opacity: 0.5, cursor: 'default' },
      status: {
        padding: '0 24px',
        color: 'var(--dsw-alias-label-tertiary, rgba(255, 255, 255, 0.5))',
        fontSize: 13,
      },
      error: {
        padding: '0 24px',
        color: 'var(--dsw-alias-state-error-primary, #ef4444)',
        fontSize: 13,
      },
      toast: {
        position: 'fixed',
        left: '50%',
        bottom: 28,
        transform: 'translateX(-50%)',
        zIndex: 1001,
        padding: '10px 16px',
        borderRadius: 'var(--dsw-radius-md, 12px)',
        background: 'var(--dsw-alias-toast-bg, #353436)',
        color: 'var(--dsw-alias-toast-label, #ffffff)',
        fontSize: 13,
        lineHeight: '20px',
        boxShadow: 'var(--dsw-elevation-prominent, 0 3px 8px rgba(0, 0, 0, 0.04))',
        pointerEvents: 'none',
      },
    }

    /**
     * The one keyframe the card and mask animate with. Rendered as a style
     * element beside the dialog so unmounting removes it with the modal; the
     * page's own `prefers-reduced-motion` rule cannot reach an inline style,
     * so the media query is declared here too.
     */
    function DialogKeyframes() {
      return h('style', null,
        '@keyframes sessionDisposeFade{from{opacity:0}to{opacity:1}}'
        + '@media (prefers-reduced-motion: reduce){'
        + '.session-dispose-anim{animation:none !important}'
        + '}',
      )
    }

    /**
     * The confirmation dialog. Renders nothing until an action asks for it.
     * @param props - pending request hook, the settlement callback and locale.
     * @returns the modal, or null.
     */
    function DeleteDialog({ usePending, settle, t }) {
      const pending = usePending((value) => value)
      if (pending === null) return null
      return h(React.Fragment, null,
        h(DialogKeyframes),
        h(DialogForm, { key: pending.key, request: pending, settle, t }),
      )
    }

    /** One request's form: in-flight and error state die with it. */
    function DialogForm({ request, settle, t }) {
      const [busy, setBusy] = React.useState(false)
      const [error, setError] = React.useState(null)
      const [stopFirst, setStopFirst] = React.useState(request.maybeActive === true)
      const close = React.useCallback(() => {
        if (busy) return
        settle()
      }, [busy, settle])
      React.useEffect(() => {
        function onKey(event) {
          if (event.key === 'Escape') close()
        }
        window.addEventListener('keydown', onKey)
        return () => { window.removeEventListener('keydown', onKey) }
      }, [close])
      const confirm = React.useCallback(() => {
        if (busy) return
        setBusy(true)
        setError(null)
        request.run({ stopActivity: stopFirst }).then((reply) => {
          setBusy(false)
          if (reply && reply.ok) {
            settle()
            return
          }
          const failed = (reply && reply.failed) || []
          const first = failed[0]
          if (failed.length > 0 && first && first.code === 'active') {
            setError(first.reason)
            return
          }
          setError((first && first.reason) || (reply && reply.error) || t('result.failed', { reason: 'unknown' }))
        }).catch((reason) => {
          setBusy(false)
          setError(String((reason && reason.message) || reason))
        })
      }, [busy, request, settle, stopFirst, t])
      // Same anatomy as the shipped Modal: a mask layer behind a card that
      // starts with a 22/24/12 header, keeps the description on the 24px
      // content column, and ends with a right-aligned 36px action row.
      return h('div', {
        style: styles.overlay,
        role: 'presentation',
        onMouseDown: (event) => { if (event.target === event.currentTarget) close() },
      },
      h('div', { style: styles.mask, 'aria-hidden': 'true' }),
      h('div', {
        style: styles.card,
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': t('dialog.title'),
      },
      h('div', { style: styles.content },
        h('div', { style: styles.header },
          h('h2', { style: styles.title }, t('dialog.title')),
          h('button', {
            type: 'button',
            style: styles.close,
            'aria-label': t('dialog.cancel'),
            disabled: busy,
            onClick: close,
          }, '\u00d7'),
        ),
        h('p', { style: styles.text }, t('dialog.desc', { name: request.displayTitle })),
        request.maybeActive || error !== null
          ? h('div', { style: styles.body },
            request.maybeActive ? h('p', { style: styles.warn }, t('dialog.running')) : null,
            request.maybeActive ? h('label', { style: styles.check },
              h('input', {
                type: 'checkbox',
                checked: stopFirst,
                disabled: busy,
                onChange: (event) => { setStopFirst(event.target.checked) },
              }),
              h('span', null, t('dialog.stop')),
            ) : null,
            error === null ? null : h('p', { style: styles.error, role: 'alert' }, error),
          )
          : null,
      ),
      h('div', { style: styles.footer },
        h('button', {
          type: 'button',
          style: Object.assign({}, styles.button, busy ? styles.disabled : null),
          disabled: busy,
          onClick: close,
        }, t('dialog.cancel')),
        h('button', {
          type: 'button',
          style: Object.assign({}, styles.danger, busy ? styles.disabled : null),
          disabled: busy,
          onClick: confirm,
        }, busy ? t('dialog.deleting') : t('dialog.confirm')),
      ),
      ))
    }

    /** The transient result line. */
    function Notice({ useNotice }) {
      const notice = useNotice((value) => value)
      if (notice === null) return null
      return h('div', { key: notice.seq, style: styles.toast, role: 'status' }, notice.text)
    }

    return {
      // `sessions` is what actually drops the deleted row: its `refresh()`
      // re-pulls the Host list, and a deleted Session is simply absent from
      // that answer. Relying on the forwarded `api-session/removed` event was
      // not enough -- the row stayed on screen and drifted into "Ungrouped"
      // until a restart, which is exactly the reported bug.
      inject: ['slots', 'locale', 'contextMenus', 'sessions'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'session-dispose: dictionaries')

        const pending = source(null)
        const notices = noticeSource()

        /**
         * Ask the Host for a refresh so cold rows disappear too.
         *
         * This deliberately does not navigate. Every navigation route a plugin
         * can reach either creates a Session — `startSession()` opens a blank
         * one in the current or most recent Workspace, which is where the stray
         * empty conversation after each delete came from — or is private to the
         * Workspace plugin. The Host's own `api-session/removed` broadcast drops
         * the row, and a conversation view that was showing it falls back on
         * its own; resurrecting a deleted log is not a concern because prompts
         * cannot be sent to a Session that left the list.
         */
        function refreshList() {
          try {
            const service = ctx.sessions
            if (service === undefined || typeof service.refresh !== 'function') {
              console.warn('[session-dispose] no sessions service; row may linger until restart')
              return
            }
            service.refresh().then(
              () => { console.info('[session-dispose] list refreshed after delete') },
              (error) => { console.warn('[session-dispose] list refresh rejected:', error) },
            )
          } catch (error) {
            console.warn('[session-dispose] list refresh threw:', error)
          }
        }

        /** Whether the Host currently reports this Session as running. */
        function isRunning(sessionId) {
          try {
            const row = ctx.sessions?.list?.getSnapshot()?.byId?.[String(sessionId)]
            return row !== undefined && row.running === true
          } catch {
            return false
          }
        }

        /** Request the dialog for one Session. */
        function requestSession(sessionId, displayTitle, running) {
          pending.set({
            key: 'session:' + String(sessionId),
            sessionIds: [String(sessionId)],
            displayTitle: displayTitle || String(sessionId),
            maybeActive: running === true,
            run: async (options) => {
              let reply
              try {
                reply = await sendDelete({
                  sessionId: String(sessionId),
                  stopActivity: options.stopActivity === true,
                })
                if (reply && reply.ok) {
                  notices.show(t('result.done', { n: (reply.deleted || []).length }), 'success')
                }
              } finally {
                // Refresh in `finally`: the Host has already deleted the
                // artifacts whenever the request reached it, and the list is
                // what removes the row. A thrown notice or a non-JSON reply
                // must not leave a deleted Session visible until restart.
                refreshList()
              }
              return reply
            },
          })
        }

        // Session menus: the sidebar row menu and the conversation header menu.
        // afterContent puts the row in the menu's pinned footer beside the
        // built-in Archive action, so it sits directly below that row instead
        // of splitting the main list; no separator of its own keeps the two
        // reading as one group.
        ctx.effect(() => ctx.contextMenus.register({
          id: 'sessionDispose.session',
          target: 'session',
          order: 700,
          observe: () => [ctx.locale],
          resolve: (target) => [{
            id: 'delete-session',
            label: t('menu.deleteSession'),
            icon: ICON,
            danger: true,
            afterContent: true,
            run: () => { requestSession(target.sessionId, target.displayTitle, isRunning(target.sessionId)) },
          }],
        }), 'session-dispose: session menu')

        ctx.effect(() => ctx.contextMenus.register({
          id: 'sessionDispose.header',
          target: 'sessionHeader',
          order: 700,
          observe: () => [ctx.locale],
          resolve: (target) => [{
            id: 'delete-session',
            label: t('menu.deleteSession'),
            icon: ICON,
            danger: true,
            afterContent: true,
            run: () => { requestSession(target.sessionId, undefined, isRunning(target.sessionId)) },
          }],
        }), 'session-dispose: header menu')

        // The dialog and the result line live above every row.
        ctx.slots.inject('shell.overlay', function* () {
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'session-dispose.dialog',
            locale: NS,
            inject: () => ({ hooks: { pending }, settle: () => { pending.set(null) } }),
          }, DeleteDialog)
          yield ctx.slots.register({
            name: 'shell.overlay',
            id: 'session-dispose.notice',
            inject: () => ({ hooks: { notice: notices } }),
          }, Notice)
        })
      },
    }
  },
})
