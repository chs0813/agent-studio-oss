import {
  readOnlyNativeSessionControls,
  type NativeSessionControlsSnapshot
} from '../../shared/native-session-controls'
import { ipcMain } from 'electron'
import { setStudioSessionControl } from '../studio-staffing/studio-session-model-policy'
import { z } from 'zod'
import {
  isNativeChatSendSupportedAgent,
  type NativeChatSendAgent
} from '../../shared/native-chat-agent-support'
import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'
import { toNativeSessionBinding } from '../native-chat/native-chat-session-binding'
import type { NativeChatControlsSnapshotCache } from '../native-chat/native-chat-controls-snapshot-cache'
import { isAntigravityCliOnlySession } from './antigravity-cli-sessions'

const bindingSchema = z.object({
  agent: z.custom<NativeChatSendAgent>(
    (value) => typeof value === 'string' && isNativeChatSendSupportedAgent(value)
  ),
  sessionId: z.string().min(1),
  sourceSessionId: z.string().min(1).optional(),
  managedAgentId: z.string().nullish(),
  agentInstanceId: z.string().nullish(),
  workspaceId: z.string().optional(),
  cwd: z.string().nullish(),
  transcriptPath: z.string().nullish(),
  model: z.string().nullish(),
  effort: z.string().nullish()
})
const readSchema = z.object({ binding: bindingSchema })
const optionSchema = readSchema.extend({
  id: z.string(),
  value: z.union([z.string(), z.boolean()])
})
const commandSchema = readSchema.extend({
  command: z.string(),
  argument: z.string().max(20000).optional()
})
const approvalSchema = readSchema.extend({ requestId: z.string(), optionId: z.string() })

/** Antigravity's own app/CLI conversations are history here; the ACP server cannot load them. */
function unlessHistory<T>(binding: NativeSessionBinding, history: T, run: () => T): T | Promise<T> {
  if (binding.agent !== 'antigravity') {
    return run()
  }
  return isAntigravityCliOnlySession(binding.sessionId).then((only) => (only ? history : run()))
}

export function registerNativeChatControlHandlers(
  adapters: ReadonlyMap<string, NativeSessionAdapter>,
  controlsCache: NativeChatControlsSnapshotCache | null = null,
  busy: (binding: NativeSessionBinding) => boolean = () => false
): void {
  const rememberControls = async (
    binding: NativeSessionBinding,
    pending: Promise<NativeSessionControlsSnapshot> | null
  ) => {
    const snapshot = await pending
    controlsCache?.remember(binding, snapshot)
    return snapshot
  }
  ipcMain.handle('nativeChat:acknowledgeApproval', (_event, raw: unknown) => {
    const args = readSchema.extend({ requestId: z.string() }).parse(raw)
    const binding = toNativeSessionBinding(args.binding)
    return adapters.get(binding.agent)?.acknowledgeSessionApproval?.(binding, args.requestId)
  })
  ipcMain.handle('nativeChat:getControls', (_event, raw: unknown) => {
    const { binding: input } = readSchema.parse(raw)
    const binding = toNativeSessionBinding(input)
    const adapter = adapters.get(binding.agent)
    const load = adapter?.getSessionControls?.bind(adapter)
    if (!load) {
      return null
    }
    return unlessHistory(binding, null, () =>
      controlsCache ? controlsCache.read(binding, load, busy(binding)) : load(binding)
    )
  })
  ipcMain.handle('nativeChat:refreshControls', (_event, raw: unknown) => {
    const { binding: input } = readSchema.parse(raw)
    const binding = toNativeSessionBinding(input)
    const adapter = adapters.get(binding.agent)
    if (busy(binding)) {
      const load = adapter?.getSessionControls?.bind(adapter)
      return load
        ? (controlsCache?.read(binding, load, true) ??
            load(binding).then(readOnlyNativeSessionControls))
        : null
    }
    return unlessHistory(binding, null, () =>
      rememberControls(
        binding,
        adapter?.refreshSessionControls?.(binding) ?? adapter?.getSessionControls?.(binding) ?? null
      )
    )
  })
  ipcMain.handle('nativeChat:setControl', (_event, raw: unknown) => {
    const args = optionSchema.parse(raw)
    const binding = toNativeSessionBinding(args.binding)
    const adapter = adapters.get(binding.agent)
    if (!adapter?.setSessionControl) {
      throw new Error('native_session_control_unsupported')
    }
    return unlessHistory(binding, null, () =>
      rememberControls(binding, setStudioSessionControl(binding, adapter, args.id, args.value))
    )
  })
  ipcMain.handle('nativeChat:runCommand', (_event, raw: unknown) => {
    const args = commandSchema.parse(raw)
    const binding = toNativeSessionBinding(args.binding)
    const adapter = adapters.get(binding.agent)
    if (!adapter?.runSessionCommand) {
      throw new Error('native_session_command_unsupported')
    }
    return adapter.runSessionCommand(binding, args.command, args.argument)
  })
  ipcMain.handle('nativeChat:respondApproval', (_event, raw: unknown) => {
    const args = approvalSchema.parse(raw)
    const binding = toNativeSessionBinding(args.binding)
    const adapter = adapters.get(binding.agent)
    if (!adapter?.respondSessionApproval) {
      throw new Error('native_approval_request_unavailable')
    }
    return adapter.respondSessionApproval(binding, args.requestId, args.optionId)
  })
}
