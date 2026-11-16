import { codexDurableTurnReply } from './codex-durable-turn'
import { describe, expect, it, vi } from 'vitest'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CodexAppServerAdapter } from './codex-app-server'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

const binding: NativeSessionBinding = {
  agent: 'codex',
  sessionId: 'original-thread',
  cwd: '/workspace'
}
const turn = {
  id: 'original-turn',
  status: 'completed',
  items: [
    { type: 'userMessage', content: [{ type: 'text', text: 'original request' }] },
    { type: 'agentMessage', phase: 'commentary', text: 'still checking' },
    { type: 'agentMessage', phase: 'final_answer', text: 'verified result' }
  ]
}
class Reader extends CodexAppServerAdapter {
  response: unknown = { thread: { id: binding.sessionId, cwd: binding.cwd, turns: [turn] } }
  calls = vi.fn()
  protected override async ensureConnected() {}
  protected override async request(method: string, params: Record<string, unknown>) {
    this.calls(method, params)
    return method === 'thread/turns/list' ? { data: fixtureTurns(this.response) } : this.response
  }
}
function fixtureTurns(response: unknown): unknown[] {
  if (typeof response !== 'object' || response === null || !('thread' in response)) {
    return []
  }
  const thread = response.thread
  if (typeof thread !== 'object' || thread === null || !('turns' in thread)) {
    return []
  }
  return Array.isArray(thread.turns) ? thread.turns : []
}

describe('Codex exact durable turn proof', () => {
  it('accepts a canonical workspace alias but rejects different or unresolved directories', async () => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'studio-codex-workspace-proof-')))
    try {
      const workspace = join(root, 'work')
      const alias = join(root, 'alias')
      const other = join(root, 'other')
      mkdirSync(workspace)
      mkdirSync(other)
      symlinkSync(workspace, alias, process.platform === 'win32' ? 'junction' : 'dir')
      const reader = new Reader()
      reader.response = { thread: { id: binding.sessionId, cwd: workspace, turns: [turn] } }
      expect(
        await reader.verifyDurableTurn({ ...binding, cwd: alias }, turn.id, 'original request')
      ).toEqual({ reply: 'verified result' })
      expect(
        await reader.verifyDurableTurn({ ...binding, cwd: other }, turn.id, 'original request')
      ).toBeNull()
      expect(
        await reader.verifyDurableTurn(
          { ...binding, cwd: join(root, 'missing') },
          turn.id,
          'original request'
        )
      ).toBeNull()
      expect(
        reader.calls.mock.calls.every(([method]) =>
          ['thread/read', 'thread/turns/list'].includes(method)
        )
      ).toBe(true)
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })

  it('reads the original completed turn without resuming or submitting a prompt', async () => {
    const reader = new Reader()
    expect(await reader.verifyDurableTurn(binding, turn.id, 'original request')).toEqual({
      reply: 'verified result'
    })
    expect(reader.calls.mock.calls).toEqual([
      ['thread/read', { threadId: binding.sessionId, includeTurns: false }],
      [
        'thread/turns/list',
        { threadId: binding.sessionId, limit: 8, sortDirection: 'desc', itemsView: 'full' }
      ]
    ])
  })

  it.each([
    ['another thread', { thread: { id: 'other', cwd: binding.cwd, turns: [turn] } }],
    ['another workspace', { thread: { id: binding.sessionId, cwd: '/other', turns: [turn] } }],
    [
      'working turn',
      {
        thread: {
          id: binding.sessionId,
          cwd: binding.cwd,
          turns: [{ ...turn, status: 'inProgress' }]
        }
      }
    ],
    [
      'interrupted turn',
      {
        thread: {
          id: binding.sessionId,
          cwd: binding.cwd,
          turns: [{ ...turn, status: 'interrupted' }]
        }
      }
    ],
    [
      'wrong turn',
      { thread: { id: binding.sessionId, cwd: binding.cwd, turns: [{ ...turn, id: 'other' }] } }
    ],
    [
      'duplicate turn',
      { thread: { id: binding.sessionId, cwd: binding.cwd, turns: [turn, turn] } }
    ],
    [
      'wrong input',
      {
        thread: {
          id: binding.sessionId,
          cwd: binding.cwd,
          turns: [
            {
              ...turn,
              items: [
                { type: 'userMessage', content: [{ type: 'text', text: 'other' }] },
                turn.items[2]
              ]
            }
          ]
        }
      }
    ],
    [
      'no final answer',
      {
        thread: {
          id: binding.sessionId,
          cwd: binding.cwd,
          turns: [{ ...turn, items: turn.items.slice(0, 2) }]
        }
      }
    ]
  ])('does not certify %s', async (_name, response) => {
    const reader = new Reader()
    reader.response = response
    expect(await reader.verifyDurableTurn(binding, turn.id, 'original request')).toBeNull()
  })

  it('uses the same role context applied by native send', async () => {
    const reader = new Reader({
      resolveRoleContext: () => ({ agentId: 'agent', contextHash: 'context', text: 'ROLE' })
    })
    reader.response = {
      thread: {
        id: binding.sessionId,
        cwd: binding.cwd,
        turns: [
          {
            ...turn,
            items: [
              {
                type: 'userMessage',
                content: [{ type: 'text', text: 'ROLE\n\noriginal request' }]
              },
              turn.items[2]
            ]
          }
        ]
      }
    }
    expect(await reader.verifyDurableTurn(binding, turn.id, 'original request')).toEqual({
      reply: 'verified result'
    })
  })
})

it('retains the exact provider final id for queue-owned private replies', () => {
  expect(
    codexDurableTurnReply(
      {
        thread: {
          id: binding.sessionId,
          cwd: binding.cwd,
          turns: [
            {
              ...turn,
              items: [...turn.items.slice(0, 2), { ...turn.items[2], id: 'provider-final' }]
            }
          ]
        }
      },
      binding,
      turn.id,
      'original request'
    )
  ).toEqual({ reply: 'verified result', messageId: 'provider-final' })
})
