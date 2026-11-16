import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

/** Best effort and never throws: a failure must not undo a created Room conversation,
 *  it only leaves the new thread on the provider default. */
export type InheritRoomSessionOptions = (
  agentId: string,
  roomBinding: NativeSessionBinding,
  adapter: NativeSessionAdapter
) => Promise<unknown>

/** Options a new Room conversation takes over from the Agent's private session. */
const INHERITED_OPTION_IDS = ['model', 'effort'] as const

/**
 * Starts a new Room conversation on the model and effort the Agent's private session
 * last used.
 *
 * Why: the Room conversation is a fresh provider thread, so it otherwise falls back to
 * the provider's effective default instead of what the user chose for
 * this Agent. Both values are read from and written to the provider; Studio keeps no
 * copy, and later turns keep whatever the Room thread itself records.
 */
export async function inheritPrivateSessionOptions(
  adapter: NativeSessionAdapter,
  privateBinding: NativeSessionBinding,
  roomBinding: NativeSessionBinding
): Promise<string[]> {
  try {
    return await copySessionOptions(adapter, privateBinding, roomBinding)
  } catch {
    return []
  }
}

async function copySessionOptions(
  adapter: NativeSessionAdapter,
  privateBinding: NativeSessionBinding,
  roomBinding: NativeSessionBinding
): Promise<string[]> {
  if (!adapter.getSessionControls || !adapter.setSessionControl) {
    return []
  }
  const source = await adapter.getSessionControls(privateBinding)
  const inherited: string[] = []
  for (const id of INHERITED_OPTION_IDS) {
    const option = source.options.find((entry) => entry.id === id)
    const value = option?.kind.type === 'select' ? option.kind.currentValue : undefined
    if (typeof value !== 'string' || !value || option?.valueSource === 'unknown') {
      continue
    }
    await adapter.setSessionControl(roomBinding, id, value)
    inherited.push(id)
  }
  return inherited
}
