import { expect, it, vi } from 'vitest'
import { buildN8nNativeAgentWorkflow, addN8nHumanApproval } from './n8n-native-task-workflow'
import { N8nTemplateMigration } from './n8n-template-migration'
import type { N8nEngineClient } from './n8n-engine-client'
import type { N8nWorkflowDetail } from '../../shared/workflow-n8n-engine-types'
import type { N8nTemplatePreview } from '../../shared/workflow-n8n-template-migration'

const saveInput = ({
  connectionId,
  workflowId,
  sourceVersionId,
  sourceHash
}: N8nTemplatePreview) => ({ connectionId, workflowId, sourceVersionId, sourceHash })

const connectionId = '00000000-0000-4000-8000-000000000001'
const oldVersion = '11111111-1111-4111-8111-111111111111'
const newVersion = '22222222-2222-4222-8222-222222222222'
const scope = {
  connectionId,
  engineConnectionId: 'original-engine',
  credentialId: 'original-bridge',
  bridgeUrl: 'http://127.0.0.1:54321'
}
function fixture() {
  const generated = addN8nHumanApproval(
    buildN8nNativeAgentWorkflow({
      url: scope.bridgeUrl,
      managedAgentId: 'existing-agent',
      auth: { kind: 'credential', id: scope.credentialId, name: 'Original bridge' },
      workflowId: 'original-template',
      title: 'Original task',
      prompt: 'Original prompt',
      sourceNodeId: 'studio-native-agent',
      engineConnectionId: scope.engineConnectionId
    })
  )
  const workflow: N8nWorkflowDetail = {
    ...generated,
    active: true,
    versionId: oldVersion,
    activeVersionId: oldVersion,
    settings: { executionOrder: 'v1' },
    nodes: generated.nodes.map((node) =>
      node.name === 'Await native receipt'
        ? { ...node, parameters: { amount: 1, unit: 'seconds' } }
        : node
    )
  }
  const client = {
    getWorkflow: vi.fn<N8nEngineClient['getWorkflow']>().mockResolvedValue(workflow),
    saveWorkflowDraft: vi.fn<N8nEngineClient['saveWorkflowDraft']>().mockResolvedValue({
      id: workflow.id,
      name: workflow.name,
      active: true,
      versionId: newVersion,
      activeVersionId: oldVersion
    }),
    publishWorkflowVersion: vi.fn<N8nEngineClient['publishWorkflowVersion']>().mockResolvedValue({
      id: workflow.id,
      name: workflow.name,
      active: true,
      versionId: newVersion,
      activeVersionId: newVersion
    })
  }
  const owner = new N8nTemplateMigration(client, scope)
  const input = { connectionId, workflowId: workflow.id }
  return { owner, input, client, workflow }
}

it('previews and saves only the original native receipt Wait and progress persistence', async () => {
  const f = fixture()
  const preview = await f.owner.preview(f.input)
  expect(preview.waits).toEqual([{ node: 'Await native receipt', seconds: 1 }])
  expect(preview.enableProgress).toBe(true)
  const result = await f.owner.saveDraft({
    ...f.input,
    sourceVersionId: preview.sourceVersionId,
    sourceHash: preview.sourceHash
  })
  expect(result.workflow).toMatchObject({
    id: f.workflow.id,
    versionId: newVersion,
    activeVersionId: oldVersion
  })
  const [id, draft] = f.client.saveWorkflowDraft.mock.calls[0]
  expect(id).toBe(f.workflow.id)
  expect(draft.settings).toEqual({ executionOrder: 'v1', saveExecutionProgress: true })
  expect(draft.nodes.find((node) => node.name === 'Await native receipt')?.parameters).toEqual({
    amount: 65,
    unit: 'seconds'
  })
  expect(draft.nodes.find((node) => node.name === 'Human approval')).toEqual(
    f.workflow.nodes.find((node) => node.name === 'Human approval')
  )
  expect(draft.connections).toEqual(f.workflow.connections)
  expect(draft.nodes.find((node) => node.name === 'Submit native task')).toEqual(
    f.workflow.nodes.find((node) => node.name === 'Submit native task')
  )
})

function durableFixture() {
  const f = fixture()
  f.client.getWorkflow.mockResolvedValue({
    ...f.workflow,
    versionId: newVersion,
    settings: { ...f.workflow.settings, saveExecutionProgress: true },
    nodes: f.workflow.nodes.map((node) =>
      node.name === 'Await native receipt'
        ? { ...node, parameters: { amount: 65, unit: 'seconds' } }
        : node
    )
  })
  return f
}

it('publishes the checked durable original draft by its exact version without creating or triggering', async () => {
  const f = durableFixture()
  const preview = await f.owner.preview(f.input)
  const result = await f.owner.publishDraft(saveInput(preview))
  expect(result.workflow.activeVersionId).toBe(newVersion)
  expect(f.client.publishWorkflowVersion).toHaveBeenCalledExactlyOnceWith(f.workflow.id, newVersion)
  expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
})

