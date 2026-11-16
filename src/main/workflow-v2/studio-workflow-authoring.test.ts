import { afterEach, expect, it } from 'vitest'
import { CollaborationKernelRepository } from '../collaboration-kernel/collaboration-kernel-repository'
import { WorkflowV2DefinitionService } from './workflow-v2-definition-service'

const repositories: CollaborationKernelRepository[] = []
afterEach(() => {
  for (const repository of repositories.splice(0)) {
    repository.close()
  }
})
const body = {
  title: 'Studio steps',
  inputSchema: {},
  outputSchema: {},
  nodes: [
    { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
    { id: 'end', type: 'end', typeVersion: 1, title: 'Done', config: {} }
  ],
  edges: [
    {
      id: 'finish',
      source: { nodeId: 'start', port: 'output' },
      target: { nodeId: 'end', port: 'input' }
    }
  ]
}
function fixture() {
  const repository = new CollaborationKernelRepository(':memory:')
  repositories.push(repository)
  const service = new WorkflowV2DefinitionService({ repository })
  return { repository, service }
}

it('rejects unreviewed extra fields before a definition is created', () => {
  const { service } = fixture()
  expect(() => service.saveDraft({ ...body, expectedVersion: null, extra: 'unreviewed' })).toThrow()
  expect(service.list()).toEqual([])
})

it('creates through the original definition owner and preserves immutable published versions', () => {
  const { service, repository } = fixture()
  const first = service.saveDraft({ ...body, expectedVersion: null })
  expect(repository.getWorkflowDefinition(first.definition.workflowId)).toEqual(first)
  const published = service.publish({
    workflowId: first.definition.workflowId,
    expectedVersion: first.definition.version
  })
  expect(published.definition.lifecycle).toBe('published')
  expect(published.planHash).toMatch(/^sha256:/)
  const edited = service.saveDraft({
    ...body,
    workflowId: first.definition.workflowId,
    title: 'Changed',
    expectedVersion: published.definition.version
  })
  expect(edited.definition.version).toBe(published.definition.version + 1)
  expect(
    repository.getPublishedWorkflowDefinition(
      first.definition.workflowId,
      published.definition.version
    )
  ).toEqual(published)
})

it('rejects stale draft writes and stale publications without altering current data', () => {
  const { service } = fixture()
  const first = service.saveDraft({ ...body, expectedVersion: null })
  service.saveDraft({
    ...body,
    workflowId: first.definition.workflowId,
    expectedVersion: first.definition.version
  })
  expect(() =>
    service.saveDraft({
      ...body,
      workflowId: first.definition.workflowId,
      expectedVersion: first.definition.version
    })
  ).toThrow('workflow_definition_conflict')
  expect(() =>
    service.publish({
      workflowId: first.definition.workflowId,
      expectedVersion: first.definition.version
    })
  ).toThrow('workflow_definition_conflict')
})

it('validates graph compilation before publishing and retains an invalid draft for editing', () => {
  const { service } = fixture()
  const draft = service.saveDraft({
    ...body,
    nodes: body.nodes.map((node) =>
      node.id === 'end' ? { ...node, type: 'missing-node-type' } : node
    ),
    expectedVersion: null
  })
  expect(() =>
    service.publish({
      workflowId: draft.definition.workflowId,
      expectedVersion: draft.definition.version
    })
  ).toThrow()
  expect(service.get({ workflowId: draft.definition.workflowId })?.definition.lifecycle).toBe(
    'draft'
  )
})

it('uses an exact original published definition as template source without changing it', () => {
  const { service } = fixture()
  const draft = service.saveDraft({ ...body, expectedVersion: null })
  const source = service.publish({
    workflowId: draft.definition.workflowId,
    expectedVersion: draft.definition.version
  })
  const copied = service.createFromTemplate({
    workflowId: source.definition.workflowId,
    version: source.definition.version,
    title: 'Copy'
  })
  expect(copied.definition.workflowId).not.toBe(source.definition.workflowId)
  expect(copied.definition.sourceTemplateId).toBe(source.definition.workflowId)
  expect(copied.definition.nodes).toEqual(source.definition.nodes)
  expect(
    service.get({ workflowId: source.definition.workflowId, version: source.definition.version })
  ).toEqual(source)
})
