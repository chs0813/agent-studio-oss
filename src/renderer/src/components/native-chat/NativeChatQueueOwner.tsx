import type { NativeChatQueueSnapshot } from '../../../../shared/native-chat-message-queue'
import { FLOATING_TERMINAL_WORKTREE_ID } from '../../../../shared/constants'
import { isSessionAgent } from '../../../../shared/session-agent'
import { Button } from '../ui/button'
import { translate } from '@/i18n/i18n'
import { openAgentChatSession } from '../sessions/agent-chat-session'
import { readManagedAgentInstances } from '../sessions/managed-agent-registry'

export function NativeChatQueueOwner({
  owner,
  displayName
}: {
  owner: NonNullable<NativeChatQueueSnapshot['folderHolder']>
  displayName?: string
}): React.JSX.Element {
  function openOwner() {
    if (!isSessionAgent(owner.agent)) {
      return
    }
    const registered = readManagedAgentInstances().find(
      (agent) => agent.id === owner.managedAgentId
    )
    openAgentChatSession({
      agent: owner.agent,
      worktreeId: FLOATING_TERMINAL_WORKTREE_ID,
      providerSession:
        registered?.providerSession?.id === owner.sessionId
          ? registered.providerSession
          : { key: 'session_id', id: owner.sessionId },
      managedAgentId: owner.managedAgentId,
      cwd: owner.cwd,
      title: displayName ?? owner.agent
    })
  }
  return (
    <div className="mt-1 text-xs text-muted-foreground">
      <p className="break-all">
        {displayName ?? owner.agent} · {owner.cwd} · {owner.sessionId}
      </p>
      {isSessionAgent(owner.agent) ? (
        <Button variant="link" size="xs" className="h-auto px-0" onClick={openOwner}>
          {translate('agentStudio.nativeQueue.block.openSession', '查看占用会话')}
        </Button>
      ) : null}
    </div>
  )
}
