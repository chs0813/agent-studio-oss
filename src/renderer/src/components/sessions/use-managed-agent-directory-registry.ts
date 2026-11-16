import { useCallback, useEffect, useState } from 'react'
import { hydrateManagedAgentInstances, readManagedAgentInstances } from './managed-agent-registry'
import { managedAgentRegistryFailure } from './managed-agent-name-feedback'

export function useManagedAgentDirectoryRegistry({ enabled = true }: { enabled?: boolean } = {}) {
  const [managedInstances, setManagedInstances] = useState(readManagedAgentInstances)
  const [registryError, setRegistryError] = useState<string | null>(null)
  const [registryLoading, setRegistryLoading] = useState(true)
  const reloadRegistry = useCallback(async () => {
    setRegistryLoading(true)
    try {
      setManagedInstances(await hydrateManagedAgentInstances())
      setRegistryError(null)
    } catch (error: unknown) {
      setRegistryError(`${managedAgentRegistryFailure(error)}；旧缓存未删除。`)
    } finally {
      setRegistryLoading(false)
    }
  }, [])
  // Why the hydration is gated rather than left to the mount: the list and the detail share one
  // instance of this hook, and that instance now lives above both of them — so it outlives the
  // directory surface. Hydrating on mount would fetch the whole registry on app start for a
  // surface nobody opened.
  useEffect(() => {
    if (!enabled) {
      return
    }
    let cancelled = false
    const refresh = () => setManagedInstances(readManagedAgentInstances())
    window.addEventListener('orca-managed-agent-registry-changed', refresh)
    // Agents created or changed outside this list (another window, a Room, the API).
    const unsubscribeMain = window.api?.managedAgents?.onDirectoryChanged?.(() => {
      void hydrateManagedAgentInstances()
        .then((instances) => !cancelled && setManagedInstances(instances))
        .catch(() => undefined)
    })
    void hydrateManagedAgentInstances()
      .then((instances) => {
        if (!cancelled) {
          setManagedInstances(instances)
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          setManagedInstances(readManagedAgentInstances())
          setRegistryError(`${managedAgentRegistryFailure(error)}；旧缓存未删除。`)
        }
      })
      .finally(() => {
        if (!cancelled) {
          setRegistryLoading(false)
        }
      })
    return () => {
      cancelled = true
      window.removeEventListener('orca-managed-agent-registry-changed', refresh)
      unsubscribeMain?.()
    }
  }, [enabled])
  return { managedInstances, setManagedInstances, registryError, registryLoading, reloadRegistry }
}
