import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { readNativeChatTranscript } from './transcript-reader'

function message(id: string, phase = 'final_answer') {
  return {
    type: 'response_item',
    payload: {
      type: 'message',
      id,
      role: 'assistant',
      phase,
      content: [{ type: 'output_text', text: '{"artifactPaths":["result.json","draft.md"]}' }]
    }
  }
}

function event(type: string, turnId?: string) {
  return { type: 'event_msg', payload: { type, turn_id: turnId } }
}

async function read(records: unknown[]) {
  const root = await mkdtemp(join(tmpdir(), 'studio-codex-turn-history-'))
  try {
    const filePath = join(root, 'rollout.jsonl')
    await writeFile(filePath, records.map((row) => JSON.stringify(row)).join('\n'))
    const result = await readNativeChatTranscript('codex', 'session', { filePath })
    if ('error' in result) {
      throw new Error(result.error)
    }
    return result.messages
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

describe('durable Codex native turn membership', () => {
  it('recovers the exact receipt turn across multiple completed turns without leaking boundaries', async () => {
    const messages = await read([
      message('legacy'),
      event('task_started', 'receipt-turn-1'),
      { type: 'turn_context', payload: { turn_id: 'receipt-turn-1' } },
      message('progress', 'commentary'),
      message('first-result'),
      event('task_complete', 'receipt-turn-1'),
      message('outside'),
      event('task_started', 'receipt-turn-2'),
      message('second-result'),
      event('turn_aborted', 'receipt-turn-2'),
      message('after-abort')
    ])
    expect(
      messages
        .filter(({ role }) => role === 'assistant')
        .map(({ id, turnId, phase }) => ({ id, turnId, phase }))
    ).toEqual([
      { id: 'legacy', turnId: undefined, phase: 'final_answer' },
      { id: 'progress', turnId: 'receipt-turn-1', phase: 'commentary' },
      { id: 'first-result', turnId: 'receipt-turn-1', phase: 'final_answer' },
      { id: 'outside', turnId: undefined, phase: 'final_answer' },
      { id: 'second-result', turnId: 'receipt-turn-2', phase: 'final_answer' },
      { id: 'after-abort', turnId: undefined, phase: 'final_answer' }
    ])
  })

  it('uses explicit context or canonical item identity and refuses a missing native boundary ID', async () => {
    const messages = await read([
      { type: 'turn_context', payload: { turn_id: 'context-turn' } },
      message('context-result'),
      event('task_started'),
      message('unverifiable'),
      {
        type: 'event_msg',
        payload: {
          type: 'item_completed',
          turn_id: 'canonical-turn',
          item: {
            type: 'AgentMessage',
            id: 'canonical-result',
            content: [{ type: 'Text', text: 'done' }]
          }
        }
      },
      { type: 'session_meta', payload: { id: 'next-session' } },
      message('new-session')
    ])
    expect(messages.map(({ id, turnId }) => ({ id, turnId }))).toEqual([
      { id: 'context-result', turnId: 'context-turn' },
      { id: 'unverifiable', turnId: undefined },
      { id: 'canonical-result', turnId: 'canonical-turn' },
      { id: 'new-session', turnId: undefined }
    ])
  })
})
