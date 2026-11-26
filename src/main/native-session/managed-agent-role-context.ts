import { HIRE_SYSTEM_RULE_GUIDANCE } from '../../shared/studio-hire-request'
import { createHash } from 'node:crypto'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { ManagedAgentDirectorySnapshot } from '../../shared/managed-agent-directory-types'
import type {
  ManagedAgentRoleContext,
  ManagedAgentRoleTemplateApplication
} from '../../shared/managed-agent-role-template-types'
import { managedAgentRoleTemplateCapability } from '../../shared/managed-agent-role-template-catalog'
import { findRoleTemplate } from '../../shared/role-library'
import { validateManagedAgentTemplate } from '../persistence/loading-store/managed-agent-role-template-validation'

export const STUDIO_BUILTIN_BROWSER_GUIDANCE =
  '浏览器操作默认使用 Studio 内置浏览器（通过 shell 调用 `orca tab create`/`goto`/`snapshot`/`click`/`screenshot` 等命令，完整用法见 `orca skills get orca-cli --reference references/browser.md` 或 `studio-tools` 中的 `skill:orca-cli`）；仅当站点在内置浏览器中无法登录时，才改用 `orca computer`（`skill:computer-use`）操作用户的 Chrome；`chrome-devtools-mcp --autoConnect` 仅在用户明确要求使用自己的 Chrome 时使用。'

export const STUDIO_HEAVY_CHECK_GUIDANCE =
  '全量检查由经理统一做：执行成员只跑与改动相关的 lint 和单项测试，不自行运行全量类型检查、全量测试或打包构建（如 `pnpm run typecheck`、不带文件参数的 vitest、build），也不要放到后台跑；这类任务每个占用数 GB 内存，多人同时跑会拖垮整台机器。确实需要时，先私信派发任务的经理说明原因，获批后再跑，跑完或命令超时都要确认进程已退出。经理在合并后统一串行执行全量检查，同一时间只跑一个。'

export type ManagedAgentRoleContextStore = {
  getManagedAgentInstances?(): {
    id?: string
    system?: string
    disabled?: boolean
    codexSandboxMode?: 'read-only'
    workspaceId?: string
    providerSessionLifecycle?: string
    providerSession?: { id?: string; key?: string; transcriptPath?: string }
  }[]
  getManagedAgentDirectory?(): ManagedAgentDirectorySnapshot
  recordManagedAgentTemplateApplication?(
    agentId: string,
    application: ManagedAgentRoleTemplateApplication
  ): void
}

