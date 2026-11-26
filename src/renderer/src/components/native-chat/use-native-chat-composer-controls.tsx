import { useMemo, useState } from 'react'
import { useAppStore } from '../../store'
import { nativeChatWorkspaceId } from './native-chat-workspace-id'
import type { NativeChatComposerProps } from './native-chat-composer-types'
import type { NativeSessionCommand } from '../../../../shared/native-session-controls'
import { getTextDrivenNativeChatCommands } from '../../../../shared/native-chat-agent-profiles'
import { useNativeChatProviderControls } from './use-native-chat-provider-controls'
import { useNativeChatComposerCatalog } from './use-native-chat-composer-catalog'
import { NativeChatProviderCommandDialog } from './NativeChatProviderCommandDialog'
import { NativeChatProviderApprovals } from './NativeChatProviderApprovals'

type Input = Pick<
  NativeChatComposerProps,
  | 'agent'
  | 'terminalTabId'
  | 'sessionId'
  | 'managedAgentId'
  | 'agentInstanceId'
  | 'cwd'
  | 'transcriptPath'
  | 'useNativeProviderTransport'
> & {
  insertCommand(name: string): void
  reportError(message: string): void
}

export function useNativeChatComposerControls(input: Input) {
  const {
    agent,
    sessionId,
    managedAgentId,
    agentInstanceId,
    cwd,
    transcriptPath,
    useNativeProviderTransport
  } = input
  const workspaceId = useAppStore((state) => nativeChatWorkspaceId(state, input.terminalTabId))
  const binding = useMemo(
    () =>
      useNativeProviderTransport && sessionId
        ? {
            agent,
            sessionId,
            managedAgentId,
            agentInstanceId,
            cwd,
            transcriptPath,
            ...(workspaceId ? { workspaceId } : {})
          }
        : null,
    [
      agent,
      sessionId,
      managedAgentId,
      agentInstanceId,
      cwd,
      workspaceId,
      transcriptPath,
      useNativeProviderTransport
    ]
  )
  const controls = useNativeChatProviderControls(binding)
  const [dialog, setDialog] = useState<{
    binding: typeof binding
    command: NativeSessionCommand
  } | null>(null)
  const command = dialog?.binding === binding ? dialog?.command : null
  const { agentCommands } = useNativeChatComposerCatalog(agent)
  const commands =
    controls.snapshot?.commands ??
    (useNativeProviderTransport ? getTextDrivenNativeChatCommands(agent) : agentCommands)
  return {
    ...controls,
    header: (
      <>
        {command ? (
          <NativeChatProviderCommandDialog
            command={command}
            close={() => setDialog(null)}
            run={controls.runCommand}
          />
        ) : null}
        {controls.snapshot?.approvals.length ? (
          <NativeChatProviderApprovals
            approvals={controls.snapshot.approvals}
            respond={controls.respondApproval}
            acknowledge={controls.acknowledgeApproval}
          />
        ) : null}
      </>
    ),
    menuActions: {
      commands: commands.filter((entry) =>
        ['goal', 'plan', 'feedback', 'compact', 'export'].includes(entry.name)
      ),
      onCommand: (name: string) => {
        const command = controls.snapshot?.commands.find((entry) => entry.name === name)
        if (command?.input === 'text') {
          setDialog({ binding, command })
        } else if (command && command.input !== 'prompt') {
          void controls
            .runCommand(name)
            .catch((error: unknown) =>
              input.reportError(error instanceof Error ? error.message : String(error))
            )
        } else {
          input.insertCommand(name)
        }
      }
    }
  }
}