it('requires saving persistence changes before publishing and rejects source drift', async () => {
  const f = fixture()
  const legacy = await f.owner.preview(f.input)
  await expect(f.owner.publishDraft(saveInput(legacy))).rejects.toThrow(
    'n8n_template_migration_draft_required'
  )
  expect(f.client.publishWorkflowVersion).not.toHaveBeenCalled()
  const ready = durableFixture()
  const preview = await ready.owner.preview(ready.input)
  ready.client.getWorkflow.mockResolvedValue({ ...ready.workflow, versionId: oldVersion })
  await expect(ready.owner.publishDraft(saveInput(preview))).rejects.toThrow(
    'n8n_template_source_changed'
  )
  expect(ready.client.publishWorkflowVersion).not.toHaveBeenCalled()
})

it('retains an already published exact version and never retries an uncertain publication', async () => {
  const f = durableFixture()
  const preview = await f.owner.preview(f.input)
  const original = await f.client.getWorkflow(f.workflow.id)
  f.client.getWorkflow.mockResolvedValue({ ...original, active: true, activeVersionId: newVersion })
  expect((await f.owner.publishDraft(saveInput(preview))).workflow.activeVersionId).toBe(newVersion)
  expect(f.client.publishWorkflowVersion).not.toHaveBeenCalled()
  f.client.getWorkflow.mockResolvedValue(original)
  f.client.publishWorkflowVersion.mockRejectedValueOnce(new Error('n8n_engine_unreachable'))
  await expect(f.owner.publishDraft(saveInput(preview))).rejects.toThrow('n8n_engine_unreachable')
  expect(f.client.publishWorkflowVersion).toHaveBeenCalledTimes(1)
})

it('rejects changed prompt bytes even if the original version string is unchanged', async () => {
  const f = fixture()
  const preview = await f.owner.preview(f.input)
  f.client.getWorkflow.mockResolvedValue({ ...f.workflow, name: 'Edited in n8n' })
  await expect(f.owner.saveDraft(saveInput(preview))).rejects.toThrow('n8n_template_source_changed')
  expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
})

it('does not write an already durable original template again', async () => {
  const f = fixture()
  f.client.getWorkflow.mockResolvedValue({
    ...f.workflow,
    settings: { ...f.workflow.settings, saveExecutionProgress: true },
    nodes: f.workflow.nodes.map((node) =>
      node.type === 'n8n-nodes-base.wait' && node.name === 'Await native receipt'
        ? { ...node, parameters: { amount: 2, unit: 'minutes' } }
        : node
    )
  })
  const preview = await f.owner.preview(f.input)
  expect(preview.waits).toEqual([])
  expect(preview.enableProgress).toBe(false)
  await f.owner.saveDraft(saveInput(preview))
  expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
})

it('preserves saved static and pinned data and never retries an uncertain original API write', async () => {
  const f = fixture()
  f.client.getWorkflow.mockResolvedValue({
    ...f.workflow,
    staticData: { original: true },
    pinData: { Start: [] }
  })
  const preview = await f.owner.preview(f.input)
  f.client.saveWorkflowDraft.mockResolvedValueOnce({
    id: f.workflow.id,
    name: f.workflow.name,
    active: true,
    versionId: newVersion,
    activeVersionId: newVersion
  })
  await expect(f.owner.saveDraft(saveInput(preview))).rejects.toThrow(
    'n8n_template_saved_state_unverified'
  )
  expect(f.client.saveWorkflowDraft).toHaveBeenCalledTimes(1)
  expect(f.client.saveWorkflowDraft.mock.calls[0][1]).toMatchObject({
    staticData: { original: true },
    pinData: { Start: [] }
  })
})

it('rejects source edits after preview instead of overwriting them', async () => {
  const f = fixture()
  const preview = await f.owner.preview(f.input)
  f.client.getWorkflow.mockResolvedValue({ ...f.workflow, versionId: newVersion })
  await expect(
    f.owner.saveDraft({
      ...f.input,
      sourceVersionId: preview.sourceVersionId,
      sourceHash: preview.sourceHash
    })
  ).rejects.toThrow('n8n_template_source_changed')
  expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
})

it('does not migrate an unrelated workflow or a template owned by another bridge', async () => {
  const f = fixture()
  f.client.getWorkflow.mockResolvedValue({
    ...f.workflow,
    nodes: f.workflow.nodes.filter((node) => node.name !== 'Native task identity')
  })
  await expect(f.owner.preview(f.input)).rejects.toThrow('n8n_template_not_recognized')
  const other = new N8nTemplateMigration(f.client, { ...scope, credentialId: 'other-bridge' })
  f.client.getWorkflow.mockResolvedValue(f.workflow)
  await expect(other.preview(f.input)).rejects.toThrow('n8n_template_not_recognized')
  expect(f.client.saveWorkflowDraft).not.toHaveBeenCalled()
})
