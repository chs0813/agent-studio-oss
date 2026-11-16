import { describe, expect, it } from 'vitest'
import { makeAutomation } from './automations-page-fixtures'
import type { AutomationDraft } from './AutomationEditorDialog'
import { buildStudioAutomationFields } from './studio-automation-draft'
import {
  automationAgentSystem,
  automationAgentLabel,
  buildAutomationWorkflowRef
} from './automation-draft-model'

function workflowDraft(overrides: Partial<AutomationDraft> = {}): AutomationDraft {
  return {
    name: 'Nightly workflow',
    prompt: '',
    executionKind: 'workflow',
    workflowId: 'nightly-audit',
    workflowVersion: '4',
    workflowInput: '{"scope":"repo"}',
    projectId: 'repo-1',
    agentId: 'claude',
    workspaceMode: 'existing',
    workspaceId: 'workspace-1',
    baseBranch: '',
    reuseSession: false,
    precheckCommand: '',
    precheckTimeoutSeconds: '60',
    preset: 'daily',
    time: '09:00',
    dayOfWeek: '1',
    customSchedule: '',
    missedRunGraceMinutes: '720',
    savedSchedule: null,
    scheduleWarning: null,
    ...overrides
  }
}

it('authors a ticket action and event trigger through the original draft without a prompt workflow binding', () => {
  const draft = workflowDraft({
    name: 'Inspect',
    prompt: 'Read original results',
    action: {
      type: 'open_ticket',
      target: { kind: 'role', roleId: 'reviewer' },
      title: 'Old',
      goal: 'Old',
      acceptance: 'Evidence'
    },
    trigger: { type: 'ticket', event: 'accepted', kind: 'routine' }
  })
  expect(buildStudioAutomationFields(draft)).toMatchObject({
    action: {
      type: 'open_ticket',
      title: 'Inspect',
      goal: 'Read original results',
      target: { kind: 'role', roleId: 'reviewer' }
    },
    trigger: { type: 'ticket', event: 'accepted', kind: 'routine' }
  })
  expect(buildAutomationWorkflowRef(draft)).toBeNull()
})

it('rejects an incomplete business target at the authoring boundary', () => {
  expect(() =>
    buildStudioAutomationFields(
      workflowDraft({
        prompt: 'Goal',
        action: {
          type: 'open_ticket',
          target: { kind: 'department', unitId: '' },
          title: 'Title',
          goal: 'Goal',
          acceptance: 'Evidence'
        }
      })
    )
  ).toThrow()
})

describe('buildAutomationWorkflowRef', () => {
  it('preserves original n8n namespace, publication and trigger without a local definition', () => {
    expect(
      buildAutomationWorkflowRef(
        workflowDraft({
          workflowVersion: '286b6850-5d73-4c0a-a123-1d246a7d0d14',
          workflowExecutionAuthority: 'n8n',
          workflowEngineConnectionId: 'n8n-tag:original',
          workflowWebhookPath: 'studio-automation-existing'
        })
      )
    ).toEqual({
      workflowId: 'nightly-audit',
      version: '286b6850-5d73-4c0a-a123-1d246a7d0d14',
      executionAuthority: 'n8n',
      engineConnectionId: 'n8n-tag:original',
      webhookPath: 'studio-automation-existing',
      input: { scope: 'repo' }
    })
  })
  it('binds an editor draft to a published version without copying a definition', () => {
    expect(buildAutomationWorkflowRef(workflowDraft())).toEqual({
      workflowId: 'nightly-audit',
      version: 4,
      input: { scope: 'repo' }
    })
  })

  it('keeps native execution explicit in the immutable template reference', () => {
    expect(
      buildAutomationWorkflowRef(
        workflowDraft({ workflowExecutionAuthority: 'native_orchestration' })
      )
    ).toMatchObject({ executionAuthority: 'native_orchestration' })
  })

  it('rejects invalid JSON and incomplete template selections', () => {
    expect(() => buildAutomationWorkflowRef(workflowDraft({ workflowInput: '{' }))).toThrow(
      'Workflow input must be valid JSON.'
    )
    expect(() => buildAutomationWorkflowRef(workflowDraft({ workflowVersion: '' }))).toThrow(
      'Choose a published Workflow template and version.'
    )
  })

  it('keeps prompt automations on the legacy path', () => {
    expect(buildAutomationWorkflowRef(workflowDraft({ executionKind: 'prompt' }))).toBeNull()
  })
})

it('does not attribute a retained Workflow definition to its obsolete placeholder provider', () => {
  const automation = makeAutomation({
    agentId: 'codex',
    workflowRef: { workflowId: 'published', version: 1 }
  })
  expect(automationAgentSystem(automation)).toBeUndefined()
  expect(automationAgentLabel(automation)).toBe('Workflow')
})
