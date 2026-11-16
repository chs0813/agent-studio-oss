import { isNativeChatSupportedAgent } from '@/lib/native-chat-supported-agent'
import { buildAiVaultResumeStartupForWorktree } from '@/lib/ai-vault-resume-command'
import {
  launchAiVaultSessionInNewTab,
  type LaunchAiVaultSessionInNewTabResult
} from '@/lib/launch-ai-vault-session'
import { launchAgentInNewTab } from '@/lib/launch-agent-in-new-tab'
import { useAppStore } from '@/store'
import { isResumableTuiAgent } from '../../../../shared/agent-session-resume'
import { isTuiAgent } from '../../../../shared/tui-agent-config'
import type { ManagedAgentInstance } from './managed-agent-registry'
import { MANAGED_CODEX_READONLY_LAUNCH_ARGV } from '../../../../shared/managed-agent-types'
import { hasLiveAgentProcessForTab } from './agent-session-directory-helpers'

type LaunchResult =
  | ReturnType<typeof launchAgentInNewTab>
  | LaunchAiVaultSessionInNewTabResult
  | null
type ExistingManagedAgentTab = { worktreeId: string; tab: { id: string } }

export function managedAgentLaunchArgs(
  instance: Pick<ManagedAgentInstance, 'system' | 'codexSandboxMode'>
): string | undefined {
  // The native CLI keeps its own model; only the user's explicit read-only choice is carried.
  return instance.system === 'codex' && instance.codexSandboxMode === 'read-only'
    ? MANAGED_CODEX_READONLY_LAUNCH_ARGV.join(' ')
    : undefined
}

export async function resolveReusableManagedAgentTab<T extends ExistingManagedAgentTab>(
  existing: T | undefined,
  system: ManagedAgentInstance['system'],
  isLive: typeof hasLiveAgentProcessForTab = hasLiveAgentProcessForTab
): Promise<T | null> {
  if (!existing) {
    return null
  }
  return (await isLive(system, existing.tab.id)) ? existing : null
}

export function enableNativeChatIfNeeded(
  instance: ManagedAgentInstance,
  current: ReturnType<typeof useAppStore.getState>
): Promise<void> {
  if (
    !isNativeChatSupportedAgent(instance.system) ||
    current.settings?.experimentalNativeChat === true
  ) {
    return Promise.resolve()
  }
  return current.updateSettings({
    experimentalNativeChat: true,
    openAgentTabsInChatByDefault: true
  })
}

export async function launchManagedAgent(
  instance: ManagedAgentInstance,
  worktreeId: string
): Promise<LaunchResult> {
  if (!isTuiAgent(instance.system)) {
    return null
  }
  if (!instance.providerSession || !isResumableTuiAgent(instance.system)) {
    return launchAgentInNewTab({
      agent: instance.system,
      worktreeId,
      managedAgentId: instance.id,
      agentArgs: managedAgentLaunchArgs(instance),
      launchSource: 'sidebar'
    })
  }

  const current = useAppStore.getState()
  await enableNativeChatIfNeeded(instance, current)
  const startup = buildAiVaultResumeStartupForWorktree({
    agentArgsOverride: managedAgentLaunchArgs(instance),
    state: useAppStore.getState(),
    worktreeId,
    session: {
      agent: instance.system,
      sessionId: instance.providerSession.id,
      cwd: instance.workspacePath,
      codexHome: null,
      filePath: instance.providerSession.transcriptPath ?? '',
      resumeCommand: ''
    }
  })
  return launchAiVaultSessionInNewTab({
    agent: instance.system,
    worktreeId,
    providerSession: instance.providerSession,
    ...startup
  })
}
