import {
  assignNetworkEgress,
  findNetworkEgressBinding,
  networkEgressIds,
  type NetworkEgress,
  type NetworkEgressBinding,
  type NetworkResource
} from './network-egress'

// Why: setProxy and connection closure are asynchronous; both routes stay occupied until confirmed.
export function beginNetworkEgressTransition(
  exits: readonly NetworkEgress[],
  bindings: readonly NetworkEgressBinding[],
  resource: NetworkResource,
  selection: string | null
): NetworkEgressBinding[] {
  const previous = findNetworkEgressBinding(bindings, resource)
  const next = assignNetworkEgress(exits, bindings, resource, selection)
  if (!previous) {
    return next
  }
  if (selection === null) {
    return [...next, { ...previous, pendingRelease: true }]
  }
  const assigned = findNetworkEgressBinding(next, resource)
  return next.map((binding) => {
    if (binding !== assigned) {
      return binding
    }
    const retainedEgressIds = networkEgressIds(previous).filter((id) => id !== binding.egressId)
    return retainedEgressIds.length ? { ...binding, retainedEgressIds } : binding
  })
}

export function completeNetworkEgressTransition(
  bindings: readonly NetworkEgressBinding[],
  resource: NetworkResource,
  expected: NetworkEgressBinding | undefined
): NetworkEgressBinding[] | null {
  const current = findNetworkEgressBinding(bindings, resource)
  if (!current || !expected || (!current.retainedEgressIds && !current.pendingRelease)) {
    return null
  }
  const signature = (binding: NetworkEgressBinding): string =>
    JSON.stringify([binding.egressId, binding.retainedEgressIds, binding.pendingRelease])
  if (signature(current) !== signature(expected)) {
    return null
  }
  return bindings.flatMap((binding) => {
    if (binding !== current) {
      return [binding]
    }
    if (current.pendingRelease) {
      return []
    }
    return [
      {
        kind: binding.kind,
        executionHostId: binding.executionHostId,
        resourceId: binding.resourceId,
        egressId: binding.egressId
      }
    ]
  })
}
