import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { AcpSessionEventState } from './acp-session-event-state'
import { OpenClawAcpEventState } from './openclaw-acp-event-state'
import {
  ACP_CONTINUATION_GRACE_MS,
  ACP_CONTINUATION_IDLE_MS,
  ACP_RUN_STATE_FIRST_CHECK_MS,
  ACP_RUN_STATE_HOLD_MS,
  ACP_RUN_STATE_RECHECK_MS
} from './acp-continuation-turn'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

const chunk = (text: string) => ({
  sessionId: 's',
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
})
const tool = { sessionId: 's', update: { sessionUpdate: 'tool_call', toolCallId: 't1' } }

function standard() {
  const events: NativeSessionEvent[] = []
  const state = new AcpSessionEventState({ agent: 'antigravity', sessionId: 's' }, (event) =>
    events.push(event)
  )
  return { state, events }
}

const lifecycles = (events: NativeSessionEvent[]) =>
  events.flatMap((event) =>
    event.lifecycle ? [`${event.lifecycle.state}:${event.lifecycle.turnId}`] : []
  )

// Why: 11-18 Antigravity answered "running tests, will commit" with end_turn, then committed
// and wrote D4_交付.md; Studio dropped that text and the DM sender never saw the result.
it('shows agent work after the prompt settled as a continuation turn that ends when quiet', () => {
  const { state, events } = standard()
  const active = state.startPrompt('turn-1', 'do D4')
  state.onSessionUpdate(chunk('running tests'))
  state.finishPrompt(active)
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  state.onSessionUpdate(chunk('D4 committed, D4_交付.md written'))
  expect(state.getActivePrompt()?.turnId).toBe('turn-1:continued:1')
  const answer = events.findLast((event) => event.message?.role === 'assistant')?.message
  expect(answer?.turnId).toBe('turn-1:continued:1')
  expect(answer?.blocks).toEqual([{ type: 'text', text: 'D4 committed, D4_交付.md written' }])
  vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS)
  expect(state.getActivePrompt()).toBeNull()
  expect(lifecycles(events)).toEqual([
    'working:turn-1',
    'working:turn-1',
    'completed:turn-1',
    'working:turn-1:continued:1',
    'working:turn-1:continued:1',
    'working:turn-1:continued:1',
    'completed:turn-1:continued:1'
  ])
})

