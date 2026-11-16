import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import type { GroupedSessions, SessionSortDir, SessionSortKey, UnifiedSessionEntry } from './types'
import { filterEntries, sortEntries } from './session-list-options'
import { groupProjectedSessions } from './session-projection'

export function applyUnifiedSessionOptions(
  entries: UnifiedSessionEntry[],
  query: string,
  hideTemporary: boolean,
  selectedSystem: RuntimeSystem | 'all',
  sortKey: SessionSortKey,
  sortDir: SessionSortDir
): GroupedSessions {
  const filtered = filterEntries(entries, query, hideTemporary, selectedSystem)
  return groupProjectedSessions(sortEntries(filtered, sortKey, sortDir))
}
