import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { describe, expect, it, vi } from 'vitest'
import { NativeCliSessionAdapter } from './native-cli-session'
import type { NativeSessionSpawn } from './native-session-process'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import {
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'claude',
  managedAgentId: 'claude-member',
  sessionId: 'private-session',
  cwd: '/isolated-org5',
  model: 'agent-gateway-auto'
} as const

class ProtocolChild extends EventEmitter {
  stdin = new PassThrough()
  stdout = new PassThrough()
  stderr = new PassThrough()
  kill = vi.fn(() => true)
  frame(value: unknown) {
    this.stdout.write(`${JSON.stringify(value)}\n`)
  }
  finish(sessionId: string, id?: string, error = false) {
    this.frame({
      type: 'assistant',
      session_id: sessionId,
      message: { ...(id ? { id } : {}), content: [{ type: 'text', text: 'REPLY' }] }
    })
    this.frame({
      type: 'result',
      session_id: sessionId,
      subtype: error ? 'error_during_execution' : 'success',
      result: 'REPLY'
    })
    this.emit('exit', 0)
  }
}

function fixture() {
  const template = MANAGED_AGENT_ROLE_TEMPLATES[0]
  const snapshot: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    profiles: [
      {
        agentId: binding.managedAgentId,
        revision: 1,
        assignments: [],
        roleTemplate: {
          templateId: template.id,
          version: template.version,
          contentHash: template.contentHash
        },
        templateCustomization: 'ORG5-CLAUDE-INSTANCE-TOKEN'
      }
    ]
  }
  const children: ProtocolChild[] = []
  const record = vi.fn()
  const store = {
    getManagedAgentInstances: () => [
      { id: binding.managedAgentId, system: 'claude', providerSession: { id: binding.sessionId } }
    ],
    getManagedAgentDirectory: () => snapshot,
    recordManagedAgentTemplateApplication: record
  }
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => {
    const child = new ProtocolChild()
    children.push(child)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Byte-stream fixture implements the pipes and process lifecycle used by the native adapter.
    return child as never
  })
  const adapter = new NativeCliSessionAdapter('claude', {
    spawnProcess,
    resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
    recordRoleContext: (b, c, t) =>
      recordManagedAgentRoleContext(store, b, c, t, 'native-completed')
  })
  return { adapter, children, spawnProcess, record, snapshot, store }
}

describe('Claude uses the saved Agent template in either conversation', () => {
  it.each([true, false])(
    'records private and Room completion with real message IDs (receipt=%s)',
    async (receipt) => {
      const f = fixture()
      try {
        const local = await f.adapter.send(binding, 'PRIVATE REQUEST')
        const context = resolveManagedAgentRoleContext(f.store, binding)!
        expect(f.children[0].stdin.read()?.toString()).toContain(
          JSON.stringify(`PRIVATE REQUEST\n\n${context.text}`)
        )
        expect(f.record).not.toHaveBeenCalled()
        f.children[0].finish(binding.sessionId, 'private-provider-message')
        const room = { ...binding, sessionId: 'room-session' }
        const reply = receipt
          ? f.adapter.sendWithReceipt(room, 'ROOM REQUEST')
          : f.adapter.send(room, 'ROOM REQUEST')
        expect(f.children[1].stdin.read()?.toString()).toContain(
          JSON.stringify(`ROOM REQUEST\n\n${context.text}`)
        )
        f.children[1].finish(room.sessionId, 'room-provider-message')
        await expect(reply).resolves.toEqual({
          turnId: receipt
            ? 'room-provider-message'
            : expect.stringMatching(/^native-turn:room-session:/)
        })
        expect(f.record).toHaveBeenCalledTimes(2)
        for (const [index, sessionId] of [binding.sessionId, room.sessionId].entries()) {
          expect(f.record.mock.calls[index]).toEqual([
            binding.managedAgentId,
            expect.objectContaining({
              contextHash: context.contextHash,
              sessionId,
              evidence: 'native-completed',
              turnId: index === 0 ? 'private-provider-message' : 'room-provider-message'
            })
          ])
        }
        expect(local.turnId).not.toBe('private-provider-message')
        expect(f.store.getManagedAgentInstances()[0].providerSession.id).toBe(binding.sessionId)
      } finally {
        await f.adapter.close()
      }
    }
  )

  it.each(['provider-error', 'identity-error', 'missing-id', 'abort', 'close', 'unconfirmed'])(
    'does not record %s as a template completion',
    async (outcome) => {
      const f = fixture()
      const reply = f.adapter.sendWithReceipt(binding, 'REQUEST')
      const rejected = expect(reply).rejects.toThrow()
      const child = f.children[0]
      if (outcome === 'abort') {
        await f.adapter.abort(binding)
      } else if (outcome === 'close') {
        await f.adapter.close()
      } else if (outcome === 'unconfirmed') {
        child.emit('exit', 0)
      } else {
        child.finish(
          outcome === 'identity-error' ? 'wrong-session' : binding.sessionId,
          outcome === 'missing-id' ? undefined : 'real-message',
          outcome === 'provider-error'
        )
      }
      await rejected
      expect(f.record).not.toHaveBeenCalled()
      await f.adapter.close()
    }
  )

  it('rejects an invalid saved template before starting the provider', async () => {
    const f = fixture()
    f.snapshot.profiles[0].roleTemplate!.contentHash = '0'.repeat(64)
    await expect(f.adapter.send(binding, 'REQUEST')).rejects.toThrow('role_template_invalid')
    expect(f.spawnProcess).not.toHaveBeenCalled()
    await f.adapter.close()
  })

  it('applies an intentional Agent edit on the next turn without changing session/model', async () => {
    const f = fixture()
    await f.adapter.send(binding, 'FIRST')
    f.children[0].finish(binding.sessionId, 'first')
    f.snapshot.profiles[0].templateCustomization = 'USER EDITED CUSTOMIZATION'
    await f.adapter.send(binding, 'SECOND')
    expect(f.children[1].stdin.read()?.toString()).toContain('USER EDITED CUSTOMIZATION')
    f.children[1].finish(binding.sessionId, 'second')
    expect(f.record.mock.calls[0][1].contextHash).not.toBe(f.record.mock.calls[1][1].contextHash)
    expect(binding.model).toBe('agent-gateway-auto')
    await f.adapter.close()
  })

  it('preserves completed receipt success if recording fails', async () => {
    const f = fixture()
    f.record.mockImplementation(() => {
      throw new Error('disk_failure')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const reply = f.adapter.sendWithReceipt(binding, 'REQUEST')
      f.children[0].finish(binding.sessionId, 'actual-provider-message')
      await expect(reply).resolves.toEqual({ turnId: 'actual-provider-message' })
      expect(warn).toHaveBeenCalledOnce()
    } finally {
      warn.mockRestore()
      await f.adapter.close()
    }
  })

  it('keeps the template in stream-json attachment input and the existing send guard', async () => {
    const f = fixture()
    const guard = vi.fn()
    const sending = f.adapter.send(binding, 'FILE REQUEST', {
      beforeSend: guard,
      attachments: [{ kind: 'file', path: '/isolated-org5/readme.md', name: 'readme.md' }]
    })
    await sending
    const input = f.children[0].stdin.read()?.toString()
    expect(input).toContain('ORG5-CLAUDE-INSTANCE-TOKEN')
    expect(input).toContain('FILE REQUEST')
    expect(input).toContain('/isolated-org5/readme.md')
    expect(guard).toHaveBeenCalledTimes(2)
    await f.adapter.close()
  })
})
