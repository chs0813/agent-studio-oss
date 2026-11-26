import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from '../../../../shared/native-chat-types'
import { createNativeChatMessageListProjection } from './native-chat-message-list-projection'
import {
  buildNativeChatTranscriptSlots,
  type NativeChatTranscriptSlot
} from './native-chat-transcript-slots'
import { projectNativeChatTurnActivity } from './native-chat-turn-activity-projection'

let clock = 0
function message(
  id: string,
  role: NativeChatMessage['role'],
  blocks: NativeChatMessage['blocks'],
  turnId?: string
): NativeChatMessage {
  clock += 1
  return { id, role, blocks, timestamp: clock, source: 'transcript', ...(turnId ? { turnId } : {}) }
}
const say = (id: string, role: NativeChatMessage['role'], turnId?: string) =>
  message(id, role, [{ type: 'text', text: id }], turnId)
const tool = (id: string, turnId?: string) =>
  message(id, 'assistant', [{ type: 'tool-call', name: 'Bash', input: {} }], turnId)

const slots = (messages: NativeChatMessage[]): NativeChatTranscriptSlot[] =>
  messages.map((entry) => ({
    message: entry,
    turnKey: 'prompt',
    activeTurnIsWorking: false,
    receipt: undefined,
    status: undefined,
    turnDiff: undefined,
    estimatedHeight: 50
  }))
const visibleIds = (messages: NativeChatMessage[]) =>
  projectNativeChatTurnActivity(slots(messages), new Set()).map((row) => row.message.id)

describe('agent-started rounds inside one turn', () => {
  it('keeps the first answer when an ACP continuation works and answers again', () => {
    const rows = [
      say('prompt', 'user', 't1'),
      tool('search', 't1'),
      say('answer', 'assistant', 't1'),
      tool('check', 't1:continued:1'),
      say('follow-up', 'assistant', 't1:continued:1')
    ]
    expect(visibleIds(rows)).toEqual(['prompt', 'answer', 'follow-up'])
  })

  it('keeps the answer before a hidden Claude task notification', () => {
    const project = createNativeChatMessageListProjection()
    const listed = project([
      say('prompt', 'user'),
      tool('launch'),
      say('answer', 'assistant'),
      say('<task-notification><task-id>b1</task-id></task-notification>', 'user'),
      tool('read-output'),
      say('follow-up', 'assistant')
    ])
    expect(listed.map((row) => row.id)).not.toContain(
      '<task-notification><task-id>b1</task-id></task-notification>'
    )
    expect(visibleIds(listed)).toEqual(['prompt', 'answer', 'follow-up'])
  })

  it('keeps the answer when the woken round settles Claude tool calls that carry no state', () => {
    // Claude calls have no lifecycle state; slots mark each answered call completed, a copy.
    const call = (id: string) =>
      message(id, 'assistant', [{ type: 'tool-call', name: 'Bash', input: {}, callId: id }])
    const result = (id: string) =>
      message(`${id}-result`, 'tool', [{ type: 'tool-result', callId: id, output: 'ok' }])
    const listed = createNativeChatMessageListProjection()([
      say('prompt', 'user'),
      call('launch'),
      result('launch'),
      say('answer', 'assistant'),
      say('<task-notification><task-id>b1</task-id></task-notification>', 'user'),
      call('read-output'),
      result('read-output'),
      say('follow-up', 'assistant')
    ])
    let turnKey: string | undefined
    const built = buildNativeChatTranscriptSlots({
      messages: listed,
      turnKeys: listed.map((row) => (row.role === 'user' ? (turnKey = row.id) : turnKey)),
      latestUserIndex: 0,
      currentTurnKey: 'prompt',
      receipts: new Map(),
      turnStatuses: { active: null, completedByTurn: {} },
      turnDiffs: new Map(),
      showTurnStatus: true,
      isWorking: false,
      lifecycleWorking: false
    })
    expect(projectNativeChatTurnActivity(built, new Set()).map((row) => row.message.id)).toEqual([
      'prompt',
      'answer',
      'follow-up'
    ])
  })

  it('keeps the answer before a reloaded ACP round that only the round mark identifies', () => {
    const project = createNativeChatMessageListProjection()
    // ACP history replays with no turn ids and no wake record; the main process marks the row.
    const listed = project([
      say('prompt', 'user'),
      tool('launch'),
      say('answer', 'assistant'),
      { ...tool('read-output'), agentRoundStart: true },
      say('follow-up', 'assistant')
    ])
    expect(listed.map((row) => row.id)).toContain('read-output')
    expect(visibleIds(listed)).toEqual(['prompt', 'answer', 'follow-up'])
  })

  it('still folds progress prose inside a single round', () => {
    const rows = [
      say('prompt', 'user', 't1'),
      say('progress', 'assistant', 't1'),
      tool('search', 't1'),
      say('answer', 'assistant', 't1')
    ]
    expect(visibleIds(rows)).toEqual(['prompt', 'answer'])
  })
})
