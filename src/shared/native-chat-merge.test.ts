import { describe, expect, it } from 'vitest'
import type { NativeChatMessage } from './native-chat-types'
import {
  applyAppend,
  createNativeChatMerger,
  mergeNativeChatMessages,
  replaceList
} from './native-chat-merge'

function text(
  id: string,
  body: string,
  source: NativeChatMessage['source'] = 'transcript'
): NativeChatMessage {
  return { id, role: 'assistant', blocks: [{ type: 'text', text: body }], timestamp: 0, source }
}

function tool(id: string, callId: string): NativeChatMessage {
  return {
    id,
    role: 'assistant',
    blocks: [{ type: 'tool-call', callId, name: 'Bash', input: {} }],
    timestamp: 0,
    source: 'transcript'
  }
}

const rows = (list: NativeChatMessage[]) =>
  list.map((m) => `${m.id}|${m.blocks.map((b) => (b.type === 'text' ? b.text : b.type)).join(',')}`)

describe('native chat merge: split transcript rows', () => {
  it('keeps mid-turn narration when the tool row of the same provider message arrives live', () => {
    const merger = createNativeChatMerger()
    applyAppend(merger, [text('msg_X', '正在更新任务总表…')])
    const out = applyAppend(merger, [tool('msg_X', 'c1')])
    expect(rows(out)).toEqual(['msg_X|正在更新任务总表…', 'msg_X#1|tool-call'])
  })

  it('keeps every part when several tool calls share one provider id', () => {
    const out = mergeNativeChatMessages(
      [text('msg_X', 'a')],
      [tool('msg_X', 'c1'), tool('msg_X', 'c2')]
    )
    expect(rows(out)).toEqual(['msg_X|a', 'msg_X#1|tool-call', 'msg_X#2|tool-call'])
  })

  it('updates the matching part on re-emission instead of adding a copy', () => {
    const merger = createNativeChatMerger()
    applyAppend(merger, [text('msg_X', 'a'), tool('msg_X', 'c1')])
    const out = applyAppend(merger, [tool('msg_X', 'c1'), text('msg_X', 'a')])
    expect(rows(out)).toEqual(['msg_X|a', 'msg_X#1|tool-call'])
  })

  it('does not duplicate a row that a full read already holds under the same id', () => {
    const merger = createNativeChatMerger()
    // A full read returns Claude's split rows with the raw shared id.
    replaceList(merger, [text('msg_X', 'a'), tool('msg_X', 'c1')])
    const out = applyAppend(merger, [text('msg_X', 'a')])
    expect(rows(out)).toEqual(['msg_X|a', 'msg_X|tool-call'])
  })

  it('treats growing text under one id as the same row', () => {
    const out = mergeNativeChatMessages([text('m', 'hel')], [text('m', 'hello')])
    expect(rows(out)).toEqual(['m|hello'])
  })

  it('still replaces a lower-priority live row with the transcript row', () => {
    const out = mergeNativeChatMessages([text('m', 'draft', 'hook')], [text('m', 'final')])
    expect(rows(out)).toEqual(['m|final'])
    expect(out[0]!.source).toBe('transcript')
  })

  it('ignores a lower-priority row for an id the transcript already owns', () => {
    const out = mergeNativeChatMessages([text('m', 'final')], [text('m', 'other', 'hook')])
    expect(rows(out)).toEqual(['m|final'])
  })
})

describe('native chat merge: bounded window', () => {
  const prompt = (id: string): NativeChatMessage => ({ ...text(id, id), role: 'user' })

  it('cuts back to the prompt that opens the turn the window would split', () => {
    const list = [
      prompt('p1'),
      text('a1', 'a1'),
      prompt('p2'),
      text('s1', 's1'),
      text('s2', 's2'),
      text('s3', 's3')
    ]
    expect(
      rows(applyAppend(createNativeChatMerger(), list, 3)).map((row) => row.split('|')[0])
    ).toEqual(['p2', 's1', 's2', 's3'])
  })

  it('keeps the plain tail cut when no prompt precedes it', () => {
    const list = [text('s1', 's1'), text('s2', 's2'), text('s3', 's3')]
    expect(applyAppend(createNativeChatMerger(), list, 2).map((row) => row.id)).toEqual([
      's2',
      's3'
    ])
  })
})
