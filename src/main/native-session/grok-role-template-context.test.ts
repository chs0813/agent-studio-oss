import { describe, expect, it, vi } from 'vitest'
import { GrokAcpSessionAdapter } from './grok-acp'
import { CodexToolProtocolPeer } from './codex-tool-protocol.fixture'
import type { NativeSessionSpawn } from './native-session-process'
import {
  MANAGED_AGENT_ROLE_TEMPLATES,
  managedAgentRoleTemplateRuntimeSupports
} from '../../shared/managed-agent-role-template-catalog'
import {
  emptyDirectoryGovernance,
  type ManagedAgentDirectorySnapshot
} from '../../shared/managed-agent-directory-types'
import {
  resolveManagedAgentRoleContext,
  recordManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'grok',
  managedAgentId: 'grok-member',
  sessionId: 'grok-session',
  cwd: '/isolated-org5',
  model: 'agent-gateway-auto'
} as const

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
        templateCustomization: 'ORG5-INSTANCE-TOKEN'
      }
    ]
  }
  const peer = new CodexToolProtocolPeer()
  let promptFailure = false
  let holdPrompt = false
  let releasePrompt: (() => void) | null = null
  peer.onRequest = (frame) => {
    if (!frame.method) {
      return false
    }
    const respond = () => {
      if (frame.method === 'session/prompt') {
        if (promptFailure) {
          peer.stdout.emit(
            'data',
            `${JSON.stringify({ id: frame.id, error: { message: 'provider_failed' } })}\n`
          )
          return
        }
        peer.emitFrame({
          method: 'session/update',
          params: {
            sessionId: binding.sessionId,
            update: {
              sessionUpdate: 'agent_message_chunk',
              content: { type: 'text', text: 'template reply' }
            }
          }
        })
      }
      peer.emitFrame({
        id: frame.id,
        result: frame.method === 'initialize' ? { protocolVersion: 1 } : { stopReason: 'end_turn' }
      })
    }
    if (frame.method === 'session/prompt' && holdPrompt) {
      releasePrompt = respond
    } else {
      queueMicrotask(respond)
    }
    return true
  }
  const record = vi.fn()
  const store = {
    getManagedAgentInstances: () => [
      { id: binding.managedAgentId, system: 'grok', providerSession: { id: binding.sessionId } }
    ],
    getManagedAgentDirectory: () => snapshot,
    recordManagedAgentTemplateApplication: record
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: Existing byte-level JSON-RPC peer implements the pipes and lifecycle consumed by ACP.
  const spawnProcess = vi.fn<NativeSessionSpawn>(() => peer as never)
  const adapter = new GrokAcpSessionAdapter({
    spawnProcess,
    resolveSessionModel: () => binding.model,
    resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
    recordRoleContext: (b, c, t) =>
      recordManagedAgentRoleContext(store, b, c, t, 'native-completed')
  })
  return {
    peer,
    snapshot,
    record,
    adapter,
    spawnProcess,
    store,
    holdPrompt: () => {
      holdPrompt = true
    },
    releasePrompt: () => releasePrompt?.(),
    failPrompt: () => {
      promptFailure = true
    }
  }
}

