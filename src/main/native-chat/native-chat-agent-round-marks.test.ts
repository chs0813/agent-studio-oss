import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import {
  applyAgentRoundMarks,
  recordAgentRoundBoundary,
  setAgentRoundMarksPathForTests
} from './native-chat-agent-round-marks'
import { AcpSessionEventState } from '../native-session/acp-session-event-state'
import { OpenClawAcpEventState } from '../native-session/openclaw-acp-event-state'
import { ACP_CONTINUATION_GRACE_MS } from '../native-session/acp-continuation-turn'

let dir = ''
let storeFile = ''
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-round-marks-'))
  storeFile = join(dir, 'native-chat', 'agent-round-marks.json')
  setAgentRoundMarksPathForTests(storeFile)
})
afterEach(() => {
  setAgentRoundMarksPathForTests(null)
  rmSync(dir, { recursive: true, force: true })
  vi.useRealTimers()
})

const row = (id: string, role: NativeChatMessage['role'], text: string): NativeChatMessage => ({
  id,
  role,
  blocks: [{ type: 'text', text }],
  timestamp: null,
  source: 'transcript'
})
const answer = 'Started the build in the background; I will report when it finishes.'
const history = () => [
  row('h0', 'user', 'build it'),
  row('h1', 'assistant', answer),
  row('h2', 'tool', 'read build output'),
  row('h3', 'assistant', 'The build passed.')
]

it('marks the row after a recorded closing answer, and only for that session', () => {
  recordAgentRoundBoundary('opencode', 'ses-1', answer)
  const marked = applyAgentRoundMarks('opencode', 'ses-1', history())
  expect(marked.map((message) => message.agentRoundStart ?? false)).toEqual([
    false,
    false,
    true,
    false
  ])
  const other = history()
  expect(applyAgentRoundMarks('opencode', 'ses-2', other)).toBe(other)
  expect(applyAgentRoundMarks('hermes', 'ses-1', other)).toBe(other)
})

it('matches the answer despite whitespace differences between live and replayed text', () => {
  recordAgentRoundBoundary('antigravity', 's', `${answer}\n\n`)
  const replayed = history().map((message) =>
    message.id === 'h1' ? row('h1', 'assistant', answer.replace(/ /g, '  ')) : message
  )
  expect(applyAgentRoundMarks('antigravity', 's', replayed)[2]?.agentRoundStart).toBe(true)
})

it('stores fingerprints, never the answer text, and ignores answers too short to match', () => {
  recordAgentRoundBoundary('opencode', 'ses-1', answer)
  recordAgentRoundBoundary('opencode', 'ses-1', 'ok')
  const stored = readFileSync(storeFile, 'utf8')
  expect(stored).not.toContain('background')
  expect(JSON.parse(stored).sessions['opencode:ses-1'].marks).toHaveLength(1)
})

it('leaves an answer followed by the next prompt alone', () => {
  recordAgentRoundBoundary('opencode', 'ses-1', answer)
  const rows = [row('h0', 'user', 'go'), row('h1', 'assistant', answer), row('h2', 'user', 'next')]
  expect(applyAgentRoundMarks('opencode', 'ses-1', rows)).toBe(rows)
})

const chunk = (text: string) => ({
  sessionId: 'ses-live',
  update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } }
})
const tool = { sessionId: 'ses-live', update: { sessionUpdate: 'tool_call', toolCallId: 't1' } }

it('ACP: a self-started continuation records the round and flags its first row', () => {
  vi.useFakeTimers()
  const events: NativeSessionEvent[] = []
  // A new session's binding holds a launch id; the ACP updates carry the one history uses.
  const state = new AcpSessionEventState(
    { agent: 'opencode', sessionId: 'launch-placeholder' },
    (event) => events.push(event)
  )
  const active = state.startPrompt('turn-1', 'build it')
  state.onSessionUpdate(chunk(answer))
  state.finishPrompt(active)
  expect(events.some((event) => event.message?.agentRoundStart)).toBe(false)
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(tool)
  state.onSessionUpdate(chunk('The build passed.'))
  const flagged = events.filter((event) => event.message?.agentRoundStart)
  expect(flagged.map((event) => event.message?.id)).toEqual(['turn-1:continued:1:tool:t1'])
  const restored = applyAgentRoundMarks('opencode', 'ses-live', history())
  expect(restored[2]?.agentRoundStart).toBe(true)
})

it('OpenClaw: a continuation named by its Gateway run is flagged and recorded too', () => {
  vi.useFakeTimers()
  const events: NativeSessionEvent[] = []
  const binding = { agent: 'openclaw', sessionId: 'ses-live' }
  const state = new OpenClawAcpEventState(binding, (event) => events.push(event))
  const active = state.startPrompt(binding, 'turn-1', 'build it')
  state.onSessionUpdate(chunk(answer))
  state.finishPrompt(active)
  vi.advanceTimersByTime(ACP_CONTINUATION_GRACE_MS + 1)
  state.onSessionUpdate(chunk('The build passed.'))
  state.onSessionUpdate(chunk(' All green.'))
  const flagged = events.filter((event) => event.message?.agentRoundStart)
  expect(flagged.length).toBe(2)
  expect(new Set(flagged.map((event) => event.message?.id)).size).toBe(1)
  expect(applyAgentRoundMarks('openclaw', 'ses-live', history())[2]?.agentRoundStart).toBe(true)
})
