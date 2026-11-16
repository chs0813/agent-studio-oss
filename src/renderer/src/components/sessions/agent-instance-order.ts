/**
 * Newest activity first, for Agent rows and the sessions inside them. Why one order for every
 * system: the directory reads as "what happened last", so a running row that has been idle for
 * days does not sit above a conversation from a minute ago.
 */
export function newestActivityFirst(
  left: { modifiedAt?: string | null },
  right: { modifiedAt?: string | null }
): number {
  const leftAt = left.modifiedAt ? Date.parse(left.modifiedAt) || 0 : 0
  const rightAt = right.modifiedAt ? Date.parse(right.modifiedAt) || 0 : 0
  return rightAt - leftAt
}
