import { createContext, useContext, useMemo, useState, type ReactNode } from 'react'
import { useAppStore } from '@/store'
import type { AgentDirectoryView } from '../../../../shared/ui-chrome-types'

import type { ManagedAgentInstance } from '../../../../shared/managed-agent-types'
import { useManagedAgentDirectoryRegistry } from './use-managed-agent-directory-registry'
import { useManagedAgentDirectoryGovernance } from './use-managed-agent-directory-governance'
import {
  directoryProjectOptions,
  projectOrganizationAgents,
  type OrganizationAgent,
  type OrganizationScope
} from './managed-agent-organization-projection'

type ManagedAgentDirectoryRegistry = ReturnType<typeof useManagedAgentDirectoryRegistry>
type ManagedAgentDirectoryGovernance = ReturnType<typeof useManagedAgentDirectoryGovernance>

/**
 * Everything the directory's two columns read, held once.
 *
 * Why this is a context rather than each column calling the hooks: the member list is the collection
 * column and the member's detail is the workspace column, and the two are no longer in one
 * component's subtree. Two instances would read the registry twice, read governance twice, and hold
 * two selections that could disagree about which member is open.
 *
 * Why `enabled` is a flag on the provider rather than a condition around it: the provider wraps the
 * whole centre column, which also holds the terminal workbench. Mounting and unmounting it would
 * remount that terminal every time the reader opened or closed the directory area.
 */
/** The directory area's views: members, the org chart, and the role library they draw on. */
export type DirectoryView = AgentDirectoryView

export type ManagedAgentDirectoryContextValue = Readonly<{
  registry: ManagedAgentDirectoryRegistry
  governance: ManagedAgentDirectoryGovernance
  query: string
  setQuery: (query: string) => void
  scope: OrganizationScope
  setScope: (scope: OrganizationScope) => void
  view: DirectoryView
  setView: (view: DirectoryView) => void
  selectedId: string | null
  setSelectedId: (id: string | null) => void
  organizationEditing: boolean
  setOrganizationEditing: (editing: boolean) => void
  structureCreating: boolean
  setStructureCreating: (creating: boolean) => void
  selected: ManagedAgentInstance | undefined
  visible: readonly OrganizationAgent[]
  projectOptions: ReturnType<typeof directoryProjectOptions>
  /** Selected member is filtered out of the list the reader is looking at. */
  outside: boolean
}>

const ManagedAgentDirectoryContext = createContext<ManagedAgentDirectoryContextValue | null>(null)

/**
 * Null when no provider is above, which is what a standalone render sees. Callers treat that as
 * "the shell is not hosting this area" rather than as an error.
 */
export function useManagedAgentDirectory(): ManagedAgentDirectoryContextValue | null {
  return useContext(ManagedAgentDirectoryContext)
}

export function ManagedAgentDirectoryProvider({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  return <ManagedAgentDirectoryState enabled={enabled}>{children}</ManagedAgentDirectoryState>
}

function ManagedAgentDirectoryState({
  enabled,
  children
}: {
  enabled: boolean
  children: ReactNode
}): React.JSX.Element {
  const registry = useManagedAgentDirectoryRegistry({ enabled })
  const governance = useManagedAgentDirectoryGovernance({ enabled })
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<OrganizationScope>('all')
  const view = useAppStore((state) => state.agentDirectoryView)
  const setView = useAppStore((state) => state.setAgentDirectoryView)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [organizationEditing, setOrganizationEditing] = useState(false)
  const [structureCreating, setStructureCreating] = useState(false)

  const selected = registry.managedInstances.find((instance) => instance.id === selectedId)
  const visible = useMemo(
    () => projectOrganizationAgents(registry.managedInstances, governance.snapshot, scope, query),
    [governance.snapshot, query, registry.managedInstances, scope]
  )
  const projectOptions = useMemo(
    () =>
      governance.snapshot
        ? directoryProjectOptions(governance.snapshot, registry.managedInstances)
        : [],
    [governance.snapshot, registry.managedInstances]
  )
  const outside =
    selected !== undefined && !visible.some((agent) => agent.instance.id === selected.id)

  const value = useMemo<ManagedAgentDirectoryContextValue | null>(
    () =>
      enabled
        ? {
            registry,
            governance,
            query,
            setQuery,
            scope,
            setScope,
            view,
            setView,
            selectedId,
            setSelectedId,
            organizationEditing,
            setOrganizationEditing,
            structureCreating,
            setStructureCreating,
            selected,
            visible,
            projectOptions,
            outside
          }
        : null,
    [
      enabled,
      governance,
      organizationEditing,
      structureCreating,
      outside,
      projectOptions,
      query,
      registry,
      scope,
      selected,
      selectedId,
      view,
      setView,
      visible
    ]
  )

  return (
    <ManagedAgentDirectoryContext.Provider value={value}>
      {children}
    </ManagedAgentDirectoryContext.Provider>
  )
}
