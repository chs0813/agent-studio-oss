import { useCallback, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import type { AgentType } from '../../../../shared/agent-status-types'
import type { HistoryState } from './native-chat-composer-state'
import { pushHistory } from './native-chat-composer-state'
import { useAppStore } from '../../store'
import { nativeChatWorkspaceId } from './native-chat-workspace-id'
import { structureCopy } from '@/i18n/managed-agent-structure-copy'
import type { NativeSessionAttachment } from '../../../../shared/native-session-attachments'
import type { NativeChatComposerImageAttachment } from './NativeChatComposerField'
import {
  parseSlashDraft,
  routeNativeChatSlashDraft,
  type NativeChatSlashRoute
} from '../../../../shared/native-chat-slash-dispatch'
import { translate } from '@/i18n/i18n'
import { renewNativeChatSession } from './native-chat-session-renew'

type SlashTarget = {
  agent: AgentType
  sessionId: string
  managedAgentId?: string | null
  agentInstanceId?: string | null
  cwd?: string | null
  transcriptPath?: string | null
  tabId: string
}

/** Turns a renew refusal into words the reader can act on; unknown reasons pass through. */
function renewFailureMessage(reason: string): string {
  if (reason === 'native_session_renew_requires_managed_agent') {
    return translate(
      'agentStudio.nativeChat.renewNeedsAgent',
      'This chat is not tied to an Agent, so Studio cannot start a new session here. Open the Agent from the directory and try again.'
    )
  }
  if (reason === 'native_session_renew_unsupported_agent') {
    return translate(
      'agentStudio.nativeChat.renewUnsupportedAgent',
      'This Agent cannot start a new session here.'
    )
  }
  return reason
}

/** `/add-dir` refusals in words the reader can act on; other errors return null. */
function addDirFailureMessage(message: string): string | null {
  if (message.includes('native_add_dir_path_required')) {
    return translate(
      'agentStudio.nativeChat.addDirPathRequired',
      'Type the folder after the command, e.g. /add-dir ~/Documents/project.'
    )
  }
  const missing = /native_add_dir_not_directory:(.+)$/.exec(message)
  if (missing?.[1]) {
    return translate('agentStudio.nativeChat.addDirNotFound', 'No folder exists at {{path}}.', {
      path: missing[1]
    })
  }
  if (message.includes('native_session_command_unsupported')) {
    return translate(
      'agentStudio.nativeChat.addDirUnsupported',
      'This system cannot add a working folder in Studio chat. Write the full path in your message instead.'
    )
  }
  return null
}

/** Runs a host-owned slash command; resolves to a user-facing error, or null on success. */
async function runNativeChatSlashRoute(
  route: Exclude<NativeChatSlashRoute, { kind: 'text' }>,
  target: SlashTarget
): Promise<string | null> {
  try {
    if (route.kind === 'renew') {
      const renewed = await renewNativeChatSession({
        agent: target.agent,
        managedAgentId: target.managedAgentId,
        tabId: target.tabId,
        cwd: target.cwd
      })
      return renewed.ok ? null : renewFailureMessage(renewed.reason)
    }
    await window.api.nativeChat.runCommand(
      {
        agent: target.agent,
        sessionId: target.sessionId,
        ...(target.managedAgentId ? { managedAgentId: target.managedAgentId } : {}),
        ...(target.agentInstanceId ? { agentInstanceId: target.agentInstanceId } : {}),
        ...(target.cwd ? { cwd: target.cwd } : {}),
        ...(target.transcriptPath ? { transcriptPath: target.transcriptPath } : {})
      },
      route.name,
      route.argument || undefined
    )
    return null
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const addDirError = route.name === 'add-dir' ? addDirFailureMessage(message) : null
    if (addDirError) {
      return addDirError
    }
    return message.includes('native_session_command_unsupported')
      ? translate(
          'agentStudio.nativeChat.slashCommandUnsupported',
          '{{name}} is a terminal-only command and is not available in Studio chat.',
          { name: `/${route.name}` }
        )
      : message
  }
}

function imageMimeType(
  path: string
): Extract<NativeSessionAttachment, { kind: 'image' }>['mimeType'] {
  const extension = path.match(/\.([^.\\/]+)$/)?.[1]?.toLowerCase()
  switch (extension) {
    case 'png':
      return 'image/png'
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg'
    case 'gif':
      return 'image/gif'
    case 'webp':
      return 'image/webp'
    case undefined:
    default:
      throw new Error('native_attachment_image_type_unsupported')
  }
}

export function nativeProviderImageAttachments(
  attachments: readonly NativeChatComposerImageAttachment[]
): NativeSessionAttachment[] {
  return attachments.map((attachment) => {
    if (attachment.pending || !attachment.path) {
      throw new Error('native_attachment_image_pending')
    }
    return { kind: 'image', path: attachment.path, mimeType: imageMimeType(attachment.path) }
  })
}

export function useNativeChatProviderComposerSend(args: {
  enabled: boolean
  agent: AgentType
  sessionId: string | null | undefined
  managedAgentId?: string | null
  agentInstanceId?: string | null
  cwd?: string | null
  transcriptPath?: string | null
  terminalTabId: string
  draft: string
  /** Kept during Composer migration; provider sends require the structured list. */
  attachmentCount?: number
  imageAttachments?: readonly NativeChatComposerImageAttachment[]
  fileAttachments?: readonly NativeSessionAttachment[]
  onAttachmentsAccepted?: () => void
  onOptimisticSend?: (text: string) => string | undefined
  onOptimisticSendCanceled?: (pendingId: string) => void
  setDraft: (next: string | ((previous: string) => string)) => void
  setCaret: Dispatch<SetStateAction<number>>
  setHistory: Dispatch<SetStateAction<HistoryState>>
  setNotice: Dispatch<SetStateAction<string | null>>
  clearSkillOrigin: () => void
}): { send: () => void; sending: boolean } {
  const [sending, setSending] = useState(false)
  const inFlight = useRef(false)
  const send = useCallback(() => {
    const imageAttachments = args.imageAttachments ?? []
    const fileAttachments = args.fileAttachments ?? []
    const attachmentCount = args.attachmentCount ?? imageAttachments.length + fileAttachments.length
    if (!args.enabled || !args.sessionId) {
      // Why: a slash command typed into a chat that cannot take it yet used to vanish without a
      // word, which reads as a broken command. Say it was not run; plain messages keep the old
      // behaviour because their own controls already show why sending is off.
      if (parseSlashDraft(args.draft)) {
        args.setNotice(
          translate(
            'agentStudio.nativeChat.slashCommandNotReady',
            'This chat is not ready yet, so the command was not run. Wait for it to connect and try again.'
          )
        )
      }
      return
    }
    if (inFlight.current || (!args.draft.trim() && attachmentCount === 0)) {
      return
    }
    if (
      attachmentCount > 0 &&
      imageAttachments.length + fileAttachments.length !== attachmentCount
    ) {
      args.setNotice('The selected attachments are not ready to send.')
      return
    }
    let attachments: NativeSessionAttachment[]
    try {
      attachments = [...nativeProviderImageAttachments(imageAttachments), ...fileAttachments]
    } catch (error) {
      args.setNotice(error instanceof Error ? error.message : String(error))
      return
    }
    const text = args.draft
    const sessionId = args.sessionId
    inFlight.current = true
    setSending(true)
    args.setNotice(null)
    const restoreRejectedSend = (error: string): void => {
      if (error === 'antigravity_cli_session_read_only') {
        args.setNotice(
          translate(
            'agentStudio.nativeChat.antigravityCliReadOnly',
            "This conversation was made in Antigravity's own app and is read-only here. Start a new Antigravity chat to continue."
          )
        )
        return
      }
      args.setNotice(
        error === 'managed_agent_disabled' ? structureCopy('agentDisabledSend') : error
      )
    }
    // Why: a provider chat has no TUI, so a slash command that is not the agent's to expand would
    // reach the model as literal prose. Route it once here for every agent and command.
    const route = attachmentCount === 0 ? routeNativeChatSlashDraft(args.agent, text) : null
    if (route && route.kind !== 'text') {
      void runNativeChatSlashRoute(route, {
        agent: args.agent,
        sessionId,
        managedAgentId: args.managedAgentId,
        agentInstanceId: args.agentInstanceId,
        cwd: args.cwd,
        transcriptPath: args.transcriptPath,
        tabId: args.terminalTabId
      })
        .then((error) => {
          if (error) {
            restoreRejectedSend(error)
            return
          }
          args.setDraft((current) => (current === text ? '' : current))
          args.setCaret(0)
          args.setHistory((previous) => pushHistory(previous, text))
          args.clearSkillOrigin()
          if (route.kind === 'host' && route.name === 'add-dir') {
            args.setNotice(
              translate(
                'agentStudio.nativeChat.addDirAdded',
                'Added {{path}}. The agent can use it from your next message.',
                { path: route.argument }
              )
            )
          }
        })
        .finally(() => {
          inFlight.current = false
          setSending(false)
        })
      return
    }
    const workspaceId = nativeChatWorkspaceId(useAppStore.getState(), args.terminalTabId)
    void window.api.nativeChat
      .send(args.agent, sessionId, text, {
        clientRequestId: crypto.randomUUID(),
        ...(workspaceId ? { workspaceId } : {}),
        ...(attachments.length > 0 ? { attachments } : {}),
        ...(args.managedAgentId ? { managedAgentId: args.managedAgentId } : {}),
        ...(args.cwd ? { cwd: args.cwd } : {}),
        ...(args.transcriptPath ? { transcriptPath: args.transcriptPath } : {}),
        ...(args.agentInstanceId ? { agentInstanceId: args.agentInstanceId } : {})
      })
      .then((result) => {
        if (!result.ok) {
          restoreRejectedSend(result.error)
          return
        }
        args.setDraft((current) => (current === text ? '' : current))
        args.setCaret(0)
        args.setHistory((previous) => pushHistory(previous, text))
        args.onAttachmentsAccepted?.()
        args.clearSkillOrigin()
        useAppStore.getState().clearNativeChatLaunchDraft(args.terminalTabId)
      })
      .catch((error: unknown) => {
        restoreRejectedSend(error instanceof Error ? error.message : String(error))
      })
      .finally(() => {
        inFlight.current = false
        setSending(false)
      })
  }, [args])
  return { send, sending }
}
