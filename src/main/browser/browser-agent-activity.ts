import { ipcMain } from 'electron'
import {
  BROWSER_AGENT_ACTIVITY_CHANNEL,
  BROWSER_AGENT_CURSOR_ARRIVED_CHANNEL,
  BROWSER_AGENT_CURSOR_CHANNEL,
  type BrowserAgentActivityEvent,
  type BrowserAgentCursorEvent
} from '../../shared/browser-agent-activity-contract'

const ACTIVITY_IDLE_MS = 20_000
const CURSOR_ARRIVAL_TIMEOUT_MS = 1500

type ActivityRenderer = Pick<Electron.WebContents, 'send' | 'isDestroyed'> & { id?: number }

/** A CDP mouse event's params, as the agent sent them. */
export type AgentPointerInput = { type?: unknown; x?: unknown; y?: unknown; buttons?: unknown }

/** The guest page the pointer moves over; only its viewport is read. */
type PointerGuest = {
  isDestroyed(): boolean
  debugger: Pick<Electron.Debugger, 'sendCommand'>
}

type PendingArrival = {
  rendererId: number | undefined
  timer: ReturnType<typeof setTimeout>
  done: () => void
}

/** Which pages an agent drives, and the show-before-act handshake for its pointer. */
export class BrowserAgentActivity {
  private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>()
  /** Agent commands running now per page; only their pointer input shows the cursor. */
  private readonly running = new Map<string, number>()
  private readonly pendingArrivals = new Map<number, PendingArrival>()
  private sequence = 0
  private listening = false

  constructor(
    private readonly rendererForPage: (browserPageId: string) => ActivityRenderer | null,
    /** A hidden or minimized window never animates, so the agent must not wait on it. */
    private readonly isWatchable: (browserPageId: string) => boolean = () => false
  ) {}

  beginCommand(event: Omit<BrowserAgentActivityEvent, 'active'>): () => void {
    const { browserPageId } = event
    clearTimeout(this.idleTimers.get(browserPageId))
    this.idleTimers.delete(browserPageId)
    this.running.set(browserPageId, (this.running.get(browserPageId) ?? 0) + 1)
    this.publish({ ...event, active: true })
    let ended = false
    return () => {
      if (ended) {
        return
      }
      ended = true
      const left = (this.running.get(browserPageId) ?? 1) - 1
      if (left > 0) {
        this.running.set(browserPageId, left)
      } else {
        this.running.delete(browserPageId)
      }
      const timer = setTimeout(() => {
        this.idleTimers.delete(browserPageId)
        this.publish({ ...event, active: false })
      }, ACTIVITY_IDLE_MS)
      timer.unref?.()
      this.idleTimers.set(browserPageId, timer)
    }
  }

  /** Moves the page's agent cursor to an input's point; resolves once it has visibly landed. */
  async showPointer(
    browserPageId: string,
    guest: PointerGuest,
    input: AgentPointerInput
  ): Promise<void> {
    const press = input.type === 'mousePressed'
    const { x, y } = input
    if ((input.type !== 'mouseMoved' && !press) || !isFiniteNumber(x) || !isFiniteNumber(y)) {
      return
    }
    if (!this.running.has(browserPageId) || guest.isDestroyed()) {
      return
    }
    const renderer = this.rendererForPage(browserPageId)
    const viewport = renderer && !renderer.isDestroyed() ? await readPageViewport(guest) : null
    if (!renderer || !viewport || renderer.isDestroyed()) {
      return
    }
    // Drag steps and the press after a move follow without waiting; only a fresh move is shown first.
    const awaitsArrival = this.isWatchable(browserPageId) && !press && !input.buttons
    const sequence = ++this.sequence
    const event: BrowserAgentCursorEvent = {
      browserPageId,
      sequence,
      x,
      y,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      press,
      awaitsArrival
    }
    if (!awaitsArrival) {
      renderer.send(BROWSER_AGENT_CURSOR_CHANNEL, event)
      return
    }
    this.listenForArrivals()
    await new Promise<void>((done) => {
      const timer = setTimeout(() => this.settleArrival(sequence), CURSOR_ARRIVAL_TIMEOUT_MS)
      timer.unref?.()
      this.pendingArrivals.set(sequence, { rendererId: renderer.id, timer, done })
      renderer.send(BROWSER_AGENT_CURSOR_CHANNEL, event)
    })
  }

  private settleArrival(sequence: number): void {
    const pending = this.pendingArrivals.get(sequence)
    if (pending) {
      this.pendingArrivals.delete(sequence)
      clearTimeout(pending.timer)
      pending.done()
    }
  }

  private listenForArrivals(): void {
    if (this.listening) {
      return
    }
    this.listening = true
    ipcMain.on(BROWSER_AGENT_CURSOR_ARRIVED_CHANNEL, (event, reply: unknown) => {
      // The preload sends the bare sequence; an object form is accepted for upstream parity.
      const sequence =
        reply !== null && typeof reply === 'object' && 'sequence' in reply ? reply.sequence : reply
      if (
        typeof sequence === 'number' &&
        this.pendingArrivals.get(sequence)?.rendererId === event.sender.id
      ) {
        this.settleArrival(sequence)
      }
    })
  }

  private publish(event: BrowserAgentActivityEvent): void {
    const renderer = this.rendererForPage(event.browserPageId)
    if (renderer && !renderer.isDestroyed()) {
      renderer.send(BROWSER_AGENT_ACTIVITY_CHANNEL, event)
    }
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

// Input points are in the page's CSS px; innerWidth/innerHeight match the webview box the
// renderer scales against.
async function readPageViewport(
  guest: PointerGuest
): Promise<{ width: number; height: number } | null> {
  try {
    const response: unknown = await guest.debugger.sendCommand('Runtime.evaluate', {
      expression: '[innerWidth, innerHeight]',
      returnByValue: true
    })
    const result =
      response !== null && typeof response === 'object' && 'result' in response
        ? response.result
        : null
    const size =
      result !== null && typeof result === 'object' && 'value' in result ? result.value : null
    if (Array.isArray(size) && size[0] > 0 && size[1] > 0) {
      return { width: Number(size[0]), height: Number(size[1]) }
    }
  } catch {
    // A page that cannot report its viewport just shows no cursor.
  }
  return null
}
