import { describe, expect, it, vi } from 'vitest'
import { getDefaultPersistedState } from '../../../shared/constants'
import type { AutomationCreateInput } from '../../../shared/automations-types'
import type {
  AutomationWorkflowRef,
  N8nAutomationWorkflowRef
} from '../../../shared/automation-workflow-ref'
import { makeRepo } from '../../persistence-test-harness'
import {
  createAutomation,
  updateAutomation,
  type AutomationDefinitionOperations
} from './automation-definition-operations'

const input: AutomationCreateInput = {
  name: 'Workflow schedule',
  prompt: '',
  agentId: 'codex',
  projectId: 'project',
  workspaceMode: 'new_per_run',
  timezone: 'UTC',
  rrule: 'FREQ=DAILY',
  dtstart: 0
}
const n8n: N8nAutomationWorkflowRef = {
  workflowId: 'published',
  version: '00000000-0000-4000-8000-000000000001',
  executionAuthority: 'n8n',
  engineConnectionId: 'n8n-tag:original',
  webhookPath: 'studio-automation-published'
}
const retained: Exclude<AutomationWorkflowRef, N8nAutomationWorkflowRef>[] = [
  { workflowId: 'legacy', version: 2 },
  { workflowId: 'legacy', version: 2, executionAuthority: 'native_orchestration' }
]
function fixture(): AutomationDefinitionOperations {
  const state = getDefaultPersistedState('/isolated-automation-binding-test')
  state.repos = [makeRepo({ id: input.projectId })]
  return {
    state,
    storageAuthority: 'desktop',
    flush: vi.fn(),
    recordCreated: vi.fn()
  }
}
function savedLegacy(operations: AutomationDefinitionOperations, reference: AutomationWorkflowRef) {
  const saved = createAutomation(operations, {
    ...input,
    creationKey: 'retained',
    workflowRef: n8n
  })
  // Loading an existing record must not go through the new-binding authoring boundary.
  saved.workflowRef = reference
  vi.mocked(operations.flush).mockClear()
  vi.mocked(operations.recordCreated).mockClear()
  return saved
}

describe('automation workflow binding writes', () => {
  it.each(retained)(
    'rejects a new legacy binding without mutating persistence (%j)',
    (reference) => {
      const operations = fixture()
      const before = JSON.stringify(operations.state)
      expect(() => createAutomation(operations, { ...input, workflowRef: reference })).toThrow(
        'automation_legacy_workflow_binding_retired'
      )
      expect(JSON.stringify(operations.state)).toBe(before)
      expect(operations.flush).not.toHaveBeenCalled()
      expect(operations.recordCreated).not.toHaveBeenCalled()
    }
  )
  it.each<AutomationCreateInput['agentId']>([
    'claude',
    'codex',
    'grok',
    'hermes',
    'openclaw',
    'opencode'
  ])('uses the same binding write policy for %s', (agentId) => {
    const operations = fixture()
    expect(
      createAutomation(operations, { ...input, agentId, workflowRef: n8n }).workflowRef
    ).toEqual(n8n)
    expect(createAutomation(operations, { ...input, agentId }).workflowRef).toBeNull()
    expect(() =>
      createAutomation(operations, { ...input, agentId, workflowRef: retained[0] })
    ).toThrow('automation_legacy_workflow_binding_retired')
    expect(operations.recordCreated).toHaveBeenCalledTimes(2)
  })
  it.each(retained)(
    'recovers a saved legacy creation key without a new write (%j)',
    (reference) => {
      const operations = fixture()
      const saved = savedLegacy(operations, reference)
      expect(
        createAutomation(operations, { ...input, creationKey: 'retained', workflowRef: reference })
      ).toBe(saved)
      expect(operations.state.automations).toHaveLength(1)
      expect(operations.flush).not.toHaveBeenCalled()
      expect(operations.recordCreated).not.toHaveBeenCalled()
    }
  )
  it.each(retained)('keeps editing the same retained identity and input (%j)', (reference) => {
    const operations = fixture()
    const saved = savedLegacy(operations, reference)
    expect(updateAutomation(operations, saved.id, { name: 'Metadata edit' }).workflowRef).toEqual(
      reference
    )
    const result = updateAutomation(operations, saved.id, {
      name: 'Retained schedule',
      enabled: false,
      workflowRef: { ...reference, input: { value: 3 } }
    })
    expect(result.workflowRef).toEqual({ ...reference, input: { value: 3 } })
    expect(result.name).toBe('Retained schedule')
    expect(result.enabled).toBe(false)
  })
  it.each(retained)(
    'rejects replacing a retained binding with another legacy identity (%j)',
    (reference) => {
      const operations = fixture()
      const saved = savedLegacy(operations, reference)
      const before = JSON.stringify(operations.state)
      for (const replacement of [
        { ...reference, workflowId: 'other' },
        { ...reference, version: 3 },
        reference.executionAuthority ? retained[0] : retained[1]
      ]) {
        expect(() => updateAutomation(operations, saved.id, { workflowRef: replacement })).toThrow(
          'automation_legacy_workflow_binding_retired'
        )
        expect(JSON.stringify(operations.state)).toBe(before)
      }
      expect(operations.flush).not.toHaveBeenCalled()
    }
  )
  it('rejects new legacy bindings on terminal and n8n records', () => {
    const operations = fixture()
    for (const workflowRef of [null, n8n]) {
      const saved = createAutomation(operations, { ...input, workflowRef })
      const before = JSON.stringify(operations.state)
      expect(() => updateAutomation(operations, saved.id, { workflowRef: retained[0] })).toThrow(
        'automation_legacy_workflow_binding_retired'
      )
      expect(JSON.stringify(operations.state)).toBe(before)
    }
  })
  it('migrates a retained binding to n8n and allows clearing or changing n8n versions', () => {
    const operations = fixture()
    const saved = savedLegacy(operations, retained[1])
    expect(updateAutomation(operations, saved.id, { workflowRef: n8n }).workflowRef).toEqual(n8n)
    const changed = { ...n8n, version: '00000000-0000-4000-8000-000000000002' }
    expect(updateAutomation(operations, saved.id, { workflowRef: changed }).workflowRef).toEqual(
      changed
    )
    expect(updateAutomation(operations, saved.id, { workflowRef: null }).workflowRef).toBeNull()
  })
})
