import type {
  NativeSessionAdapter,
  NativeSessionBinding
} from '../../shared/native-session-adapter-types'

/**
 * A bound session Studio can never send to: its native record vanished, or another app (the
 * Codex app in ChatGPT) writes it. The Agent gets a session of its own instead of failing every
 * Room and chat send; the other app keeps the old one. Only adapters that can tell are asked, so
 * other providers keep creating synchronously.
 */
export async function isBoundSessionUnusable(
  adapter: NativeSessionAdapter,
  binding: NativeSessionBinding
): Promise<boolean> {
  if (adapter.isSessionLost && (await adapter.isSessionLost(binding))) {
    return true
  }
  return adapter.isSessionHeldElsewhere ? adapter.isSessionHeldElsewhere(binding) : false
}
