import { describe, expect, it, vi } from 'vitest'
import { emptyDirectoryGovernance } from '../../shared/managed-agent-directory-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import { MANAGED_AGENT_ROLE_TEMPLATES } from '../../shared/managed-agent-role-template-catalog'
import {
  STUDIO_BUILTIN_BROWSER_GUIDANCE,
  STUDIO_HEAVY_CHECK_GUIDANCE,
  recordManagedAgentRoleContext,
  resolveManagedAgentRoleContext,
  managedAgentRolePrompt
} from './managed-agent-role-context'
import { grokSessionWorkspacePrompt } from './grok-acp-support'

function fixture(system: string) {
  const directory: ManagedAgentDirectorySnapshot = {
    ...emptyDirectoryGovernance(),
    projects: [{ id: 'project-a', displayName: 'Product project' }],
    profiles: [
      {
        agentId: 'a',
        revision: 1,
        assignments: [
          {
            projectId: 'project-a',
            roleIds: ['studio-role-executor'],
            responsibilities: 'Verify the delivery before reporting completion.'
          }
        ]
      }
    ]
  }
  const record = vi.fn()
  const store = {
    getManagedAgentInstances: () => [{ id: 'a', system }],
    getManagedAgentDirectory: () => directory,
    recordManagedAgentTemplateApplication: record
  }
  return { directory, record, store }
}

describe('manual Agent roles and responsibilities reach the shared native context', () => {
  it.each([
    'codex',
    'claude',
    'grok',
    'hermes',
    'openclaw',
    'workbuddy',
    'antigravity',
    'opencode'
  ] as const)('uses %s duties without requiring or pretending to apply a template', (agent) => {
    const f = fixture(agent)
    const binding = { agent, sessionId: 'private', managedAgentId: 'a' }
    const context = resolveManagedAgentRoleContext(f.store, binding)
    expect(context?.text).toContain('Project: Product project')
    expect(context?.text).toContain('Role: 执行')
    expect(context?.text).toContain('在授权范围内实现、验证并交付任务。')
    expect(context?.text).toContain('Verify the delivery before reporting completion.')
    expect(context?.text).toContain('grants no tools, access, memory, or permissions')
    expect(context?.text).toContain('可以通过 studio_request_hire 的 ruleException')
    expect(context?.text).toContain('总管不能代批')
    expect(context?.text).toContain(STUDIO_BUILTIN_BROWSER_GUIDANCE)
    expect(context?.text).toContain(STUDIO_HEAVY_CHECK_GUIDANCE)
    expect(context?.text).toContain('Studio 内置浏览器')
    expect(context?.text).toContain('chrome-devtools-mcp --autoConnect')
    expect(context?.template).toBeUndefined()
    expect(resolveManagedAgentRoleContext(f.store, { ...binding, sessionId: 'room' })).toEqual(
      context
    )
    recordManagedAgentRoleContext(f.store, binding, context, 'turn')
    expect(f.record).not.toHaveBeenCalled()
  })

  it.each(['codex', 'claude', 'grok', 'hermes', 'openclaw', 'workbuddy'] as const)(
    'keeps the actual %s request visible before long role and workspace guidance',
    (agent) => {
      const f = fixture(agent)
      f.directory.profiles[0].assignments[0].responsibilities = 'Background duties. '.repeat(100)
      const context = resolveManagedAgentRoleContext(f.store, {
        agent,
        sessionId: 's',
        managedAgentId: 'a'
      })
      const request = 'Dispatch the approved existing task once, within its original workspace.'
      const scoped =
        agent === 'grok' ? grokSessionWorkspacePrompt('/isolated/project', request) : request
      const prompt = managedAgentRolePrompt(scoped, context)
      expect(prompt.slice(0, request.length)).toBe(request)
      expect(prompt.slice(0, 400)).toContain(request)
      expect(prompt).toContain('Background duties. '.repeat(100))
      expect(prompt).toContain('grants no tools, access, memory, or permissions')
      expect(prompt).not.toContain('The actual user request follows.')
      if (agent === 'grok') {
        expect(prompt).toContain('Studio session working directory: "/isolated/project"')
        expect(prompt).toContain(
          'Other paths explicitly requested by the user retain their existing permissions.'
        )
      }
    }
  )

  it('preserves an unadorned request when no role is configured', () => {
    expect(managedAgentRolePrompt('unchanged\nrequest', null)).toBe('unchanged\nrequest')
    expect(managedAgentRolePrompt('unchanged\nrequest', undefined)).toBe('unchanged\nrequest')
  })

  it('combines a selected template with manual duties and records only the actual template', () => {
    const f = fixture('codex')
    const template = MANAGED_AGENT_ROLE_TEMPLATES[0]
    f.directory.profiles[0].roleTemplate = {
      templateId: template.id,
      version: template.version,
      contentHash: template.contentHash
    }
    const binding = { agent: 'codex' as const, sessionId: 'private', managedAgentId: 'a' }
    const context = resolveManagedAgentRoleContext(f.store, binding)
    expect(context?.text).toContain(template.content)
    expect(context?.text).toContain('Verify the delivery')
    recordManagedAgentRoleContext(f.store, binding, context, 'turn')
    expect(f.record).toHaveBeenCalledWith('a', expect.objectContaining({ templateId: template.id }))
  })

  it('does not insert an empty assignment and preserves unsupported-provider behavior', () => {
    const f = fixture('codex')
    f.directory.profiles[0].assignments = [{ projectId: null, roleIds: [], responsibilities: '' }]
    expect(
      resolveManagedAgentRoleContext(f.store, {
        agent: 'codex',
        sessionId: 's',
        managedAgentId: 'a'
      })
    ).toBeNull()
    expect(
      resolveManagedAgentRoleContext(fixture('gemini').store, {
        agent: 'gemini',
        sessionId: 's',
        managedAgentId: 'a'
      })
    ).toBeNull()
  })

  it('uses updated custom role duties and keeps project assignments distinguishable', () => {
    const f = fixture('codex')
    f.directory.roles.push({
      id: 'custom',
      name: 'Support',
      responsibilities: 'Answer customer questions.'
    })
    f.directory.profiles[0].assignments.push({
      projectId: null,
      roleIds: ['custom'],
      responsibilities: 'Use the support playbook.'
    })
    const binding = { agent: 'codex' as const, sessionId: 's', managedAgentId: 'a' }
    const before = resolveManagedAgentRoleContext(f.store, binding)
    expect(before?.text).toContain('Project: Unassigned\nRole: Support')
    f.directory.roles[3].responsibilities = 'Escalate unresolved customer questions.'
    const after = resolveManagedAgentRoleContext(f.store, binding)
    expect(after?.text).toContain('Escalate unresolved customer questions.')
    expect(after?.contextHash).not.toBe(before?.contextHash)
  })
})
