import {
  WorkflowDefinitionV2Schema,
  type WorkflowDefinitionV2
} from '../agent-studio/workflow-v2-types'
import {
  easelSourceVideoPipelineSchema,
  EASEL_SOURCE_VIDEO_TEMPLATE_ID,
  type EaselSourceVideoPipeline
} from './easel-source-video-pipeline'
import {
  WORKFLOW_ARTIFACT_PATH_FIELD,
  WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG,
  WORKFLOW_ARTIFACT_PATHS_FIELD,
  WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG
} from '../agent-studio/workflow-artifact-contract'

/** Source data only: the existing n8n importer/launch owner executes these stages and waits. */
export function buildEaselSourceVideoDefinition(
  base: WorkflowDefinitionV2,
  source: EaselSourceVideoPipeline
) {
  const pipeline = easelSourceVideoPipelineSchema.parse(source)
  const task = base.nodes.find((node) => node.type === 'agent_task')
  const start = base.nodes.find((node) => node.type === 'start')
  const end = base.nodes.find((node) => node.type === 'end')
  if (!task || !start || !end) {
    throw new Error('easel_whole_film_source_boundary_missing')
  }
  const nodes: WorkflowDefinitionV2['nodes'] = [start]
  const directory = `outputs/${base.workflowId}`
  for (const stage of pipeline.stages) {
    const reportPath = `${directory}/${stage.id}/stage-report.json`
    nodes.push({
      ...task,
      id: stage.id,
      title: stage.title,
      config: {
        ...task.config,
        promptTemplate: `${stage.prompt}\n本次流程产物目录：${directory}/${stage.id}。前序产物按任务附带的原生输出回执中的实际路径读取，恢复时可能位于旧流程目录。本阶段目录不存在时按提供路径创建；修改或运行前序工程前，必须复制到${directory}/${stage.id}/project；后续制作、校验和渲染只操作本阶段副本，不得修改前序回执及manifest引用文件，包括工具会更新的工程状态文件。字体使用遵循用户当前要求；未明确要求离线或禁止外部字体时，允许制作工具按需从 Google Fonts 等字体服务下载并缓存所需字体。在现有工具权限内，正常字体获取无需额外人审，不得仅因此报告 blocked；仍须核对字体可用性、实际排版及产物质量，并记录影响复现的字体信息。不得覆盖其他任务/版本；此阶段报告路径必须是${reportPath}。artifactPath及artifactPaths中的所有路径必须相对原执行工作区，不是相对阶段目录；artifactPaths包含报告本身及实际附属产物，不得声明绝对路径或含..的路径。`,
        output: {
          mode: 'structured',
          source: 'artifact_json',
          schema: {
            [WORKFLOW_ARTIFACT_PATH_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATH_FIELD,
            [WORKFLOW_ARTIFACT_PATHS_SCHEMA_TAG]: WORKFLOW_ARTIFACT_PATHS_FIELD,
            type: 'object',
            required: ['stage', 'status', 'title', 'body', 'artifactPath', 'artifactPaths'],
            properties: {
              stage: { enum: [stage.id] },
              status: { enum: ['completed'] },
              title: { type: 'string' },
              body: { type: 'string' },
              artifactPath: { type: 'string', minLength: 1, enum: [reportPath] },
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
        title: stage.approvalAfter.prompt,
        config: {
          prompt: `${stage.approvalAfter.prompt}\n请查看${directory}/${stage.id}/stage-report.json及其中实际产物，确认后继续。`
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
        id: `stage-edge-${index}`,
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
    sourceTemplateId: EASEL_SOURCE_VIDEO_TEMPLATE_ID,
    nodes,
    edges
  })
}
