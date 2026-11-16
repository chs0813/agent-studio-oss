import type { ManagedAgentRole } from '../../shared/managed-agent-directory-types'
import type { OrganizationUnit } from '../../shared/managed-agent-structure-types'
import type { StudioWorkshopBinding } from '../../shared/studio-workshop-template'

export const MEDIA_WORKSHOP_REF = { id: 'ai-media-operations', version: 1 } as const
export const MEDIA_WORKSHOP_UNIT_ID = 'studio-workshop:ai-media-operations:v1'

export function mediaWorkshopBinding(unitId = MEDIA_WORKSHOP_UNIT_ID): StudioWorkshopBinding {
  return {
    templateRef: MEDIA_WORKSHOP_REF,
    roleIds: { lead: `${unitId}:lead`, editor: `${unitId}:editor`, visual: `${unitId}:visual` },
    workflow: { workflowId: `${unitId}:article`, version: null },
    routineIds: {
      topics: `${unitId}:topics`,
      retrospective: `${unitId}:retrospective`,
      platformRules: `${unitId}:platform-rules`
    }
  }
}

export function mediaWorkshopRoles(
  unitId: string,
  binding: StudioWorkshopBinding,
  managerRoleId: string | null = null
): ManagedAgentRole[] {
  return [
    {
      id: binding.roleIds.lead,
      name: '内容负责人',
      responsibilities:
        '接单、选题（用 Easel 热点、资讯、RSS、竞品能力）、派工、质量验收；兼任研究职能。发布须另经原 WP16 与发布 owner 回读。',
      organizationUnitId: unitId,
      managerRoleId,
      primaryAgentId: null
    },
    {
      id: binding.roleIds.editor,
      name: '内容编辑',
      responsibilities: '核对原证据与知识引用，完成脚本、文案、标题和平台版本。',
      organizationUnitId: unitId,
      managerRoleId: binding.roleIds.lead,
      primaryAgentId: null
    },
    {
      id: binding.roleIds.visual,
      name: '视觉与视频制作',
      responsibilities: '使用原 Easel 完成图像、视频、字幕与素材交付，引用实际产物。',
      organizationUnitId: unitId,
      managerRoleId: binding.roleIds.lead,
      primaryAgentId: null
    }
  ]
}

export function mediaWorkshopUnit(
  unitId: string,
  binding: StudioWorkshopBinding,
  now: number
): OrganizationUnit {
  return {
    id: unitId,
    name: 'AI 自媒体运营部',
    kind: 'department',
    parentId: null,
    leadRoleId: binding.roleIds.lead,
    projectId: null,
    workshopTemplate: binding,
    routines: [
      {
        id: binding.routineIds.topics,
        title: '选题盘点',
        goal: '创建选题盘点工单，接收原发现／RSS、证据包和知识引用；不创建调研部门。',
        schedule: '30 9 * * 1-5',
        timezone: 'Asia/Taipei',
        review: 'manual',
        enabled: false,
        createdAt: now
      },
      {
        id: binding.routineIds.retrospective,
        title: '内容复盘',
        goal: '创建内容复盘工单，引用实际产物与发布 owner 回读；没有回执不算已发布。',
        schedule: '0 17 * * 5',
        timezone: 'Asia/Taipei',
        review: 'manual',
        enabled: false,
        createdAt: now
      },
      {
        id: binding.routineIds.platformRules,
        title: '平台规则变化',
        goal: '调用 Easel skill-algorithm-updates，按平台各开一张工单；规则变化简报转交 Evolve 资料库。',
        schedule: '0 10 * * 1',
        timezone: 'Asia/Taipei',
        review: 'manual',
        enabled: false,
        createdAt: now
      }
    ]
  }
}
