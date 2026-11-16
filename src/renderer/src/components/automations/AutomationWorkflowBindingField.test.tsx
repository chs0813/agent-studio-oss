// @vitest-environment happy-dom
import { useState } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { AutomationWorkflowBindingField } from './AutomationWorkflowBindingField'
import type { AutomationDraft } from './AutomationEditorDialog'
import type * as I18nModule from '@/i18n/i18n'
import { buildAutomationWorkflowRef } from './automation-draft-model'
vi.mock('@/i18n/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof I18nModule>()),
  translate: (_key: string, fallback: string) => fallback
}))
const draft: AutomationDraft = {
  name: 'Task',
  prompt: '',
  executionKind: 'workflow',
  workflowId: 'legacy',
  workflowVersion: '2',
  agentId: 'codex',
  projectId: 'project',
  workspaceMode: 'existing',
  workspaceId: 'workspace',
  baseBranch: '',
  reuseSession: false,
  precheckCommand: '',
  precheckTimeoutSeconds: '60',
  preset: 'daily',
  time: '09:00',
  dayOfWeek: '1',
  customSchedule: '',
  savedSchedule: null,
  missedRunGraceMinutes: '720',
  scheduleWarning: null
}
const connectionId = 'caef11cf-8322-4bcf-8f1b-55b1eef59a12'
const ref = {
  workflowId: 'original-n8n',
  version: '286b6850-5d73-4c0a-a123-1d246a7d0d14',
  executionAuthority: 'n8n' as const,
  engineConnectionId: 'n8n-tag:original',
  webhookPath: 'studio-automation-existing'
}
function Harness({ initial = draft }: { initial?: AutomationDraft }) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <AutomationWorkflowBindingField draft={value} onDraftChange={setValue} />
      <output data-testid="binding-draft">{JSON.stringify(value)}</output>
      <button
        onClick={() => {
          const built = buildAutomationWorkflowRef(value)
          document.body.dataset.savedRef = JSON.stringify(built)
        }}
      >
        Save reference
      </button>
    </>
  )
}
afterEach(() => {
  cleanup()
  Reflect.deleteProperty(window, 'api')
  delete document.body.dataset.savedRef
})
function host() {
  let epoch = connectionId
  const getAutomationWorkflowRef = vi.fn(async () => ref)
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      n8nEngine: {
        getAutomationWorkflowRef,
        getStatus: async () => ({ settings: { connectionId: epoch } }),
        listWorkflows: async () => ({
          data: [{ id: ref.workflowId, name: 'Original workflow', active: true }],
          nextCursor: null
        })
      }
    }
  })
  return {
    getAutomationWorkflowRef,
    changeService: () => {
      epoch = '058f2912-31a7-4c4f-a283-9f541eeef68c'
    }
  }
}
describe('automation original n8n binding UI', () => {
  it('preserves a saved legacy binding and writes the original immutable n8n reference on explicit selection', async () => {
    const f = host()
    render(<Harness />)
    await waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
    fireEvent.click(screen.getByText('Save reference'))
    expect(JSON.parse(document.body.dataset.savedRef ?? 'null')).toEqual({
      workflowId: 'legacy',
      version: 2
    })
    fireEvent.change(screen.getByRole('combobox'), { target: { value: ref.workflowId } })
    await screen.findByText(`Published version: ${ref.version}`)
    fireEvent.click(screen.getByText('Save reference'))
    expect(JSON.parse(document.body.dataset.savedRef ?? 'null')).toEqual(ref)
    expect(f.getAutomationWorkflowRef).toHaveBeenCalledWith({
      connectionId,
      workflowId: ref.workflowId
    })
  })
  it('refuses choosing a stale list after the original service changes', async () => {
    const f = host()
    render(<Harness />)
    await waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
    f.changeService()
    fireEvent.change(screen.getByRole('combobox'), { target: { value: ref.workflowId } })
    await screen.findByRole('alert')
    expect(f.getAutomationWorkflowRef).not.toHaveBeenCalled()
  })
})

it('refreshes the same workflow to its verified applied version without writing a new consumer owner', async () => {
  const f = host()
  const oldVersion = '11111111-1111-4111-8111-111111111111'
  render(
    <Harness
      initial={{
        ...draft,
        workflowId: ref.workflowId,
        workflowVersion: oldVersion,
        workflowExecutionAuthority: 'n8n',
        workflowEngineConnectionId: ref.engineConnectionId,
        workflowWebhookPath: ref.webhookPath
      }}
    />
  )
  await waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
  fireEvent.click(screen.getByRole('button', { name: 'Verify and update version' }))
  await screen.findByText(`Published version: ${ref.version}`)
  fireEvent.click(screen.getByText('Save reference'))
  expect(JSON.parse(document.body.dataset.savedRef ?? 'null')).toEqual(ref)
  expect(f.getAutomationWorkflowRef).toHaveBeenCalledExactlyOnceWith({
    connectionId,
    workflowId: ref.workflowId
  })
})

it('preserves the original editing draft when replacement publication cannot be verified', async () => {
  const f = host()
  f.getAutomationWorkflowRef.mockRejectedValueOnce(
    new Error('n8n_automation_publication_unverified')
  )
  render(<Harness />)
  await waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
  fireEvent.change(screen.getByRole('combobox'), { target: { value: ref.workflowId } })
  await waitFor(() => expect(f.getAutomationWorkflowRef).toHaveBeenCalledTimes(1))
  await waitFor(() => expect(screen.getByRole('combobox').hasAttribute('disabled')).toBe(false))
  expect(JSON.parse(screen.getByTestId('binding-draft').textContent ?? 'null')).toEqual(draft)
})
