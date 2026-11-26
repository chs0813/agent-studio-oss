import { describe, expect, it, vi } from 'vitest'
import { CodexAppServerAdapter } from './codex-app-server'
import { CodexToolProtocolPeer } from './codex-tool-protocol.fixture'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentRoleTemplateApplication } from '../../shared/managed-agent-role-template-types'
import {
  recordManagedAgentRoleContext,
  resolveManagedAgentRoleContext
} from './managed-agent-role-context'

const binding = {
  agent: 'codex',
  managedAgentId: 'a',
  sessionId: 'thread-a',
  model: 'existing-model',
  effort: 'low',
  cwd: '/isolated-org4'
} as const

function fixture() {
  const template = MANAGED_AGENT_ROLE_TEMPLATES[0]
  const snapshot: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [],
    profiles: [
      {
        agentId: 'a',
        revision: 1,
        assignments: [],
        roleTemplate: {
          templateId: template.id,
          version: template.version,
          contentHash: template.contentHash
        },
        templateCustomization: 'ORG4-CUSTOM-CONTEXT'
      }
    ]
  }
  const peer = new CodexToolProtocolPeer()
  const record = vi.fn<(id: string, application: ManagedAgentRoleTemplateApplication) => void>()
  const store = {
    getManagedAgentInstances: () => [
      { id: 'a', system: 'codex', providerSession: { id: 'thread-a' } }
    ],
    getManagedAgentDirectory: () => snapshot,
    recordManagedAgentTemplateApplication: record
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: The existing protocol peer implements the pipes and lifecycle consumed by this connection.
  const spawnProcess = vi.fn(() => peer as never)
  const adapter = new CodexAppServerAdapter({
    spawnProcess,
    resolveRoleContext: (b) => resolveManagedAgentRoleContext(store, b),
    recordRoleContext: (b, c, t) => recordManagedAgentRoleContext(store, b, c, t)
  })
  return { template, snapshot, peer, record, adapter, spawnProcess, store }
}

