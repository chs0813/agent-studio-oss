import type { WebContents } from 'electron'
import { enablePageFocusEmulation, type AgentInputFocusGuard } from './agent-input-focus-guard'
import { withAgentInputInjection } from './agent-input-injection'
import {
  isEmbeddedGuest,
  planCdpKeyEvent,
  planInsertText,
  type GuestEditCommand
} from './guest-key-plan'

// Why: Chromium routes main-session CDP key and text input on a <webview> guest by the
// window's focus, so it lands in whatever the user is typing into (#20595). Events sent to
// the guest's own widget reach its page without moving focus.
// See docs/reference/agent-browser-focus-isolation.md.

export { isEmbeddedGuest }

export type GuestCdpSender = (method: string, params: Record<string, unknown>) => Promise<unknown>

// Why: walks open shadow roots too, so a frame inside a web component still counts.
const SUBFRAME_FOCUS_EXPRESSION = `(() => {
  let element = document.activeElement
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement
  const tag = element?.tagName
  return tag === 'IFRAME' || tag === 'FRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'FENCEDFRAME'
})()`

// Why: a page paused in a debugger or blocked on a dialog never answers; input must not wait on it.
const PAGE_PROBE_TIMEOUT_MS = 500

async function settleWithin<T>(probe: Promise<T>, fallback: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      probe.catch(() => fallback),
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(fallback), PAGE_PROBE_TIMEOUT_MS)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

// Why: widget events reach the guest's main frame only. Focus inside a child frame (often a
// separate process) needs the fallback, and webContents.insertText crashes the guest there.
// A probe that fails (navigation tore down the context) means the main frame.
async function isFocusInSubframe(send: GuestCdpSender): Promise<boolean> {
  const response = await settleWithin(
    send('Runtime.evaluate', { expression: SUBFRAME_FOCUS_EXPRESSION, returnByValue: true }),
    null
  )
  if (response === null || typeof response !== 'object' || !('result' in response)) {
    return false
  }
  const { result } = response
  return result !== null && typeof result === 'object' && 'value' in result && result.value === true
}

// Why: sendInputEvent returns before the page handles the event, but CDP input replies only after.
// A task-queue round trip in the page lets callers read the result of what they just typed.
async function waitForPageToHandleInput(send: GuestCdpSender): Promise<void> {
  await settleWithin(
    send('Runtime.evaluate', {
      // Why: a message-channel task, not setTimeout, which hidden pages throttle to once a second.
      expression:
        'new Promise((resolve) => { const channel = new MessageChannel(); channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0) })',
      awaitPromise: true
    }),
    null
  )
}

function runEditCommand(webContents: WebContents, command: GuestEditCommand): void {
  switch (command) {
    case 'selectAll':
      webContents.selectAll()
      return
    case 'copy':
      webContents.copy()
      return
    case 'cut':
      webContents.cut()
      return
    case 'paste':
      webContents.paste()
      return
    case 'undo':
      webContents.undo()
      return
    case 'redo':
      webContents.redo()
      return
    case 'delete':
      webContents.delete()
  }
}

const NO_FOCUS_GUARD: AgentInputFocusGuard = async () => () => {}

// Why: the fallback needs the guest natively focused for CDP to reach it; the guard hands the
// user's focus back afterwards, and emulation keeps the page from seeing that as a blur.
async function focusGuestForCdpInput(
  webContents: WebContents,
  send: GuestCdpSender,
  guardFocus: AgentInputFocusGuard
): Promise<() => void> {
  await enablePageFocusEmulation(send)
  const release = await guardFocus()
  webContents.focus()
  return release
}

/**
 * Delivers a CDP key event to a page. Embedded guests get widget events; anything those
 * cannot express keeps the CDP path while borrowing focus, so it still reaches the page.
 */
export async function dispatchPageKeyEvent(
  webContents: WebContents,
  params: Record<string, unknown>,
  send: GuestCdpSender,
  guardFocus: AgentInputFocusGuard = NO_FOCUS_GUARD
): Promise<unknown> {
  if (!isEmbeddedGuest(webContents)) {
    return await send('Input.dispatchKeyEvent', params)
  }
  const plan = planCdpKeyEvent(params)
  if (plan && !(await isFocusInSubframe(send))) {
    // Why: Tab from the page's last field moves focus out of the guest into Orca's window.
    const release = plan.events.some((event) => event.type === 'keyDown' && event.keyCode === 'Tab')
      ? await guardFocus()
      : () => {}
    try {
      await withAgentInputInjection(webContents, async () => {
        for (const event of plan.events) {
          webContents.sendInputEvent(event)
        }
        if (plan.commands.length > 0 || plan.events.length > 0) {
          await waitForPageToHandleInput(send)
        }
        for (const command of plan.commands) {
          runEditCommand(webContents, command)
        }
      })
    } finally {
      release()
    }
    return {}
  }
  const release = await focusGuestForCdpInput(webContents, send, guardFocus)
  try {
    return await withAgentInputInjection(webContents, () => send('Input.dispatchKeyEvent', params))
  } finally {
    release()
  }
}

export type TextInsertionRoute = {
  deliver: (params: Record<string, unknown>) => Promise<unknown>
  // Why: the fallback holds borrowed focus from routing until delivery; an insert abandoned in
  // between must still give it back.
  release: () => void
}

/**
 * Chooses how Input.insertText reaches a page: guest widget events for embedded guests, else
 * CDP with the guest focused. Call before any DOM.focus replay; the fallback's focus blurs.
 */
export async function routePageTextInsertion(
  webContents: WebContents,
  params: Record<string, unknown>,
  send: GuestCdpSender,
  guardFocus: AgentInputFocusGuard = NO_FOCUS_GUARD
): Promise<TextInsertionRoute> {
  const sendText = (insertParams: Record<string, unknown>): Promise<unknown> =>
    send('Input.insertText', insertParams)
  if (!isEmbeddedGuest(webContents)) {
    webContents.focus()
    return { deliver: sendText, release: () => {} }
  }
  const events = planInsertText(params.text)
  if (events && !(await isFocusInSubframe(send))) {
    return {
      deliver: () =>
        withAgentInputInjection(webContents, async () => {
          for (const event of events) {
            webContents.sendInputEvent(event)
          }
          await waitForPageToHandleInput(send)
          return {}
        }),
      release: () => {}
    }
  }
  const release = await focusGuestForCdpInput(webContents, send, guardFocus)
  return {
    deliver: (insertParams) => withAgentInputInjection(webContents, () => sendText(insertParams)),
    release
  }
}
