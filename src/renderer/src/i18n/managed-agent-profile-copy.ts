import { i18n, translate } from './i18n'
import { roleTemplateCopy } from './managed-agent-role-template-copy'

const COPY = {
  en: {
    title: 'Project and role profile',
    project: 'Business project',
    unassigned: 'Unassigned',
    projectHelp: 'Project membership is separate from the execution workspace.',
    roles: 'Roles',
    moreRoles: 'Choose other roles',
    noRoleSelected: 'No role selected yet.',
    duties: 'Additional responsibilities',
    add: 'Add project membership',
    remove: 'Remove membership',
    boundary:
      'Roles and responsibilities guide this Agent in supported native sessions. They do not grant permissions or override system and repository rules.',
    newRole: 'New role',
    editRole: 'Edit role',
    roleName: 'Role name',
    roleDuties: 'Role responsibilities',
    save: 'Save profile',
    saveRole: 'Save role',
    saving: 'Saving…',
    saved: 'Profile saved',
    loading: 'Loading profile…',
    unavailable: 'Profile settings are unavailable in this runtime.',
    conflict:
      'This profile changed elsewhere. Your input is preserved; reload the latest profile before editing again.',
    roleConflict:
      'The role catalog changed. Your input is preserved; reload the catalog and retry.',
    reload: 'Reload latest (replace unsaved input)',
    failed: 'Save failed. Your input is preserved.',
    duplicateRole: 'This role name already exists.',
    referenceInUse:
      'Deactivate this Agent’s active reporting/collaboration relationships before removing membership. Your input is kept.',
    missingProject: 'Unavailable project',
    missingRole: 'Unavailable role',
    cancel: 'Cancel',
    refresh: 'Refresh role and project catalog (keep input)'
  },
  zh: {
    title: '项目与岗位档案',
    project: '业务项目',
    unassigned: '未归属项目',
    projectHelp: '项目归属与执行工作区独立设置。',
    roles: '岗位',
    moreRoles: '选择其他岗位',
    noRoleSelected: '尚未选择岗位。',
    duties: '补充职责',
    add: '添加项目归属',
    remove: '移除归属',
    boundary: '岗位和职责会用于支持的原生会话任务指导，不授予权限，也不覆盖系统和仓库规则。',
    newRole: '新增岗位',
    editRole: '编辑岗位',
    roleName: '岗位名称',
    roleDuties: '岗位职责',
    save: '保存档案',
    saveRole: '保存岗位',
    saving: '保存中…',
    saved: '档案已保存',
    loading: '正在加载档案…',
    unavailable: '当前运行时不支持项目与岗位设置。',
    conflict: '档案已被其他窗口修改。已保留你的输入，请重新载入最新档案后再编辑。',
    roleConflict: '岗位目录已更新。已保留你的输入，请重新载入目录后再试。',
    reload: '载入最新档案（替换未保存输入）',
    failed: '保存失败，已保留你的输入。',
    duplicateRole: '该岗位名称已存在。',
    referenceInUse: '移除归属前，请在组织图中停用活动管理／协作关系。你的输入已保留。',
    missingProject: '项目不可用',
    missingRole: '岗位不可用',
    cancel: '取消',
    refresh: '刷新岗位与项目目录（保留输入）'
  }
} as const

export function profileCopy(key: keyof typeof COPY.en): string {
  const locale = i18n.language === 'zh' ? 'zh' : 'en'
  return translate(`agentStudio.profile.${key}`, COPY[locale][key])
}

export function profileFailure(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('managed_agent_role_template_invalid')) {
    return roleTemplateCopy('selectionInvalid')
  }
  if (message.includes('managed_agent_role_template_unsupported')) {
    return roleTemplateCopy('selectionUnsupported')
  }
  if (message.includes('managed_agent_organization_reference_in_use')) {
    return profileCopy('referenceInUse')
  }
  if (message.includes('profile_revision_conflict')) {
    return profileCopy('conflict')
  }
  if (message.includes('directory_revision_conflict')) {
    return profileCopy('roleConflict')
  }
  if (message.includes('role_name_conflict')) {
    return profileCopy('duplicateRole')
  }
  return profileCopy('failed')
}
