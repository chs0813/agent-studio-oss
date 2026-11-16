import { expect, it } from 'vitest'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'
import { AcpSessionEventState } from './acp-session-event-state'

it('snapshots request provenance on the active turn without inserting it into replay text', () => {
  const state = new AcpSessionEventState({ agent: 'hermes', sessionId: 's' }, () => undefined)
  const requestOrigin = { owner: 'room_delivery' as const, requestId: 'source', attemptId: 'wake' }
  state.startPrompt('turn', 'hello', requestOrigin)
  requestOrigin.attemptId = 'mutated'
  expect(state.getActivePrompt()?.requestOrigin).toEqual({
    owner: 'room_delivery',
    requestId: 'source',
    attemptId: 'wake'
  })
  expect(JSON.stringify(state.replaySnapshot())).not.toContain('requestOrigin')
})

const update = (sessionUpdate: string, text: string, messageId?: string) => ({
  sessionId: 's',
  update: { sessionUpdate, content: { type: 'text', text }, ...(messageId ? { messageId } : {}) }
})

function replay(updates: ReturnType<typeof update>[]) {
  const state = new AcpSessionEventState({ agent: 'workbuddy', sessionId: 's' }, () => undefined)
  state.beginReplay()
  for (const params of updates) {
    state.onSessionUpdate(params)
  }
  return state
    .finishReplay()
    .map((message) => [
      message.role,
      message.blocks.map((block) => (block.type === 'text' ? block.text : '')).join('')
    ])
}

it('keeps separate prompts and replies apart instead of joining them', () => {
  expect(
    replay([
      update('user_message_chunk', 'hi'),
      update('user_message_chunk', 'hi'),
      update('agent_message_chunk', 'a', 'm1'),
      update('agent_message_chunk', 'b', 'm1'),
      update('agent_message_chunk', 'c', 'm2')
    ])
  ).toEqual([
    ['user', 'hi'],
    ['user', 'hi'],
    ['assistant', 'ab'],
    ['assistant', 'c']
  ])
})

it('still joins streamed reply chunks that carry no message id', () => {
  expect(
    replay([update('agent_message_chunk', 'Hel'), update('agent_message_chunk', 'lo')])
  ).toEqual([['assistant', 'Hello']])
})

it('records a live prompt in the history the session reads back', () => {
  const state = new AcpSessionEventState({ agent: 'hermes', sessionId: 's' }, () => undefined)
  state.startPrompt('t1', 'ping\n\nAgent Studio instance role context. x\nEnd of role context.')
  state.onSessionUpdate(update('agent_message_chunk', 'pong'))
  expect(
    state
      .replaySnapshot()
      .map((message) => [
        message.role,
        message.blocks[0]?.type === 'text' ? message.blocks[0].text : ''
      ])
  ).toEqual([
    ['user', 'ping'],
    ['assistant', 'pong']
  ])
})

it('keeps reply text that arrives after session/load answered, like the tools before it', () => {
  const state = new AcpSessionEventState({ agent: 'workbuddy', sessionId: 's' }, () => undefined)
  state.beginReplay()
  state.onSessionUpdate(update('user_message_chunk', 'why?'))
  state.finishReplay()
  state.onSessionUpdate({
    sessionId: 's',
    update: { sessionUpdate: 'tool_call', toolCallId: 'c1', title: 'Read', status: 'completed' }
  })
  state.onSessionUpdate(update('agent_message_chunk', 'Root cause', 'm1'))
  state.onSessionUpdate(update('agent_message_chunk', ' found', 'm1'))
  const rows = state.replaySnapshot()
  expect(rows.map((message) => message.role)).toEqual(['user', 'tool', 'assistant'])
  expect(rows.at(-1)?.blocks).toEqual([{ type: 'text', text: 'Root cause found' }])
})

it('shows a live prompt in the chat before the reply streams in', () => {
  const events: NativeSessionEvent[] = []
  const state = new AcpSessionEventState({ agent: 'workbuddy', sessionId: 's' }, (event) =>
    events.push(event)
  )
  state.startPrompt('t1', 'can I create an agent?')
  state.onSessionUpdate(update('agent_message_chunk', 'yes'))

  expect(events.flatMap((event) => (event.message ? [event.message.role] : []))).toEqual([
    'user',
    'assistant'
  ])
  expect(events[0]?.message).toMatchObject({
    id: 't1:user',
    turnId: 't1',
    blocks: [{ type: 'text', text: 'can I create an agent?' }]
  })
})
