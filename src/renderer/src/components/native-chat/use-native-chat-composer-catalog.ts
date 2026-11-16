import { useMemo } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import { getVerifiedNativeChatCommands } from '../../../../shared/native-chat-agent-profiles'
import type { SlashCommandSuggestion } from '../../../../shared/native-chat-slash-commands'

export type NativeChatComposerCatalog = {
  agentCommands: readonly SlashCommandSuggestion[]
  sessionSkillNames: readonly string[] | undefined
}

/** What the `/` menu offers on the PTY lane: the curated per-agent catalog. */
export function useNativeChatComposerCatalog(agent: AgentType): NativeChatComposerCatalog {
  const agentCommands = useMemo(() => getVerifiedNativeChatCommands(agent), [agent])
  return { agentCommands, sessionSkillNames: undefined }
}
