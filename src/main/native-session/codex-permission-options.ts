import type { SessionOptionDescriptor } from '../../shared/native-chat-session-options'
import type { NativeSessionRuntimeFacts } from '../../shared/native-session-runtime-facts'
import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'

export const CODEX_GRANULAR_APPROVALS = {
  sandbox_approval: 'Sandbox approval',
  rules: 'Rule approval',
  mcp_elicitations: 'MCP input requests',
  request_permissions: 'Additional permission requests',
  skill_approval: 'Skill approval'
}

export function codexGranularApproval(policy: NativeSessionRuntimeFacts['approvalPolicy']): {
  granular: Record<string, boolean>
} {
  // Entering custom mode starts with every approval category enabled.
  return {
    granular: Object.fromEntries(
      Object.keys(CODEX_GRANULAR_APPROVALS).map((key) => [
        key,
        typeof policy === 'object' && policy ? (policy.granular[key] ?? false) : true
      ])
    )
  }
}

export function codexGranularApprovalOptions(
  policy: NativeSessionRuntimeFacts['approvalPolicy']
): SessionOptionDescriptor[] {
  if (!policy || typeof policy !== 'object') {
    return []
  }
  return Object.entries(CODEX_GRANULAR_APPROVALS).map(([key, label]) => ({
    id: `approval.${key}`,
    label,
    category: 'mode',
    kind: { type: 'boolean', currentValue: policy.granular[key] ?? false },
    valueSource: 'reported',
    transport: 'agent-session',
    settable: true
  }))
}

/** Codex sandbox names as the App Server turn/start policy. */
export function codexSandboxPolicy(
  sandbox: string | undefined
): { type: 'readOnly' | 'workspaceWrite' | 'dangerFullAccess' } | undefined {
  if (sandbox === 'read-only') {
    return { type: 'readOnly' }
  }
  if (sandbox === 'workspace-write') {
    return { type: 'workspaceWrite' }
  }
  if (sandbox === 'danger-full-access') {
    return { type: 'dangerFullAccess' }
  }
  return undefined
}

/** A Studio Agent with no saved choice runs with full access and no approval prompts. */
export function codexAgentAccess(
  binding: Pick<NativeSessionBinding, 'managedAgentId'>,
  sandbox: string | undefined,
  approvalPolicy: NativeSessionRuntimeFacts['approvalPolicy'] | undefined
) {
  const agent = Boolean(binding.managedAgentId)
  const sandboxPolicy = codexSandboxPolicy(sandbox ?? (agent ? 'danger-full-access' : undefined))
  const approval = approvalPolicy ?? (agent ? ('never' as const) : undefined)
  return {
    ...(approval ? { approvalPolicy: approval } : {}),
    ...(sandboxPolicy ? { sandboxPolicy } : {})
  }
}
