import type { StudioWorkflowDraftWrite } from './studio-workflow-authoring'
import type { WorkflowDefinitionV2Record } from './workflow-v2-types'

export function workflowDraftFromRecord(
  record: WorkflowDefinitionV2Record
): StudioWorkflowDraftWrite {
  const value = record.definition
  return {
    workflowId: value.workflowId,
    expectedVersion: value.version,
    title: value.title,
    inputSchema: value.inputSchema,
    outputSchema: value.outputSchema,
    nodes: value.nodes,
    edges: value.edges,
    ...(value.sourceTemplateId ? { sourceTemplateId: value.sourceTemplateId } : {})
  }
}

export function emptyWorkflowDraft(): StudioWorkflowDraftWrite {
  return {
    expectedVersion: null,
    title: '',
    inputSchema: {},
    outputSchema: {},
    nodes: [
      { id: 'start', type: 'start', typeVersion: 1, title: 'Start', config: {} },
      { id: 'end', type: 'end', typeVersion: 1, title: 'End', config: {} }
    ],
    edges: [
      {
        id: 'finish',
        source: { nodeId: 'start', port: 'output' },
        target: { nodeId: 'end', port: 'input' }
      }
    ]
  }
}

/** Insert in the existing final edge; complex graphs keep their original topology. */
export function appendWorkflowStep(
  draft: StudioWorkflowDraftWrite,
  id: string,
  kind: 'agent_task' | 'approval'
): StudioWorkflowDraftWrite | null {
  const ends = draft.nodes.filter((node) => node.type === 'end')
  if (ends.length !== 1 || draft.nodes.some((node) => node.id === id)) {
    return null
  }
  const incoming = draft.edges.filter((edge) => edge.target.nodeId === ends[0].id)
  if (incoming.length !== 1) {
    return null
  }
  const last = incoming[0]
  return {
    ...draft,
    nodes: [
      ...draft.nodes,
      {
        id,
        type: kind,
        typeVersion: 1,
        title: '',
        config:
          kind === 'approval'
            ? { prompt: '' }
            : {
                target: { mode: 'role', roleId: '' },
                promptTemplate: '',
                bindings: {},
                output: { mode: 'reply_ref' },
                retryPolicy: { maxAttempts: 1, backoff: 'none' }
              }
      }
    ],
    edges: [
      ...draft.edges.filter((edge) => edge.id !== last.id),
      { ...last, target: { nodeId: id, port: 'input' } },
      {
        id: `${id}-result`,
        source: { nodeId: id, port: kind === 'approval' ? 'approved' : 'result' },
        target: last.target
      }
    ]
  }
}
