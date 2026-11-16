import { i18n, translate } from './i18n'

const COPY = {
  en: {
    layout: 'Adjust layout',
    relations: 'Edit relationships',
    drag: 'Drag to position',
    layoutHelp: 'Only positions change. No membership, reporting or permissions are changed.',
    relationHelp:
      'Solid arrows point to the manager; dashed lines are collaboration. Relationships do not grant permissions.',
    selectProject: 'Choose a project or Unassigned before editing.',
    clearSearch: 'Clear search to edit the complete project.',
    unsupported: 'Organization editing is unavailable in this runtime.',
    tooMany: 'This project is too large to edit in the graph.',
    save: 'Save organization',
    cancel: 'Cancel edits',
    undo: 'Undo',
    redo: 'Redo',
    arrange: 'Reset layout',
    saved: 'Organization saved.',
    draft: 'Unsaved organization changes',
    preview: 'Preview relationships',
    add: 'Add relationship',
    source: 'Member',
    target: 'Related Agent',
    kind: 'Relationship type',
    reportsTo: 'Reports to',
    collaboration: 'Collaborates with',
    retire: 'Deactivate',
    restore: 'Restore',
    retired: 'Inactive history',
    noRelations: 'No relationships configured.',
    unavailableAgent: 'Unavailable Agent',
    conflict: 'The directory changed. Your draft is kept; reload before saving.',
    reload: 'Reload latest and discard draft',
    self: 'An Agent cannot relate to itself.',
    cycle: 'Reporting relationships cannot contain cycles.',
    multiple: 'Each Agent can have only one active manager per project.',
    duplicate: 'This relationship or position is duplicated.',
    member: 'A referenced Agent is no longer a member of this project.',
    reference: 'Deactivate active relationships before removing this membership.',
    identity: 'A historical relationship cannot be retargeted. Create a new relationship instead.',
    failed: 'Organization save failed. No successful write has been confirmed.',
    changed: 'Project membership changed. Review your draft before saving.',
    invalid: 'Invalid organization data.'
  },
  zh: {
    layout: '调整布局',
    relations: '编辑关系',
    drag: '拖动调整位置',
    layoutHelp: '只改变节点位置，不改变归属、管理关系或权限。',
    relationHelp: '实线箭头指向上级，虚线表示协作；关系不授予执行权限。',
    selectProject: '请先选择具体项目或未归属，再进行编辑。',
    clearSearch: '请清空搜索，编辑完整项目。',
    unsupported: '当前运行版本不支持组织编辑。',
    tooMany: '此项目成员过多，暂不支持图形编辑。',
    save: '保存组织',
    cancel: '取消编辑',
    undo: '撤销',
    redo: '重做',
    arrange: '重置布局',
    saved: '组织已保存。',
    draft: '组织变更尚未保存',
    preview: '预览关系',
    add: '添加关系',
    source: '成员',
    target: '关联智能体',
    kind: '关系类型',
    reportsTo: '汇报给',
    collaboration: '协作',
    retire: '停用',
    restore: '恢复',
    retired: '已停用历史',
    noRelations: '尚未配置关系。',
    unavailableAgent: '智能体不可用',
    conflict: '通讯录已发生变化，草稿已保留；请载入最新后再保存。',
    reload: '载入最新并放弃草稿',
    self: '不能建立自身关系。',
    cycle: '管理关系不能形成环。',
    multiple: '同一项目中，每个智能体只能有一个活动上级。',
    duplicate: '关系或位置引用重复。',
    member: '引用的智能体已不属于当前项目。',
    reference: '移除归属前，请先停用相关活动关系。',
    identity: '历史关系不能改绑对象，请新增关系。',
    failed: '组织保存失败，尚未确认写入成功。',
    changed: '项目成员已变化，请检查草稿后保存。',
    invalid: '组织数据无效。'
  }
} as const
export function organizationEditCopy(key: keyof typeof COPY.en): string {
  const locale = i18n.language === 'zh' ? 'zh' : 'en'
  return translate(`agentStudio.organizationEdit.${key}`, COPY[locale][key])
}
export function organizationEditFailure(cause: unknown): string {
  const message = cause instanceof Error ? cause.message : String(cause)
  const codes = {
    revision_conflict: 'conflict',
    self_relation: 'self',
    management_cycle: 'cycle',
    multiple_managers: 'multiple',
    duplicate_relation: 'duplicate',
    duplicate_reference: 'duplicate',
    member_not_found: 'member',
    project_not_found: 'member',
    reference_in_use: 'reference',
    relation_identity_changed: 'identity',
    organization_unavailable: 'unsupported',
    invalid_managed_agent_organization: 'invalid'
  } as const
  for (const [code, key] of Object.entries(codes)) {
    if (message.includes(code)) {
      return organizationEditCopy(key)
    }
  }
  return organizationEditCopy('failed')
}
