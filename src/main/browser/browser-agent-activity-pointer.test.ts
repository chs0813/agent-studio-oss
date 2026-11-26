import { afterEach, beforeEach, expect, it, vi } from 'vitest'

type ArrivalListener = (event: { sender: { id: number } }, reply: unknown) => void
const arrivalListeners: ArrivalListener[] = []

vi.mock('electron', () => ({
  ipcMain: { on: (_channel: string, listener: ArrivalListener) => arrivalListeners.push(listener) }
}))

const { BrowserAgentActivity } = await import('./browser-agent-activity')
const { BROWSER_AGENT_CURSOR_CHANNEL } =
  await import('../../shared/browser-agent-activity-contract')

const page = { browserPageId: 'page', worktreeId: 'workspace', agentSessionId: 'chat' }

function guest(): Parameters<InstanceType<typeof BrowserAgentActivity>['showPointer']>[1] {
  return {
    isDestroyed: () => false,
    debugger: { sendCommand: vi.fn(async () => ({ result: { value: [800, 600] } })) }
  }
}

function cursorSends(send: ReturnType<typeof vi.fn>): unknown[] {
  return send.mock.calls.filter(([channel]) => channel === BROWSER_AGENT_CURSOR_CHANNEL)
}

beforeEach(() => {
  arrivalListeners.length = 0
})
afterEach(() => vi.useRealTimers())

it('shows no pointer for pages no agent command is driving', async () => {
  const send = vi.fn()
  const activity = new BrowserAgentActivity(() => ({ send, isDestroyed: () => false }))
  await activity.showPointer('page', guest(), { type: 'mouseMoved', x: 10, y: 20 })
  expect(cursorSends(send)).toEqual([])
})

it('ignores releases and points without coordinates', async () => {
  const send = vi.fn()
  const activity = new BrowserAgentActivity(() => ({ send, isDestroyed: () => false }))
  activity.beginCommand(page)
  await activity.showPointer('page', guest(), { type: 'mouseReleased', x: 1, y: 1 })
  await activity.showPointer('page', guest(), { type: 'mouseMoved', x: 'a', y: 1 })
  expect(cursorSends(send)).toEqual([])
})

it('sends without waiting when nobody can watch the window', async () => {
  const send = vi.fn()
  const activity = new BrowserAgentActivity(() => ({ send, isDestroyed: () => false }))
  activity.beginCommand(page)
  await activity.showPointer('page', guest(), { type: 'mouseMoved', x: 10, y: 20 })
  expect(cursorSends(send)).toEqual([
    [
      BROWSER_AGENT_CURSOR_CHANNEL,
      {
        browserPageId: 'page',
        sequence: 1,
        x: 10,
        y: 20,
        viewportWidth: 800,
        viewportHeight: 600,
        press: false,
        awaitsArrival: false
      }
    ]
  ])
})

it('waits for the renderer that drew the cursor to report its arrival', async () => {
  const send = vi.fn()
  const activity = new BrowserAgentActivity(
    () => ({ send, isDestroyed: () => false, id: 7 }),
    () => true
  )
  activity.beginCommand(page)
  let landed = false
  const shown = activity
    .showPointer('page', guest(), { type: 'mouseMoved', x: 10, y: 20 })
    .then(() => (landed = true))
  await vi.waitFor(() => expect(cursorSends(send)).toHaveLength(1))
  arrivalListeners.forEach((listener) => listener({ sender: { id: 8 } }, 1))
  await Promise.resolve()
  expect(landed).toBe(false)
  arrivalListeners.forEach((listener) => listener({ sender: { id: 7 } }, { sequence: 1 }))
  await shown
  expect(landed).toBe(true)
})

it('stops waiting when the arrival never comes', async () => {
  vi.useFakeTimers()
  const send = vi.fn()
  const activity = new BrowserAgentActivity(
    () => ({ send, isDestroyed: () => false, id: 7 }),
    () => true
  )
  activity.beginCommand(page)
  const shown = activity.showPointer('page', guest(), { type: 'mouseMoved', x: 1, y: 2 })
  await vi.advanceTimersByTimeAsync(1500)
  await expect(shown).resolves.toBeUndefined()
})

it('lets a press follow its move without waiting', async () => {
  const send = vi.fn()
  const activity = new BrowserAgentActivity(
    () => ({ send, isDestroyed: () => false, id: 7 }),
    () => true
  )
  activity.beginCommand(page)
  await activity.showPointer('page', guest(), { type: 'mousePressed', x: 1, y: 2 })
  expect(cursorSends(send)).toEqual([
    [BROWSER_AGENT_CURSOR_CHANNEL, expect.objectContaining({ press: true, awaitsArrival: false })]
  ])
})
