import type { RuntimeSystem } from '../../../../shared/session-runtime-types'
import type { SessionSortDir, SessionSortKey, UnifiedSessionEntry } from './types'

export function sortEntries(
  entries: UnifiedSessionEntry[],
  key: SessionSortKey,
  dir: SessionSortDir
): UnifiedSessionEntry[] {
  return [...entries].sort((a, b) => {
    let cmp = 0
    if (key === 'modifiedAt') {
      cmp = Date.parse(a.modifiedAt ?? '') - Date.parse(b.modifiedAt ?? '')
    } else if (key === 'createdAt') {
      cmp = Date.parse(a.createdAt ?? '') - Date.parse(b.createdAt ?? '')
    } else if (key === 'title') {
      cmp = (a.title ?? '').localeCompare(b.title ?? '')
    } else if (key === 'messageCount') {
      cmp = a.messageCount - b.messageCount
    }
    return dir === 'asc' ? cmp : -cmp
  })
}

export function filterEntries(
  entries: UnifiedSessionEntry[],
  query: string,
  hideTemporary: boolean,
  selectedSystem: RuntimeSystem | 'all'
): UnifiedSessionEntry[] {
  const q = query.toLowerCase().trim()
  return entries.filter((entry) => {
    if (hideTemporary && entry.source === 'runtime' && !entry.canResume) {
      return false
    }
    if (selectedSystem !== 'all' && entry.system !== selectedSystem) {
      return false
    }
    if (!q) {
      return true
    }
    return [entry.title, entry.sessionId, entry.system, entry.cwd, entry.branch]
      .filter(Boolean)
      .join(' ')
      .toLowerCase()
      .includes(q)
  })
}
