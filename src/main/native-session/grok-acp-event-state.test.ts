import { expect, it } from 'vitest'
import { AcpSessionEventState } from './acp-session-event-state'
import type { NativeSessionEvent } from '../../shared/native-session-adapter-types'

it('keeps streamed history current without duplicating chunks or merging separate turns', () => {
  const events: NativeSessionEvent[] = []
  const state = new AcpSessionEventState({ agent: 'grok', sessionId: 'session' }, (event) =>
    events.push(event)
  )
  state.beginReplay()
  state.onSessionUpdate({
    update: { sessionUpdate: 'user_message', content: { type: 'text', text: 'Earlier question' } }
  })
  state.finishReplay()
  const first = state.startPrompt('first')
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Part ' } }
  })
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'two' } }
  })
  expect(state.replaySnapshot()).toHaveLength(2)
  expect(state.replaySnapshot().at(-1)).toMatchObject({
    id: 'first:assistant',
    turnId: 'first',
    blocks: [{ type: 'text', text: 'Part two' }]
  })
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message', content: { type: 'text', text: 'Full answer' } }
  })
  state.finishPrompt(first)
  const second = state.startPrompt('second')
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Next answer' } }
  })
  state.finishPrompt(second)
  expect(state.replaySnapshot().map((message) => message.blocks)).toEqual([
    [{ type: 'text', text: 'Earlier question' }],
    [{ type: 'text', text: 'Full answer' }],
    [{ type: 'text', text: 'Next answer' }]
  ])
  expect(state.replaySnapshot().at(-1)).toEqual(events.findLast((event) => event.message)?.message)
})

it('does not append late chunks after interruption and clears the snapshot on teardown', () => {
  const state = new AcpSessionEventState({ agent: 'grok', sessionId: 'session' }, () => {})
  const active = state.startPrompt('interrupted')
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Partial' } }
  })
  state.interruptPrompt(active)
  state.onSessionUpdate({
    update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Late' } }
  })
  expect(state.replaySnapshot().at(-1)?.blocks).toEqual([{ type: 'text', text: 'Partial' }])
  state.clear()
  expect(state.replaySnapshot()).toEqual([])
})
