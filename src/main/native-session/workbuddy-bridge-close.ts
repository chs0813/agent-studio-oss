import type { WorkBuddyAcpBridge } from './workbuddy-acp-bridge'

/** Closes the adapter's open WorkBuddy CLIs (all, or those `eligible` accepts) once none is mid-open. */
export async function closeWorkBuddyBridges(
  bridges: Map<string, WorkBuddyAcpBridge>,
  opening: Iterable<Promise<WorkBuddyAcpBridge>>,
  eligible: (bridge: WorkBuddyAcpBridge) => boolean = () => true
): Promise<void> {
  await Promise.allSettled(opening)
  await Promise.all(
    [...bridges.entries()].map(async ([key, bridge]) => {
      if (!eligible(bridge)) {
        return
      }
      await bridge.close()
      if (bridges.get(key) === bridge) {
        bridges.delete(key)
      }
    })
  )
}
