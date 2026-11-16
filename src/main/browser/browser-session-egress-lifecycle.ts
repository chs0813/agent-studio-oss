import { session } from 'electron'
import type { BrowserSessionProfile } from '../../shared/browser-workspace-types'
import { getOrcaProfileBrowserSessionPartition } from '../../shared/orca-profiles'
import {
  applyBrowserSessionProxies,
  assignBrowserProfileNetworkEgress,
  beginBrowserProfileNetworkEgressAssignment,
  getLocalBrowserProfileNetworkEgressBindings
} from './browser-session-proxy'
import { retireFailedBrowserSessionProfile } from './browser-session-profile-retirement'

export class BrowserSessionEgressLifecycle {
  private readonly assignments = new Map<string, Promise<string | null>>()

  constructor(
    private readonly owner: {
      getProfile: (id: string) => BrowserSessionProfile | undefined
      getOrcaProfileId: () => string
    }
  ) {}

  async assign(profileId: string, egressId: string | null): Promise<string | null> {
    const previous = this.assignments.get(profileId) ?? Promise.resolve(null)
    const assignment = previous
      .catch(() => null)
      .then(async () => {
        const profile = this.owner.getProfile(profileId)
        if (!profile) {
          throw new Error('network_egress_resource_missing')
        }
        const assigned = beginBrowserProfileNetworkEgressAssignment(profileId, egressId)
        await applyBrowserSessionProxies([profile])
        return assigned
      })
    this.assignments.set(profileId, assignment)
    try {
      return await assignment
    } finally {
      if (this.assignments.get(profileId) === assignment) {
        this.assignments.delete(profileId)
      }
    }
  }

  async retireOrphans(): Promise<string[]> {
    const activeProfileId = this.owner.getOrcaProfileId()
    const retired: string[] = []
    for (const binding of getLocalBrowserProfileNetworkEgressBindings()) {
      if (activeProfileId !== this.owner.getOrcaProfileId()) {
        break
      }
      if (this.owner.getProfile(binding.resourceId)) {
        continue
      }
      const partition = getOrcaProfileBrowserSessionPartition(activeProfileId, binding.resourceId)
      const confirmed = await retireFailedBrowserSessionProfile(
        partition,
        session.fromPartition(partition)
      )
      if (
        confirmed &&
        activeProfileId === this.owner.getOrcaProfileId() &&
        !this.owner.getProfile(binding.resourceId)
      ) {
        assignBrowserProfileNetworkEgress(binding.resourceId, null)
        retired.push(binding.resourceId)
      }
    }
    return retired
  }
}
