import { expect, it } from 'vitest'
import { AI_VAULT_AGENTS } from './ai-vault-types'
import { isResumableTuiAgent } from './agent-session-resume'
import { managedAgentRoleTemplateCapability } from './managed-agent-role-template-catalog'
import { isNativeChatSendSupportedAgent } from './native-chat-agent-support'
import { isRoomNativeProvider } from './room-v2-conversation-types'
import { isRuntimeSystem } from './session-runtime-types'
import { supportsStudioWorkspaceSystem } from './studio-agent-workspace'
import { HireSystemSchema } from './studio-hire-request'

it('offers OpenCode in native chat, historical sessions, rooms and managed staffing', () => {
  expect(isNativeChatSendSupportedAgent('opencode')).toBe(true)
  expect(AI_VAULT_AGENTS).toContain('opencode')
  expect(isRuntimeSystem('opencode')).toBe(true)
  expect(isResumableTuiAgent('opencode')).toBe(true)
  expect(isRoomNativeProvider('opencode')).toBe(true)
  expect(HireSystemSchema.parse('opencode')).toBe('opencode')
  expect(supportsStudioWorkspaceSystem('opencode')).toBe(true)
  expect(managedAgentRoleTemplateCapability('opencode')).toBe('per-turn-context')
})
