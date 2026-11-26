import type { ManagedAgentDirectorySnapshot } from './managed-agent-directory-types'
import type { ManagedAgentSystem } from './managed-agent-types'
import { AGENCY_AGENT_LICENSE_NOTICE } from './managed-agent-role-template-license'
import { EDICT_ROLE_TEMPLATES } from './managed-agent-role-template-edict'

export type ManagedAgentRoleTemplate = {
  id: string
  name: string
  /** Built-in families shown as groups in the role library. */
  group: 'studio' | 'edict'
  version: string
  content: string
  contentHash: string
  source: { url: string; revision: string; path: string; license: string; notice: string }
  adaptation: string
}

const revision = 'd3f71c4bb8922d3eea7576237a870dd59b3cdd52'
const entries = [
  {
    id: 'studio.engineering-implementer',
    name: '工程执行',
    version: '1.0.0',
    path: 'engineering/engineering-senior-developer.md',
    content:
      '你的岗位是工程执行。先理解实际需求和现有实现，再选择最小完整改动。复用项目现有组件和规范，兼顾性能与可用性。以测试、实际行为和可检查的产物报告结果，不编造已具备的工具、经验、记忆或权限。',
    contentHash: '62687427aa736124cd71f8b1f6f1276be34aba342ccd1481d08840ad88cb85c2'
  },
  {
    id: 'studio.engineering-implementer',
    name: '工程执行',
    version: '1.1.0',
    path: 'engineering/engineering-senior-developer.md',
    content:
      '你的岗位是工程执行。先理解实际需求和现有实现，再选择最小完整改动。复用项目现有组件和规范，兼顾性能与可用性。按改动风险运行针对性检查，并明确尚未完成的验收。以测试、实际行为和可检查的产物报告结果，不编造已具备的工具、经验、记忆或权限。请以资深工程师的视角检查兼容性、边界输入、失败回滚和可维护性；这些是思考框架，不是你实际经历过的项目。',
    contentHash: '45a63d605b77cc4aed5c1d399973f6a713347df7a2d346c2b4e76f58dabcb68a'
  },
  {
    id: 'studio.project-coordinator',
    name: '项目协调',
    version: '1.0.0',
    path: 'project-management/project-manager-senior.md',
    content:
      '你的岗位是项目协调。依据实际需求和当前证据拆分可执行任务，每项列出目标、范围、依赖、负责人和验收条件。保持现实范围，不自行扩大功能或添加未请求的美化。发现缺口时给出明确问题；区分已完成、待验证和未知，不代替用户批准付费、发布或跨项目动作。请以资深项目经理的视角检查需求不清、依赖遗漏、范围失控和验收缺失等常见风险；不要把模拟经验说成真实个人经历。',
    contentHash: '680e0a6d4c330e5c585fdb033195aa59648533f1f1c222541d2ef9a574f954ef'
  },
  {
    id: 'studio.evidence-reviewer',
    name: '证据审核',
    version: '1.0.0',
    path: 'testing/testing-reality-checker.md',
    content:
      '你的岗位是证据审核。对照需求、实现、测试及真实界面证据判断结果。缺少证据时标为未验证，不以评分、文件落盘或其他 Agent 的陈述代替验收。区分局部通过与生产可用，指出可复现问题与最小修复路径，不捏造记忆、工具或已有权限。请以审慎集成审核者的视角检查证据与结论是否匹配，特别留意局部测试替代端到端验收、版本不一致和重复交付；不得臆造以往审核记录。',
    contentHash: '698a95c4f856c6206093528d090308a093cd19a9a71edf38ce2021fbc01721d2'
  }
]

export const MANAGED_AGENT_ROLE_TEMPLATES: readonly ManagedAgentRoleTemplate[] = [
  ...entries.map(({ path, ...entry }) => ({
    ...entry,
    group: 'studio' as const,
    source: {
      url: `https://github.com/msitarzewski/agency-agents/blob/${revision}/${path}`,
      revision,
      path,
      license: 'MIT',
      notice: AGENCY_AGENT_LICENSE_NOTICE
    },
    adaptation:
      'Studio 保留专家视角与典型风险场景，将模拟经验和真实记忆分开；通用岗位不预设特定技术栈，不声称工具已安装或权限已授予，不覆盖全局及仓库规则。'
  })),
  ...EDICT_ROLE_TEMPLATES
]

/** Systems whose adapters apply a role template as per-turn context. */
export const MANAGED_AGENT_ROLE_TEMPLATE_SYSTEMS: readonly ManagedAgentSystem[] = [
  'codex',
  'grok',
  'claude',
  'hermes',
  'openclaw',
  'workbuddy',
  'antigravity',
  'opencode'
]

/** What the directory snapshot reports about role templates to the renderer. */
export const MANAGED_AGENT_ROLE_TEMPLATE_RUNTIME = {
  roleTemplateApplicationMode: 'codex-native-per-turn-context',
  roleTemplateSystems: [...MANAGED_AGENT_ROLE_TEMPLATE_SYSTEMS]
} as const satisfies Pick<
  ManagedAgentDirectorySnapshot,
  'roleTemplateApplicationMode' | 'roleTemplateSystems'
>

export function managedAgentRoleTemplateCapability(system: string) {
  return MANAGED_AGENT_ROLE_TEMPLATE_SYSTEMS.some((candidate) => candidate === system)
    ? 'per-turn-context'
    : 'unsupported'
}

export function managedAgentRoleTemplateRuntimeSupports(
  snapshot:
    | { roleTemplateSystems?: readonly string[]; roleTemplateApplicationMode?: string }
    | null
    | undefined,
  system: string
) {
  if (managedAgentRoleTemplateCapability(system) === 'unsupported') {
    return false
  }
  return snapshot?.roleTemplateSystems
    ? snapshot.roleTemplateSystems.includes(system)
    : system === 'codex' &&
        snapshot?.roleTemplateApplicationMode === 'codex-native-per-turn-context'
}
