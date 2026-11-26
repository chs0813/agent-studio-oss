import { i18n, translate } from './i18n'
import type {
  StudioPermissionCatalogEntry,
  StudioPermissionId
} from '../../../shared/studio-role-permissions'

const COPY = {
  en: {
    details: 'Role',
    permissions: 'Permissions',
    people: 'Personnel',
    loading: 'Loading permissions…',
    unavailable: 'The permission catalog is unavailable. Refresh before editing.',
    inherit: 'Inherit',
    allow: 'Allow',
    deny: 'Deny',
    approval: 'Require approval',
    original: 'Controlled by the original system',
    systems: 'Supported systems',
    preview: 'Preview changes',
    save: 'Save for next turn',
    cancel: 'Back to editing',
    refresh: 'Refresh',
    stale: 'The organization changed. Refresh before saving.',
    saved: 'Configuration saved. Existing work keeps its original permissions.',
    future: 'Changes apply to future turns. Native controls and classified approvals still apply.'
  },
  zh: {
    details: '职责与关系',
    permissions: '权限',
    people: '人员',
    loading: '正在读取权限…',
    unavailable: '权限目录暂不可用，请刷新后编辑。',
    inherit: '继承',
    allow: '允许',
    deny: '禁止',
    approval: '需要审批',
    original: '由原系统控制',
    systems: '适用系统',
    preview: '预览变更',
    save: '保存：下一回合生效',
    cancel: '返回编辑',
    refresh: '刷新',
    stale: '组织已变化，请刷新后再保存。',
    saved: '配置已保存，进行中的工作保留原权限。',
    future: '只对后续回合生效；原生控制和分类审批仍然适用。'
  }
} as const

const GROUPS: Record<StudioPermissionCatalogEntry['group'], { en: string; zh: string }> = {
  organization: { en: 'Organization', zh: '组织' },
  tickets: { en: 'Work orders', zh: '工单' },
  communication: { en: 'Communication', zh: '沟通' },
  approvals: { en: 'Approvals', zh: '审批' },
  workflows: { en: 'Methods', zh: '方法' },
  execution: { en: 'Execution', zh: '执行' },
  resources: { en: 'Resources', zh: '资源' },
  sensitive: { en: 'Sensitive actions', zh: '敏感操作' }
}

export function permissionGroup(group: StudioPermissionCatalogEntry['group']): string {
  return translate(
    `agentStudio.rolePermissions.groups.${group}`,
    GROUPS[group][i18n.language === 'zh' ? 'zh' : 'en']
  )
}

const LABELS: Record<StudioPermissionId, string> = {
  studio_get_organization: '查看组织',
  studio_find_contacts: '查询通讯录',
  studio_resolve_role: '查找岗位负责人',
  studio_create_department: '创建部门',
  studio_create_post: '新建岗位',
  studio_update_post: '修改岗位职责',
  studio_appoint: '任命人员',
  studio_hand_over_post: '岗位移交',
  studio_set_post_tier: '设置岗位模型档位',
  studio_set_member_workspace: '调整成员工作目录',
  studio_list_tickets: '查看工单',
  studio_assign_ticket: '派发工单',
  studio_deliver_ticket: '提交交付',
  studio_review_ticket: '审核交付',
  studio_submit_proposal: '提交方案',
  studio_request_hire: '申请招人',
  studio_decide_hire: '审批招人',
  studio_staffing_overview: '查看编制',
  studio_propose_staffing: '提出编制调整',
  studio_decide_staffing: '审批编制调整',
  studio_list_rooms: '查看群聊',
  studio_create_room: '创建群聊',
  studio_send_message: '发送群消息',
  studio_direct_message: '发送私信',
  studio_request_approval: '发起审批',
  studio_list_approvals: '查看审批',
  studio_decide_approval: '作出审批决定',
  studio_read_discussion_report: '查看讨论报告',
  studio_approve_discussion_report: '确认讨论结论',
  studio_list_workflows: '查看方法库',
  studio_run_workflow: '执行方法',
  studio_search_knowledge: '检索知识',
  studio_knowledge_feedback: '反馈知识用途',
  studio_feishu_send: '发送飞书群消息',
  room_begin_item: '开始群聊事项',
  room_update_brief: '编辑群简报',
  room_get_context: '读取群聊上下文',
  studio_create_review_task: '创建审核任务',
  studio_get_review_task: '查看审核任务',
  studio_review_member_task: '验收或退回部门成员任务',
  studio_message_member_task: '在成员任务上追加说明或提出问题',
  workflow_review_dispatch_round: '发起审核轮次',
  workflow_review_deliver: '提交审核交付',
  'room.invite': '邀请入群',
  'room.mention_all': '通知所有成员',
  'execution.file_write': '文件写入',
  'execution.command': '命令执行',
  'execution.network': '网络访问',
  'execution.sandbox': '原生沙箱',
  'resources.model_ceiling': '模型上限',
  'resources.budget': '用量预算',
  'sensitive.spend': '资金支出',
  'sensitive.publish': '对外发布',
  'sensitive.privacy': '隐私数据',
  'sensitive.irreversible': '不可逆操作'
}

export function permissionCopy(key: keyof (typeof COPY)['en']): string {
  return translate(
    `agentStudio.rolePermissions.${key}`,
    COPY[i18n.language === 'zh' ? 'zh' : 'en'][key]
  )
}

export function permissionLabel(entry: StudioPermissionCatalogEntry): string {
  return translate(
    `agentStudio.rolePermissions.labels.${entry.id}`,
    i18n.language === 'zh' ? LABELS[entry.id] : entry.label
  )
}
