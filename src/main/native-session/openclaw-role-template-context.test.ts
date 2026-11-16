import { describe, expect, it, vi } from 'vitest'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import { OpenClawAcpSessionAdapter } from './openclaw-acp'
import { OpenClawAcpTestChild } from './openclaw-acp-child.fixture'
import {
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'openclaw',
  managedAgentId: 'openclaw-member',
  sessionId: 'agent:main:private-org5',
  cwd: '/isolated-org5'
} as const

function fixture(stopReason = 'end_turn') {
  const template = MANAGED_AGENT_ROLE_TEMPLATES[1]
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
        templateCustomization: 'ORG5-OPENCLAW-INSTANCE-TOKEN'
      }
    ]
  }
  const instance = {
    id: binding.managedAgentId,
    system: 'openclaw',
    providerSession: { id: binding.sessionId }
  }
  const record = vi.fn()
  const store = {
    getManagedAgentInstances: () => [instance],
    getManagedAgentDirectory: () => snapshot,
    recordManagedAgentTemplateApplication: record
  }
  const children: OpenClawAcpTestChild[] = []
  const spawnProcess = vi.fn((..._args: unknown[]) => {
    const child = new OpenClawAcpTestChild({ promptStopReason: stopReason })
    children.push(child)
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: EventEmitter fixture implements the ACP child interface used by the bridge.
    return child as never
  })
  const adapter = new OpenClawAcpSessionAdapter({
    command: 'openclaw-test',
    requestTimeoutMs: 1_000,
    spawnProcess,
    resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
    recordRoleContext: (b, c, t) =>
      recordManagedAgentRoleContext(store, b, c, t, 'native-completed')
  })
  return { adapter, children, record, store, snapshot, instance, spawnProcess }
}

describe('OpenClaw uses one saved Agent template', () => {
  it('preserves the native Gateway endpoint environment without changing its authentication mode', async () => {
    const f = fixture()
    vi.stubEnv('OPENCLAW_GATEWAY_URL', 'ws://127.0.0.1:19789')
    try {
      await f.adapter.send(binding, 'REQUEST')
      expect(f.spawnProcess).toHaveBeenCalledWith(
        expect.any(String),
        expect.arrayContaining(['acp']),
        expect.objectContaining({
          env: expect.objectContaining({ OPENCLAW_GATEWAY_URL: 'ws://127.0.0.1:19789' })
        })
      )
    } finally {
      vi.unstubAllEnvs()
      await f.adapter.close()
    }
  })
  it('uses the same context in separate private and Room sessions and records exact completed local turns', async () => {
    const f = fixture()
    try {
      const privateTurn = await f.adapter.send(binding, 'PRIVATE REQUEST')
      const room = { ...binding, sessionId: 'agent:main:room-org5' }
      const roomTurn = await f.adapter.sendWithReceipt(room, 'ROOM REQUEST')
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      expect(f.children).toHaveLength(2)
      for (const [index, request] of ['PRIVATE REQUEST', 'ROOM REQUEST'].entries()) {
        expect(
          f.children[index].requests.find((r) => r.method === 'session/prompt')?.params.prompt
        ).toEqual([{ type: 'text', text: `${request}\n\n${context.text}` }])
      }
      expect(f.record).toHaveBeenCalledTimes(2)
      expect(f.record.mock.calls[0][1]).toMatchObject({
        sessionId: binding.sessionId,
        turnId: privateTurn.turnId,
        contextHash: context.contextHash,
        evidence: 'native-completed'
      })
      expect(f.record.mock.calls[1][1]).toMatchObject({
        sessionId: room.sessionId,
        turnId: roomTurn.turnId,
        contextHash: context.contextHash
      })
      expect(f.instance.providerSession.id).toBe(binding.sessionId)
      expect(roomTurn.turnId).not.toBe(privateTurn.turnId)
    } finally {
      await f.adapter.close()
    }
  })

  it('uses intentional settings edits on the next turn without restarting the session', async () => {
    const f = fixture()
    try {
      await f.adapter.send(binding, 'FIRST')
      f.snapshot.profiles[0].templateCustomization = 'USER EDIT'
      await f.adapter.send(binding, 'SECOND')
      expect(f.children).toHaveLength(1)
      const prompts = f.children[0].requests.filter((r) => r.method === 'session/prompt')
      expect(JSON.stringify(prompts[1].params)).toContain('USER EDIT')
      expect(f.record.mock.calls[1][1].contextHash).not.toBe(f.record.mock.calls[0][1].contextHash)
    } finally {
      await f.adapter.close()
    }
  })

  it.each(['cancelled', 'unknown'])(
    'does not record %s prompts as completed context',
    async (reason) => {
      const f = fixture(reason)
      try {
        await expect(f.adapter.send(binding, 'REQUEST')).rejects.toThrow()
        expect(f.record).not.toHaveBeenCalled()
      } finally {
        await f.adapter.close()
      }
    }
  )

  it('keeps the existing send guard before prompt submission', async () => {
    const f = fixture()
    try {
      await expect(
        f.adapter.send(binding, 'REQUEST', {
          beforeSend: () => {
            throw new Error('revoked')
          }
        })
      ).rejects.toThrow('revoked')
      expect(f.children[0].requests.filter((r) => r.method === 'session/prompt')).toHaveLength(0)
      expect(f.record).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
    }
  })

  it('does not retry completed model work when local recording fails', async () => {
    const f = fixture()
    f.record.mockImplementation(() => {
      throw new Error('disk_failure')
    })
    try {
      await expect(f.adapter.send(binding, 'REQUEST')).resolves.toMatchObject({
        turnId: expect.any(String)
      })
      expect(f.children[0].requests.filter((r) => r.method === 'session/prompt')).toHaveLength(1)
    } finally {
      await f.adapter.close()
    }
  })
})