describe('ORG5 Grok native per-turn instance context', () => {
  it('shares the Agent template with its dedicated Room session without channel-specific role setup', async () => {
    const f = fixture()
    const roomBinding = { ...binding, sessionId: 'dedicated-room-session' }
    const beforeSend = vi.fn()
    try {
      await f.adapter.resume(roomBinding, {
        namespaceKey: 'isolated-room',
        definitions: [],
        execute: vi.fn()
      })
      await expect(
        f.adapter.sendWithReceipt(roomBinding, 'ROOM ORIGINAL', { beforeSend })
      ).resolves.toHaveProperty('turnId')
      expect(beforeSend).toHaveBeenCalledOnce()
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      expect(f.peer.writes.find((w) => w.method === 'session/prompt')?.params?.prompt).toEqual([
        {
          type: 'text',
          text: expect.stringContaining('ROOM ORIGINAL\n\nStudio session working directory:')
        }
      ])
      expect(f.peer.writes.find((w) => w.method === 'session/prompt')?.params?.prompt).toEqual([
        { type: 'text', text: expect.stringContaining(context.text) }
      ])
      expect(f.record).toHaveBeenCalledWith(
        binding.managedAgentId,
        expect.objectContaining({
          sessionId: roomBinding.sessionId,
          contextHash: context.contextHash,
          evidence: 'native-completed'
        })
      )
      expect(f.store.getManagedAgentInstances()[0].providerSession.id).toBe(binding.sessionId)
      expect(f.snapshot.profiles[0].roleTemplate).toBeDefined()
    } finally {
      await f.adapter.close()
    }
  })
  it.each([false, true])(
    'does not record pending or interrupted context (abort=%s)',
    async (abort) => {
      const f = fixture()
      f.holdPrompt()
      try {
        const sending = f.adapter.send(binding, 'request')
        await vi.waitFor(() =>
          expect(f.peer.writes.some((w) => w.method === 'session/prompt')).toBe(true)
        )
        expect(f.record).not.toHaveBeenCalled()
        if (abort) {
          await f.adapter.abort(binding)
        }
        f.releasePrompt()
        await sending
        expect(f.record).toHaveBeenCalledTimes(abort ? 0 : 1)
      } finally {
        await f.adapter.close()
      }
    }
  )
  it('requires per-system runtime advertisement instead of trusting a Codex-only host', () => {
    const oldHost = { roleTemplateApplicationMode: 'codex-native-per-turn-context' }
    expect(managedAgentRoleTemplateRuntimeSupports(oldHost, 'codex')).toBe(true)
    expect(managedAgentRoleTemplateRuntimeSupports(oldHost, 'grok')).toBe(false)
    expect(
      managedAgentRoleTemplateRuntimeSupports(
        { ...oldHost, roleTemplateSystems: ['codex', 'grok'] },
        'grok'
      )
    ).toBe(true)
    expect(
      managedAgentRoleTemplateRuntimeSupports({ roleTemplateSystems: ['openclaw'] }, 'openclaw')
    ).toBe(true)
    expect(managedAgentRoleTemplateRuntimeSupports(oldHost, 'openclaw')).toBe(false)
    expect(
      managedAgentRoleTemplateRuntimeSupports({ roleTemplateSystems: ['opencode'] }, 'opencode')
    ).toBe(true)
    expect(managedAgentRoleTemplateRuntimeSupports(oldHost, 'opencode')).toBe(false)
    expect(managedAgentRoleTemplateRuntimeSupports(oldHost, 'hermes')).toBe(false)
    expect(
      managedAgentRoleTemplateRuntimeSupports({ roleTemplateSystems: ['hermes'] }, 'hermes')
    ).toBe(true)
  })
  it('sends context through real ACP encoding and records only completed native correlation', async () => {
    const f = fixture()
    try {
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      const result = await f.adapter.sendWithReceipt(binding, 'ORIGINAL REQUEST', {
        beforeSend: vi.fn(),
        attachments: [{ kind: 'file', path: '/isolated-org5/a.md', name: 'a.md' }]
      })
      expect(f.peer.writes.find((w) => w.method === 'session/prompt')?.params).toMatchObject({
        prompt: [
          { text: expect.stringContaining('Studio session working directory: "/isolated-org5"') }
        ]
      })
      expect(f.peer.writes.find((w) => w.method === 'session/prompt')?.params).toEqual({
        sessionId: binding.sessionId,
        prompt: [
          {
            type: 'text',
            text: expect.stringContaining('ORIGINAL REQUEST\n\nStudio session working directory:')
          }
        ]
      })
      expect(f.peer.writes.find((w) => w.method === 'session/prompt')?.params).toMatchObject({
        prompt: [
          {
            text: expect.stringContaining('[Local file: a.md] /isolated-org5/a.md')
          }
        ]
      })
      expect(f.record).toHaveBeenCalledWith(
        binding.managedAgentId,
        expect.objectContaining({
          ...context.template,
          contextHash: context.contextHash,
          sessionId: binding.sessionId,
          turnId: result.turnId,
          evidence: 'native-completed'
        })
      )
      expect(result.turnId).toMatch(/^grok-acp:/)
      expect(f.spawnProcess.mock.calls[0][1]).toContain('agent-gateway-auto')
    } finally {
      await f.adapter.close()
    }
  })
  it('re-resolves update and rollback, keeps model/session and customization, and sends a tier mismatch on the native model', async () => {
    const f = fixture()
    try {
      for (const t of [MANAGED_AGENT_ROLE_TEMPLATES[1], MANAGED_AGENT_ROLE_TEMPLATES[0]]) {
        f.snapshot.profiles[0].roleTemplate = {
          templateId: t.id,
          version: t.version,
          contentHash: t.contentHash
        }
        await f.adapter.send(binding, 'request')
      }
      expect(f.record.mock.calls.map(([, a]) => a.version)).toEqual(['1.1.0', '1.0.0'])
      expect(f.snapshot.profiles[0].templateCustomization).toBe('ORG5-INSTANCE-TOKEN')
      expect(f.spawnProcess).toHaveBeenCalledTimes(1)
      await expect(
        f.adapter.send({ ...binding, model: 'different-model' }, 'request')
      ).resolves.toBeUndefined()
      expect(f.peer.writes.filter((w) => w.method === 'session/prompt')).toHaveLength(3)
    } finally {
      await f.adapter.close()
    }
  })
  it('refuses corrupt context before spawn and leaves failed or unrecorded native prompts honest', async () => {
    const f = fixture()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      f.snapshot.profiles[0].roleTemplate!.contentHash = '0'.repeat(64)
      await expect(f.adapter.send(binding, 'request')).rejects.toThrow('role_template_invalid')
      expect(f.spawnProcess).not.toHaveBeenCalled()
      f.snapshot.profiles[0].roleTemplate!.contentHash = MANAGED_AGENT_ROLE_TEMPLATES[0].contentHash
      f.record.mockImplementationOnce(() => {
        throw new Error('disk_failure')
      })
      await expect(f.adapter.sendWithReceipt(binding, 'accepted')).resolves.toHaveProperty('turnId')
      expect(error).toHaveBeenCalled()
      f.record.mockClear()
      f.failPrompt()
      await expect(f.adapter.sendWithReceipt(binding, 'failed')).rejects.toThrow('provider_failed')
      expect(f.record).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
      error.mockRestore()
    }
  })
})
