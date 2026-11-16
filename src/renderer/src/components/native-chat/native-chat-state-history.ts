const EMPTY_NATIVE_CHAT_STATE_HISTORY: never[] = []

export function resolveNativeChatStateHistory<T>(stateHistory: T[] | undefined): T[] {
  return stateHistory ?? EMPTY_NATIVE_CHAT_STATE_HISTORY
}
