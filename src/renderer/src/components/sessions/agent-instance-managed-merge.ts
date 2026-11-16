import { projectAgentInstances, type AgentInstanceEntry } from './agent-instance-projection'
import type { ManagedAgentInstance } from './managed-agent-registry'
import { newestActivityFirst } from './agent-instance-order'

/**
 * A native row in the folder a managed Agent owns, whose sessions carry no Agent identity yet.
 *
 * Why this folds the row: the Agent's own conversations (a Room session, one started before the
 * identity was bound) are listed by the provider under the folder, so the directory showed one
 * Agent as two rows. Only an unambiguous match folds: the same system and folder, no identity on
 * the row, and no second managed Agent claiming that folder. The sessions stay as they are.
 */
function sameFolderRowIndexes(
  rows: readonly AgentInstanceEntry[],
  instance: ManagedAgentInstance,
  managed: readonly ManagedAgentInstance[]
): number[] {
  const folder = instance.workspacePath
  if (
    !folder ||
    managed.some(
      (other) =>
        other.id !== instance.id &&
        other.system === instance.system &&
        other.workspacePath === folder
    )
  ) {
    return []
  }
  return rows.flatMap((entry, index) =>
    !entry.managed &&
    entry.system === instance.system &&
    entry.cwd === folder &&
    !entry.focusEntry?.managedAgentId &&
    !entry.historyEntry?.managedAgentId &&
    entry.sessions.every((session) => !session.managedAgentId)
      ? [index]
      : []
  )
}

/**
 * Why the extra folder rows are joined even when the Agent already matched another row: the
 * Agent's private chat and its Room conversation are different provider sessions in one folder.
 * The first match used to stop the folder fallback, so the Room conversation kept its own row and
 * the same Agent showed twice. The base row keeps its identity and open target; only the
 * conversations and counts are added.
 */
function joinFolderRows(
  base: AgentInstanceEntry,
  extras: readonly AgentInstanceEntry[]
): AgentInstanceEntry {
  if (extras.length === 0) {
    return base
  }
  const sessions = [
    ...new Map(
      [base, ...extras].flatMap((entry) => entry.sessions).map((entry) => [entry.id, entry])
    ).values()
  ].sort(newestActivityFirst)
  const latest = [base, ...extras]
    .map((entry) => entry.modifiedAt)
    .filter((value): value is string => Boolean(value))
    .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
  return {
    ...base,
    sessions,
    sessionCount: sessions.length,
    messageCount: [base, ...extras].reduce((total, entry) => total + entry.messageCount, 0),
    modifiedAt: latest ?? base.modifiedAt
  }
}

export function mergeManagedAgentInstances(
  projected: AgentInstanceEntry[],
  managed: readonly ManagedAgentInstance[]
): AgentInstanceEntry[] {
  const result = [...projected]
  for (const instance of managed) {
    if (instance.nativeGroupKey) {
      const matches = result.filter(
        (entry) =>
          entry.system === instance.system &&
          (entry.id === instance.nativeGroupKey ||
            entry.focusEntry?.managedAgentId === instance.id ||
            entry.historyEntry?.managedAgentId === instance.id)
      )
      if (matches.length > 0) {
        const sessions = [
          ...new Map(
            matches.flatMap((entry) => entry.sessions).map((entry) => [entry.id, entry])
          ).values()
        ].sort(newestActivityFirst)
        const combined =
          projectAgentInstances(
            sessions.map((entry) => ({ ...entry, managedAgentId: instance.id }))
          )[0] ?? matches[0]
        for (const match of matches) {
          result.splice(result.indexOf(match), 1)
        }
        result.push({
          ...combined,
          id: `managed:${instance.id}`,
          title: instance.displayName,
          managed: instance
        })
        continue
      }
    }
    const exactIndex = result.findIndex(
      (entry) =>
        entry.system === instance.system &&
        (entry.focusEntry?.managedAgentId === instance.id ||
          entry.historyEntry?.managedAgentId === instance.id ||
          Boolean(
            instance.system === 'openclaw' &&
            instance.openClawAgentId &&
            entry.id === `openclaw:agent:${instance.openClawAgentId}`
          ) ||
          Boolean(
            instance.tabId &&
            (entry.focusEntry?.tabId === instance.tabId ||
              entry.focusEntry?.paneKey?.startsWith(`${instance.tabId}:`))
          ))
    )
    const folderIndexes = sameFolderRowIndexes(result, instance, managed)
    const matchIndex = exactIndex !== -1 ? exactIndex : (folderIndexes[0] ?? -1)
    if (matchIndex !== -1) {
      const extraIndexes = folderIndexes.filter((index) => index !== matchIndex)
      result[matchIndex] = {
        ...joinFolderRows(
          result[matchIndex],
          extraIndexes.map((index) => result[index])
        ),
        id: `managed:${instance.id}`,
        title: instance.displayName,
        managed: instance
      }
      for (const index of extraIndexes.toSorted((a, b) => b - a)) {
        result.splice(index, 1)
      }
      continue
    }
    result.push({
      id: `managed:${instance.id}`,
      system: instance.system,
      title: instance.displayName,
      status: 'idle',
      running: false,
      canOpen: true,
      focusEntry: null,
      historyEntry: null,
      sessions: [],
      sessionCount: 0,
      messageCount: 0,
      modifiedAt: instance.lastOpenedAt ?? instance.createdAt,
      cwd: instance.workspacePath,
      managed: instance
    })
  }
  return result.sort(newestActivityFirst)
}
