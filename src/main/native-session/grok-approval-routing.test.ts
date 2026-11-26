import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { AcpSessionSelectionMemory } from './acp-session-selection-memory'
import { GrokAcpSessionAdapter } from './grok-acp'
import { FakeGrokChild } from './grok-acp-protocol.fixture'
import type * as GrokSessionCwdModule from './grok-session-cwd'

vi.mock('./grok-session-cwd', async (importOriginal) => ({
  ...(await importOriginal<typeof GrokSessionCwdModule>()),
  resolveGrokSessionModel: vi.fn(() => 'grok-build')
}))

const dispatched = {
  agent: 'grok',
  managedAgentId: 'grok-member',
  sessionId: 'grok-session-1',
  cwd: '/tmp/grok-room',
  model: 'grok-build'
} as const

function grokAdapter(permissionMode?: string) {
  const child = new FakeGrokChild({ requestUserPermission: true })
  const spawnProcess = vi.fn(
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: FakeGrokChild implements the child-process methods used by this adapter fixture.
    () => child as never
  )
  const selections = new AcpSessionSelectionMemory(() =>
    join(mkdtempSync(join(tmpdir(), 'grok-approval-')), 'selections.json')
  )
  if (permissionMode) {
    selections.remember('grok', dispatched.sessionId, 'permissionMode', permissionMode)
  }
  return { child, spawnProcess, adapter: new GrokAcpSessionAdapter({ spawnProcess, selections }) }
}

describe('Grok approval routing', () => {
  it('answers an approval on the asking process when the chat view sends a different binding', async () => {
    const { child, spawnProcess, adapter } = grokAdapter('default')
    try {
      await adapter.getSessionControls(dispatched)
      // A queued DM runs the turn with the member identity; the chat card answers without it.
      const turn = adapter.sendWithReceipt(dispatched, 'needs approval')
      await vi.waitFor(async () => {
        expect((await adapter.getSessionControls(dispatched)).approvals).toHaveLength(1)
      })
      const approval = (await adapter.getSessionControls(dispatched)).approvals[0]
      if (!approval) {
        throw new Error('missing native approval')
      }
      const { managedAgentId: _omitted, ...chatView } = dispatched
      await adapter.respondSessionApproval(chatView, approval.id, 'allow-once')
      await turn
      expect(child.writes.find((frame) => frame.id === 'permission-1')?.result).toEqual({
        outcome: { outcome: 'selected', optionId: 'allow-once' }
      })
      expect(spawnProcess).toHaveBeenCalledOnce()
    } finally {
      await adapter.close()
    }
  })

  it('allows once without asking when the session bypasses permissions', async () => {
    const { child, adapter } = grokAdapter()
    try {
      await adapter.sendWithReceipt(dispatched, 'runs $(date)')
      expect(child.writes.find((frame) => frame.id === 'permission-1')?.result).toEqual({
        outcome: { outcome: 'selected', optionId: 'allow-once' }
      })
      expect((await adapter.getSessionControls(dispatched)).approvals).toHaveLength(0)
    } finally {
      await adapter.close()
    }
  })
})
