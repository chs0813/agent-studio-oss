/** The original native chat read limit, shared with strict workflow history reads. */
export function nativeChatHistoryLimit(limit?: number): number {
  return limit && limit > 0 ? Math.floor(limit) : 300
}
