import {
  WorkflowDefinitionV2Schema,
  type WorkflowDefinitionV2
} from '../agent-studio/workflow-v2-types'
import {
  easelPublicationPipelineSchema,
  type EaselPublicationPipeline
} from './easel-publication-pipeline'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG,
  WORKFLOW_ARTIFACT_PATHS_FIELD,
  WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG
} from '../agent-studio/workflow-artifact-contract'

export function buildEaselPublicationDefinition(
  base: WorkflowDefinitionV2,
  source: EaselPublicationPipeline
) {
  const pipeline = easelPublicationPipelineSchema.parse(source)
  const task = base.nodes.find((node) => node.type === 'agent_task')
  const start = base.nodes.find((node) => node.type === 'start')
  const end = base.nodes.find((node) => node.type === 'end')
  if (!task || !start || !end) {
    throw new Error('easel_publication_source_boundary_missing')
  }
  const directory = `outputs/${base.workflowId}`
  const nodes: WorkflowDefinitionV2['nodes'] = [start]
  for (const stage of pipeline.stages) {
    const reportPath = `${directory}/${stage.id}/stage-report.json`
    nodes.push({
      ...task,
      id: stage.id,
      title: stage.title,
      config: {
        ...task.config,
        promptTemplate: `${stage.prompt}\n此阶段报告写入${reportPath}，目录不存在则创建；读取前序原生回执的真实路径。报告包含title、body、artifactPath（本报告路径）及artifactPaths（报告和真实附件）。所有路径相对执行工作区；不得覆盖输入快照。发布准备报告还须完整列出逐平台账号身份、正文、标题、标签、附件及其SHA，供人工确认。`,
        retryPolicy: { maxAttempts: 1, backoff: 'none' },
        output: {
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD,
            [WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATHS_FIELD,
            type: 'object',
            required: ['title', 'body', 'artifactPath', 'artifactPaths'],
            properties: {
              title: { type: 'string' },
              body: { type: 'string' },
              artifactPath: { type: 'string', enum: [reportPath] },
              artifactPaths: { type: 'array', minItems: 1, items: { type: 'string', minLength: 1 } }
            }
          }
        }
      }
    })
    if (stage.approvalAfter) {
      nodes.push({
        id: stage.approvalAfter.id,
        type: 'approval',
        typeVersion: 1,
        title: '确认平台发布',
        config: {
          prompt: `${stage.approvalAfter.prompt}\n核对${reportPath}及其中逐平台账号、完整内容和附件后确认。`
        }
      })
    }
  }
  nodes.push(end)
  const edges: WorkflowDefinitionV2['edges'] = []
  for (const [index, node] of nodes.entries()) {
    const next = nodes[index + 1]
    if (next) {
      edges.push({
        id: `publication-edge-${index}`,
        source: {
          nodeId: node.id,
          port: node.type === 'start' ? 'output' : node.type === 'approval' ? 'approved' : 'result'
        },
        target: { nodeId: next.id, port: 'input' }
      })
    }
  }
  return WorkflowDefinitionV2Schema.parse({
    ...base,
    sourceTemplateId: 'easel-platform-publication',
    nodes,
    edges
  })
}