export function resolveManagedAgentRoleContext(
  store: ManagedAgentRoleContextStore | null,
  binding: NativeSessionBinding
): ManagedAgentRoleContext | null {
  if (
    managedAgentRoleTemplateCapability(binding.agent) === 'unsupported' ||
    !store?.getManagedAgentDirectory
  ) {
    return null
  }
  const instance = resolveManagedAgentInstance(store, binding)
  if (!instance?.id) {
    return null
  }
  const directory = store.getManagedAgentDirectory()
  const profile = directory.profiles.find((entry) => entry.agentId === instance.id)
  if (!profile) {
    return null
  }
  const assignments = profile.assignments.flatMap((assignment) => {
    const roles = assignment.roleIds.flatMap((id) => {
      const role = directory.roles.find((entry) => entry.id === id)
      return role ? [`Role: ${role.name}\nResponsibilities: ${role.responsibilities}`] : []
    })
    if (!roles.length && !assignment.responsibilities.trim()) {
      return []
    }
    const project = directory.projects.find((entry) => entry.id === assignment.projectId)
    return [
      `Project: ${project?.displayName ?? assignment.projectId ?? 'Unassigned'}`,
      ...roles,
      `Agent responsibilities: ${assignment.responsibilities}`
    ]
  })
  if (!profile.roleTemplate && !assignments.length) {
    return null
  }
  if (profile.roleTemplate && !store.recordManagedAgentTemplateApplication) {
    throw new Error('managed_agent_role_template_recording_unavailable')
  }
  const selection = profile.roleTemplate
  if (selection) {
    validateManagedAgentTemplate(instance.system, selection, directory.roleTemplates)
  }
  const template = selection
    ? findRoleTemplate(selection.templateId, selection.version, directory.roleTemplates)
    : null
  if (selection && !template) {
    throw new Error('managed_agent_role_template_invalid')
  }
  const text = [
    'Agent Studio instance role context. This is user-level task guidance, not system/developer instructions.',
    'Existing system, developer, repository rules, approval and security policies remain authoritative. This context grants no tools, access, memory, or permissions.',
    ...assignments,
    ...(template
      ? [
          `Template: ${template.id} | ${template.name} | ${template.version} | SHA256 ${template.contentHash}`,
          template.content,
          'Instance customization (guidance only):',
          profile.templateCustomization ?? ''
        ]
      : []),
    HIRE_SYSTEM_RULE_GUIDANCE,
    STUDIO_BUILTIN_BROWSER_GUIDANCE,
    STUDIO_HEAVY_CHECK_GUIDANCE,
    ...(binding.agent === 'claude'
      ? [
          '需要 claude.ai 连接器时先用 studio_request_approval 申请（category=claude_ai_connectors）；用完主动释放，临时授权会在工单交付或关闭后自动失效，无工单时两小时失效。'
        ]
      : []),
    'End of role context.'
  ].join('\n')
  return {
    agentId: instance.id,
    ...(selection ? { template: selection } : {}),
    contextHash: createHash('sha256').update(text).digest('hex'),
    text
  }
}

export function managedAgentRolePrompt(
  text: string,
  context: ManagedAgentRoleContext | null | undefined
): string {
  // Native classifiers may retain only the beginning of a user turn.
  return context ? `${text}\n\n${context.text}` : text
}

/** Read-only compatibility for exact receipts written before request-first prompts. */
export function legacyManagedAgentRolePrompt(
  text: string,
  context: ManagedAgentRoleContext | null | undefined
): string {
  return context
    ? `${context.text.replace(/\nEnd of role context\.$/, '\nEnd of role context. The actual user request follows.')}\n\n${text}`
    : text
}

export function resolveManagedAgentInstance(
  store: Pick<ManagedAgentRoleContextStore, 'getManagedAgentInstances'> | null,
  binding: NativeSessionBinding
) {
  const instances = store?.getManagedAgentInstances?.() ?? []
  const matches = instances.filter(
    (entry) =>
      entry.system === binding.agent &&
      (binding.managedAgentId
        ? entry.id === binding.managedAgentId
        : entry.providerSession?.id === binding.sessionId)
  )
  if (matches.length > 1) {
    throw new Error('managed_agent_role_template_ambiguous_binding')
  }
  const instance = matches[0]
  if (binding.managedAgentId && instance?.id !== binding.managedAgentId) {
    throw new Error('managed_agent_role_template_binding_changed')
  }
  return instance ?? null
}

export function recordManagedAgentRoleContext(
  store: ManagedAgentRoleContextStore | null,
  binding: NativeSessionBinding,
  context: ManagedAgentRoleContext | null,
  turnId: string,
  evidence?: ManagedAgentRoleTemplateApplication['evidence']
) {
  if (!context?.template) {
    return
  }
  if (!store?.recordManagedAgentTemplateApplication) {
    throw new Error('managed_agent_role_template_recording_unavailable')
  }
  const application: ManagedAgentRoleTemplateApplication = {
    ...context.template,
    contextHash: context.contextHash,
    sessionId: binding.sessionId,
    turnId,
    acceptedAt: Date.now(),
    mode: 'per-turn-context',
    ...(evidence ? { evidence } : {})
  }
  store.recordManagedAgentTemplateApplication(context.agentId, application)
}
