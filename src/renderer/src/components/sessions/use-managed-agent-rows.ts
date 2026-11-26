import { useMemo } from 'react'
import { useAppStore } from '@/store'
import { mergeManagedAgentInstances } from './agent-instance-managed-merge'
import { projectAgentInstances, type AgentInstanceEntry } from './agent-instance-projection'
import type { ManagedAgentInstance } from './managed-agent-registry'
import type { GroupedSessions } from './types'

/** The folders Studio made for each managed Agent, from folder workspaces it owns. */
export function useManagedAgentOwnedFolders(): ReadonlyMap<string, readonly string[]> {
  const folderWorkspaces = useAppStore((state) => state.folderWorkspaces)
  return useMemo(() => {
    const owned = new Map<string, string[]>()
    for (const folder of folderWorkspaces) {
      const owner = folder.studioOwner
      if (owner?.kind === 'agent' && folder.folderPath && !folder.isArchived) {
        owned.set(owner.id, [...(owned.get(owner.id) ?? []), folder.folderPath])
      }
    }
    return owned
  }, [folderWorkspaces])
}

/** The directory's rows: native rows folded into the managed Agents of `system` that own them. */
export function useManagedAgentRows(
  grouped: GroupedSessions,
  managedInstances: readonly ManagedAgentInstance[],
  system: string
): AgentInstanceEntry[] {
  const ownedFolders = useManagedAgentOwnedFolders()
  return useMemo(
    () =>
      mergeManagedAgentInstances(
        projectAgentInstances(Object.values(grouped).flat()),
        managedInstances.filter((entry) => entry.system === system),
        ownedFolders
      ),
    [grouped, managedInstances, ownedFolders, system]
  )
}
