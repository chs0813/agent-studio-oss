import type { StudioWorkshopBinding } from '../../shared/studio-workshop-template'
import type { WorkflowDefinitionV2Record } from '../../shared/agent-studio/workflow-v2-types'
import type { StudioWorkflowDraftWrite } from '../../shared/agent-studio/studio-workflow-authoring'
import {
  appendWorkflowStep,
  emptyWorkflowDraft
} from '../../shared/agent-studio/studio-workflow-step-draft'

export function mediaWorkshopWorkflow(binding: StudioWorkshopBinding): StudioWorkflowDraftWrite {
  let draft = emptyWorkflowDraft()
  for (const step of [
    {
      id: 'edit',
      title: '内容编辑',
      roleId: binding.roleIds.editor,
      prompt:
        '接收选题、证据包和原知识引用，核实来源后完成单篇图文的文案与标题。缺少证据时明确等待，不伪造内容。'
    },
    {
      id: 'visual',
      title: '视觉制作',
      roleId: binding.roleIds.visual,
      prompt: '根据文案使用原 Easel 制作单篇图文配图，交付实际产物引用；不启动独立 Easel 或发布。'
    },
    {
      id: 'check',
      title: '发布前检查',
      roleId: binding.roleIds.editor,
      prompt:
        '用 Easel 质检能力检查文案与配图：敏感词、绝对化用语、平台规则、素材授权。列出问题并修正；无法修正的写明原因交负责人。'
    },
    {
      id: 'review',
      title: '内容负责人验收',
      roleId: binding.roleIds.lead,
      prompt:
        '核对文案、原证据和视觉产物，验收后经原工单交付。发布另经原 WP16 和原发布 owner 回读；本工作流不执行发布。'
    }
  ]) {
    const appended = appendWorkflowStep(draft, step.id, 'agent_task')
    if (!appended) {
      throw new Error('studio_workshop_workflow_shape_invalid')
    }
    draft = {
      ...appended,
      nodes: appended.nodes.map((node) =>
        node.id === step.id
          ? {
              ...node,
              title: step.title,
              config: {
                ...node.config,
                target: { mode: 'role', roleId: step.roleId },
                promptTemplate: step.prompt
              }
            }
          : node
      )
    }
  }
  return {
    ...draft,
    workflowId: binding.workflow.workflowId,
    expectedVersion: null,
    title: '单篇图文制作与工单交付',
    inputSchema: {
      type: 'object',
      properties: {
        topic: { type: 'string', title: '选题' },
        evidenceRefs: { type: 'array', items: { type: 'string' }, title: '原证据包与知识引用' }
      },
      required: ['topic']
    }
  }
}

/** An interrupted initial write may resume; an edited draft is never silently published. */
export function isUnmodifiedMediaDraft(
  record: WorkflowDefinitionV2Record,
  binding: StudioWorkshopBinding
): boolean {
  const expected = mediaWorkshopWorkflow(binding)
  const actual = record.definition
  return (
    actual.sourceTemplateId === undefined &&
    JSON.stringify([
      actual.title,
      actual.inputSchema,
      actual.outputSchema,
      actual.nodes,
      actual.edges
    ]) ===
      JSON.stringify([
        expected.title,
        expected.inputSchema,
        expected.outputSchema,
        expected.nodes,
        expected.edges
      ])
  )
}