describe('Codex role template actual turn wire boundary', () => {
  it('verifies an exact historical role-first receipt without sending or accepting another request', async () => {
    const f = fixture()
    const context = resolveManagedAgentRoleContext(f.store, binding)!
    f.peer.onRequest = (frame) => {
      if (frame.method !== 'thread/read' && frame.method !== 'thread/turns/list') {
        return false
      }
      const turns = [
        {
          id: 'old-turn',
          status: 'completed',
          items: [
            {
              type: 'userMessage',
              content: [
                {
                  type: 'text',
                  text: `${context.text.replace(/\nEnd of role context\.$/, '\nEnd of role context. The actual user request follows.')}\n\nOLD REQUEST`
                }
              ]
            },
            { type: 'agentMessage', phase: 'final_answer', text: 'OLD ANSWER' }
          ]
        }
      ]
      const thread = { id: binding.sessionId, cwd: binding.cwd, turns }
      queueMicrotask(() =>
        f.peer.emitFrame({
          id: frame.id,
          result: frame.method === 'thread/read' ? { thread } : { data: turns }
        })
      )
      return true
    }
    try {
      await expect(
        f.adapter.verifyDurableTurn(binding, 'old-turn', 'OLD REQUEST')
      ).resolves.toEqual({ reply: 'OLD ANSWER' })
      await expect(
        f.adapter.verifyDurableTurn(binding, 'old-turn', 'DIFFERENT REQUEST')
      ).resolves.toBeNull()
      expect(f.peer.writes.some((frame) => frame.method === 'turn/start')).toBe(false)
      expect(f.record).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
    }
  })
  it('sends manual duties without a selected template or a fake template application', async () => {
    const f = fixture()
    f.snapshot.profiles[0].roleTemplate = null
    f.snapshot.profiles[0].assignments = [
      {
        projectId: null,
        roleIds: ['studio-role-reviewer'],
        responsibilities: 'Check concrete delivery evidence.'
      }
    ]
    try {
      await f.adapter.resume(binding, { definitions: [], execute: vi.fn() })
      await f.adapter.send(binding, 'Review this delivery.')
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      expect(context.text).toContain('Role: 审核')
      expect(context.text).toContain('Check concrete delivery evidence.')
      expect(f.peer.writes.find((w) => w.method === 'turn/start')?.params?.input).toEqual([
        { type: 'text', text: `Review this delivery.\n\n${context.text}`, text_elements: [] }
      ])
      expect(f.record).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
    }
  })

  it('uses the same Agent template in a dedicated Room thread without channel-specific role setup', async () => {
    const f = fixture()
    const roomBinding = { ...binding, sessionId: 'room-thread' }
    const beforeSend = vi.fn()
    try {
      await f.adapter.resume(roomBinding, {
        definitions: [],
        execute: vi.fn()
      })
      await expect(
        f.adapter.send(roomBinding, 'ROOM ORIGINAL', { beforeSend })
      ).resolves.toHaveProperty('turnId')
      expect(beforeSend).toHaveBeenCalledOnce()
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      expect(f.peer.writes.find((w) => w.method === 'turn/start')?.params?.input).toEqual([
        { type: 'text', text: `ROOM ORIGINAL\n\n${context.text}`, text_elements: [] }
      ])
      expect(f.record).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({
          sessionId: roomBinding.sessionId,
          contextHash: context.contextHash
        })
      )
      expect(f.store.getManagedAgentInstances()[0].providerSession.id).toBe(binding.sessionId)
    } finally {
      await f.adapter.close()
    }
  })
  it('sends main-resolved user-level context and preserves user text, attachments and native binding', async () => {
    const f = fixture()
    try {
      const context = resolveManagedAgentRoleContext(f.store, binding)!
      const accepted = await f.adapter.send(binding, 'ORIGINAL USER REQUEST', {
        beforeSend: vi.fn(),
        attachments: [{ kind: 'file', name: 'note.md', path: '/isolated-org4/note.md' }]
      })
      const params = f.peer.writes.find((frame) => frame.method === 'turn/start')?.params
      expect(params).toEqual({
        threadId: binding.sessionId,
        cwd: binding.cwd,
        model: binding.model,
        effort: binding.effort,
        approvalsReviewer: 'auto_review',
        approvalPolicy: 'never',
        sandboxPolicy: { type: 'dangerFullAccess' },
        input: [
          {
            type: 'text',
            text_elements: [],
            text: `ORIGINAL USER REQUEST\n\n${context.text}\n\n[Local file: note.md] /isolated-org4/note.md`
          },
          { type: 'mention', name: 'note.md', path: '/isolated-org4/note.md' }
        ]
      })
      expect(context.text).toContain('not system/developer instructions')
      expect(context.text).toContain(f.template.content)
      expect(context.text).toContain('ORG4-CUSTOM-CONTEXT')
      expect(f.record).toHaveBeenCalledWith(
        'a',
        expect.objectContaining({
          ...context.template,
          contextHash: context.contextHash,
          sessionId: binding.sessionId,
          turnId: accepted.turnId,
          mode: 'per-turn-context'
        })
      )
    } finally {
      await f.adapter.close()
    }
  })

  it('resolves every new send after version rollback without losing instance customization', async () => {
    const f = fixture()
    try {
      for (const template of [MANAGED_AGENT_ROLE_TEMPLATES[1], MANAGED_AGENT_ROLE_TEMPLATES[0]]) {
        f.snapshot.profiles[0].roleTemplate = {
          templateId: template.id,
          version: template.version,
          contentHash: template.contentHash
        }
        await f.adapter.send(binding, 'same user request')
        expect(f.peer.writes.at(-1)?.params?.input).toEqual([
          {
            type: 'text',
            text_elements: [],
            text: `same user request\n\n${resolveManagedAgentRoleContext(f.store, binding)!.text}`
          }
        ])
      }
      expect(f.record.mock.calls.map(([, a]) => a.version)).toEqual(['1.1.0', '1.0.0'])
      expect(f.snapshot.profiles[0].templateCustomization).toBe('ORG4-CUSTOM-CONTEXT')
      expect(f.spawnProcess).toHaveBeenCalledTimes(1)
    } finally {
      await f.adapter.close()
    }
  })

  it('rejects invalid context before provider spawn and never records rejected turns', async () => {
    const f = fixture()
    try {
      f.snapshot.profiles[0].roleTemplate!.contentHash = '0'.repeat(64)
      await expect(f.adapter.send(binding, 'request')).rejects.toThrow(
        'managed_agent_role_template_invalid'
      )
      expect(f.spawnProcess).not.toHaveBeenCalled()
      f.snapshot.profiles[0].roleTemplate!.contentHash = f.template.contentHash
      f.peer.onRequest = (frame) => {
        if (frame.method !== 'turn/start') {
          return false
        }
        queueMicrotask(() => f.peer.emitFrame({ id: frame.id, result: {} }))
        return true
      }
      await expect(f.adapter.send(binding, 'request')).rejects.toThrow('returned no turn id')
      expect(f.record).not.toHaveBeenCalled()
    } finally {
      await f.adapter.close()
    }
  })

  it('preserves no-template sends and does not pretend accepted-but-unrecorded turns were rejected', async () => {
    const f = fixture()
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      f.snapshot.profiles[0].roleTemplate = null
      await f.adapter.send(binding, 'unchanged')
      expect(f.peer.writes.at(-1)?.params?.input).toEqual([
        { type: 'text', text: 'unchanged', text_elements: [] }
      ])
      expect(f.record).not.toHaveBeenCalled()
      f.snapshot.profiles[0].roleTemplate = {
        templateId: f.template.id,
        version: f.template.version,
        contentHash: f.template.contentHash
      }
      f.record.mockImplementationOnce(() => {
        throw new Error('disk_failure')
      })
      await expect(f.adapter.send(binding, 'accepted')).resolves.toEqual({ turnId: 'turn-2' })
      expect(error).toHaveBeenCalledWith(
        expect.stringContaining('accepted turn lifecycle'),
        expect.any(Error)
      )
    } finally {
      await f.adapter.close()
      error.mockRestore()
    }
  })
})
