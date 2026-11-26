export function shouldShowNativeChatWorking(args: {
  isConversation: boolean
  working: boolean
  interrupted: boolean
}): boolean {
  return args.isConversation && args.working && !args.interrupted
}

/**
 * Clear local Stop suppression when live work ends, or when a newer working
 * epoch starts while suppressed (Stop → immediate next turn without a ready gap).
 */
export function shouldClearNativeChatWorkingSuppression(args: {
  working: boolean
  interrupted?: boolean
  /** Start of the current working generation (`nativeChatWorkingEpoch`), when known. */
  workingEpoch?: number | null
  /** Previous observed working epoch; used to detect a new generation. */
  previousWorkingEpoch?: number | null
}): boolean {
  if (!args.working) {
    return true
  }
  // Why: interrupt + next-turn can coalesce so `working` never goes false; a
  // newer epoch means the user started another generation and must see it.
  if (
    args.interrupted === true &&
    args.workingEpoch != null &&
    args.previousWorkingEpoch != null &&
    args.workingEpoch > args.previousWorkingEpoch
  ) {
    return true
  }
  return false
}

/**
 * The current working generation: the later of the hook's start and the in-flight queue
 * delivery's start. Why: Stop followed by the next queued prompt can keep the chat busy without
 * a gap, and only the queue sees the new delivery for systems without hooks.
 */
export function nativeChatWorkingEpoch(
  hookEpoch: number | null,
  queueEpoch: number | null
): number | null {
  return hookEpoch == null
    ? queueEpoch
    : queueEpoch == null
      ? hookEpoch
      : Math.max(hookEpoch, queueEpoch)
}