// Why: 11-22 Antigravity woke on a finished background command, then generated silently for 31s
// (a malformed call retried); Studio called it idle and a private message landed mid-run.
it('keeps a self-woken run working through a half-minute of silent generation', () => {
  const { state, events } = standard()
  state.finishPrompt(state.startPrompt('turn-1', 'do E16'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate({
    sessionId: 's',
    update: { sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed' }
  })
  vi.advanceTimersByTime(31_000)
  expect(state.getActivePrompt()?.turnId).toBe('turn-1:continued:1')
  state.onSessionUpdate(tool)
  vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS)
  expect(state.getActivePrompt()).toBeNull()
  expect(lifecycles(events).at(-1)).toBe('completed:turn-1:continued:1')
})

it("treats chunks right behind the reply as the reply's own flush", () => {
  const { state, events } = standard()
  state.finishPrompt(state.startPrompt('turn-1', 'hi'))
  state.onSessionUpdate(chunk('tail'))
  expect(state.getActivePrompt()).toBeNull()
  expect(lifecycles(events)).toEqual(['working:turn-1', 'completed:turn-1'])
})

it('closes a running continuation when the next Studio prompt starts', () => {
  const { state, events } = standard()
  state.finishPrompt(state.startPrompt('turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  state.startPrompt('turn-2', 'next')
  expect(state.getActivePrompt()?.turnId).toBe('turn-2')
  expect(lifecycles(events)).toContain('completed:turn-1:continued:1')
  vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS)
  expect(state.getActivePrompt()?.turnId).toBe('turn-2')
})

it('never opens a continuation while a session replays its history', () => {
  const { state } = standard()
  state.finishPrompt(state.startPrompt('turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.beginReplay()
  state.onSessionUpdate(chunk('old answer'))
  expect(state.getActivePrompt()).toBeNull()
})

it('OpenClaw: a continuation shows but does not hold the session against the next prompt', () => {
  const events: NativeSessionEvent[] = []
  const binding = { agent: 'openclaw', sessionId: 's' }
  const state = new OpenClawAcpEventState(binding, (event) => events.push(event))
  state.finishPrompt(state.startPrompt(binding, 'turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(chunk('later result'))
  expect(state.getActivePrompt()?.continuation).toBe(true)
  expect(state.getStudioPrompt()).toBeNull()
  expect(events.at(-1)?.message?.blocks).toEqual([{ type: 'text', text: 'later result' }])
  expect(events.at(-1)?.lifecycle?.turnId).toBe('turn-1:continued:1')
  vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS)
  expect(lifecycles(events).at(-1)).toBe('completed:turn-1:continued:1')
})

function withRunState(initial: boolean | null | (() => never)) {
  const events: NativeSessionEvent[] = []
  let value = initial
  const state = new AcpSessionEventState(
    { agent: 'antigravity', sessionId: 's' },
    (event) => events.push(event),
    () => (typeof value === 'function' ? value() : value)
  )
  return { state, events, set: (next: boolean | null) => (value = next) }
}

// Why: 11-22 Antigravity's run stayed silent past any fixed quiet window; its own record decides.
it('holds a silent continuation while the system says it still runs, and ends when it stops', () => {
  const { state, events, set } = withRunState(true)
  state.finishPrompt(state.startPrompt('turn-1', 'do E16'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS * 3)
  expect(state.getActivePrompt()?.turnId).toBe('turn-1:continued:1')
  set(false)
  vi.advanceTimersByTime(ACP_RUN_STATE_RECHECK_MS)
  expect(state.getActivePrompt()).toBeNull()
  expect(lifecycles(events).at(-1)).toBe('completed:turn-1:continued:1')
})

it('ends a continuation at the first check when the system says its run has stopped', () => {
  const { state } = withRunState(false)
  state.finishPrompt(state.startPrompt('turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  vi.advanceTimersByTime(ACP_RUN_STATE_FIRST_CHECK_MS)
  expect(state.getActivePrompt()).toBeNull()
})

it('falls back to the quiet window when the system cannot tell', () => {
  for (const unknown of [
    null,
    () => {
      throw new Error('locked')
    }
  ] as const) {
    const { state } = withRunState(unknown)
    state.finishPrompt(state.startPrompt('turn-1', 'hi'))
    vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
    state.onSessionUpdate(tool)
    vi.advanceTimersByTime(ACP_CONTINUATION_IDLE_MS - 1)
    expect(state.getActivePrompt()?.turnId).toBe('turn-1:continued:1')
    vi.advanceTimersByTime(1)
    expect(state.getActivePrompt()).toBeNull()
  }
})

it('lets go of a run that claims to run but sends nothing for the hold limit', () => {
  const { state } = withRunState(true)
  state.finishPrompt(state.startPrompt('turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  vi.advanceTimersByTime(ACP_RUN_STATE_HOLD_MS + ACP_RUN_STATE_RECHECK_MS)
  expect(state.getActivePrompt()).toBeNull()
})

it('shows a run that goes on silently after the reply as working, with no frame', () => {
  const { state, events } = withRunState(true)
  state.finishPrompt(state.startPrompt('turn-1', 'do E16'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 200)
  expect(state.getActivePrompt()?.turnId).toBe('turn-1:continued:1')
  expect(state.hasBackgroundWork()).toBe(true)
  expect(lifecycles(events).at(-1)).toBe('working:turn-1:continued:1')
})

it('opens nothing after the reply when the run has stopped or a new prompt began', () => {
  const stopped = withRunState(false)
  stopped.state.finishPrompt(stopped.state.startPrompt('turn-1', 'hi'))
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 200)
  expect(stopped.state.getActivePrompt()).toBeNull()

  const next = withRunState(true)
  next.state.finishPrompt(next.state.startPrompt('turn-1', 'hi'))
  next.state.startPrompt('turn-2', 'next')
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 200)
  expect(next.state.getActivePrompt()?.turnId).toBe('turn-2')
})
