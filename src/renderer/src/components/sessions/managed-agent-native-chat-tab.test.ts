import { describe, expect, it } from 'vitest'
import { resolveManagedNativeChatStartupCwd } from './managed-agent-native-chat-tab'

describe('resolveManagedNativeChatStartupCwd', () => {
  it('prefers the Agent workspace and never returns an empty cwd', () => {
    expect(
      resolveManagedNativeChatStartupCwd({
        workspacePath: '/workspace/agent',
        worktreePath: '/workspace/current',
        defaultWorkspacePath: '/workspace/default'
      })
    ).toBe('/workspace/agent')
    expect(
      resolveManagedNativeChatStartupCwd({
        workspacePath: ' ',
        worktreePath: null,
        defaultWorkspacePath: '/workspace/default'
      })
    ).toBe('/workspace/default')
  })
})
