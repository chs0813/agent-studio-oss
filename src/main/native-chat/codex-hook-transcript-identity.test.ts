import { expect, it } from 'vitest'
import type { NativeChatMessage } from '../../shared/native-chat-types'
import { codexReasoningSnapshots, codexStreamItem } from '../native-session/codex-stream-items'
import { decodeCodexTranscriptLine } from './transcript-line-decoders-codex'

const line = (record: Record<string, unknown>): string =>
  JSON.stringify({ timestamp: '2026-11-14T07:02:16.629Z', ...record })

const decode = (record: Record<string, unknown>): NativeChatMessage | null =>
  decodeCodexTranscriptLine(line(record), 'rollout.jsonl:1')

it('a live command row and its rollout record share one id and one shape', () => {
  const live = codexStreamItem(
    'item/completed',
    {
      item: {
        type: 'commandExecution',
        id: 'exec-c9d2',
        command: 'rtk read RTK.md',
        status: 'completed',
        exitCode: 0,
        aggregatedOutput: 'ok\n'
      }
    },
    'thread',
    'turn-1',
    new Map()
  )
  const recorded = decode({
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      turn_id: 'turn-1',
      item: {
        type: 'CommandExecution',
        id: 'exec-c9d2',
        command: ['/bin/zsh', '-lc', 'rtk read RTK.md'],
        status: 'completed',
        exit_code: 0,
        aggregated_output: 'ok\n'
      }
    }
  })
  expect(recorded).toMatchObject({ id: 'exec-c9d2', source: 'transcript', turnId: 'turn-1' })
  expect(recorded?.blocks).toEqual(live?.blocks)
  expect(live?.id).toBe(recorded?.id)
})

it('a recorded file change keeps the live change list shape', () => {
  const recorded = decode({
    type: 'event_msg',
    payload: {
      type: 'item_completed',
      turn_id: 'turn-1',
      item: {
        type: 'FileChange',
        id: 'exec-ddfd',
        status: 'completed',
        changes: { '/w/a.py': { type: 'update', unified_diff: '@@ -1 +1 @@' } }
      }
    }
  })
  expect(recorded?.blocks[0]).toMatchObject({
    type: 'tool-call',
    name: 'edit',
    input: [{ path: '/w/a.py', kind: { type: 'update' }, diff: '@@ -1 +1 @@' }]
  })
})

it('streamed reasoning parts use the provider item id the rollout records once', () => {
  const values = new Map<string, string>()
  const frame = (summaryIndex: number, delta: string) =>
    codexStreamItem(
      'item/reasoning/summaryTextDelta',
      { itemId: 'rs_1', summaryIndex, delta },
      'thread',
      'turn-1',
      values
    )
  frame(0, '**Plan**')
  const second = frame(1, '**Check**')
  const recorded = decode({
    type: 'response_item',
    payload: {
      type: 'reasoning',
      id: 'rs_1',
      summary: [
        { type: 'summary_text', text: '**Plan**' },
        { type: 'summary_text', text: '**Check**' }
      ]
    }
  })
  expect(second).toMatchObject({
    id: 'rs_1',
    blocks: [{ type: 'text', text: '**Plan**\n**Check**' }]
  })
  expect(recorded).toMatchObject({ id: 'rs_1', blocks: second?.blocks })
  expect(
    codexReasoningSnapshots(
      { item: { type: 'reasoning', id: 'rs_1', summary: ['**Plan**', '**Check**'] } },
      'turn-1'
    )
  ).toMatchObject([{ id: 'rs_1', blocks: second?.blocks }])
})
