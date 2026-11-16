import { describe, expect, it } from 'vitest'
import { AutomationCreate, AutomationUpdate } from './automation-params'
import {
  AUTOMATION_STUDIO_ACTIONS_RUNTIME_CAPABILITY,
  RUNTIME_CAPABILITIES
} from '../protocol-version'

const base = {
  name: 'Directory Agent task',
  prompt: 'Read the selected workspace status',
  rrule: 'FREQ=DAILY;BYHOUR=9;BYMINUTE=0',
  dtstart: 1_792_000_000_000
}
const managedAgentId = '1b68bb54-2804-4b70-a33e-bcf72efd99d6'
const workflowRef = {
  executionAuthority: 'n8n',
  engineConnectionId: 'original-engine',
  workflowId: 'published-workflow',
  version: '671d52c7-8a0e-4e16-b2c6-39d82460f2bf',
  webhookPath: 'studio-automation-published-workflow'
}

describe('automation directory Agent wire target', () => {
  it('preserves business actions and event triggers at the original RPC boundary', () => {
    expect(RUNTIME_CAPABILITIES).toContain(AUTOMATION_STUDIO_ACTIONS_RUNTIME_CAPABILITY)
    const action = {
      type: 'open_ticket',
      target: { kind: 'department', unitId: 'dev' },
      title: 'Inspect',
      goal: 'Goal',
      acceptance: 'Evidence'
    }
    const trigger = { type: 'ticket', event: 'accepted', kind: 'routine' }
    expect(AutomationCreate.parse({ ...base, action, trigger })).toMatchObject({ action, trigger })
    expect(AutomationUpdate.parse({ id: 'a', updates: { action, trigger } }).updates).toEqual({
      action,
      trigger
    })
  })
  it('accepts a stable directory Agent without a provider placeholder', () => {
    const parsed = AutomationCreate.parse({ ...base, managedAgentId })
    expect(parsed.managedAgentId).toBe(managedAgentId)
    expect(parsed.agentId).toBeUndefined()
  })

  it('lets a published workflow own its Agent targets', () => {
    const parsed = AutomationCreate.parse({ ...base, workflowRef })
    expect(parsed.workflowRef).toEqual(workflowRef)
    expect(parsed.agentId).toBeUndefined()
    expect(parsed.managedAgentId).toBeUndefined()
  })

  it('requires an explicit directory choice for new direct tasks', () => {
    expect(AutomationCreate.safeParse({ ...base, agentId: 'codex' }).success).toBe(false)
    expect(AutomationCreate.safeParse(base).success).toBe(false)
  })

  it('rejects competing provider and directory targets on a direct task', () => {
    expect(AutomationCreate.safeParse({ ...base, agentId: 'codex', managedAgentId }).success).toBe(
      false
    )
  })

  it('rejects a separate directory target on a workflow', () => {
    expect(AutomationCreate.safeParse({ ...base, workflowRef, managedAgentId }).success).toBe(false)
  })

  it('keeps older workflow requests readable with an unused provider field', () => {
    expect(AutomationCreate.parse({ ...base, workflowRef, agentId: 'codex' }).workflowRef).toEqual(
      workflowRef
    )
  })

  it('rejects a blank or non-string directory target', () => {
    for (const value of ['', '  ', 123, null]) {
      expect(AutomationCreate.safeParse({ ...base, managedAgentId: value }).success).toBe(false)
    }
  })

  it('preserves target patches and explicit clearing when switching to a workflow', () => {
    expect(
      AutomationUpdate.parse({ id: 'automation', updates: { managedAgentId } }).updates
        .managedAgentId
    ).toBe(managedAgentId)
    expect(
      AutomationUpdate.parse({
        id: 'automation',
        updates: { managedAgentId: null, workflowRef }
      }).updates.managedAgentId
    ).toBeNull()
  })
})
