import { join } from 'node:path'
import { z } from 'zod'

const nativeIdentity = z.object({
  v: z.literal(2),
  kind: z.literal('expert'),
  pluginRegisteredName: z.string().trim().min(1),
  agentName: z.string().trim().min(1)
})
export type WorkBuddyNativeExpert = {
  agentName: string
  pluginDir: string
  marketplace: string
  pluginId: string
}
export type WorkBuddyExpertSource = {
  expertId?: string | null
  expertRuntimeIdentity?: string | null
  expertMarketplace?: string | null
}

/** Resolve the original landed plugin; an Expert UUID is not a CLI Agent name. */
export function resolveWorkBuddyNativeExpert(
  runtime: { providerHome: string },
  source: WorkBuddyExpertSource | undefined
): WorkBuddyNativeExpert | undefined {
  if (!source?.expertId) {
    return undefined
  }
  try {
    const value = source.expertRuntimeIdentity
    if (!value?.startsWith('expert-v2:')) {
      throw new Error('missing_native_identity')
    }
    const identity = nativeIdentity.parse(JSON.parse(value.slice('expert-v2:'.length)))
    const marketplace = source.expertMarketplace || 'experts'
    for (const segment of [marketplace, identity.pluginRegisteredName, identity.agentName]) {
      if (segment === '.' || segment === '..' || /[\\/]/.test(segment)) {
        throw new Error('invalid_native_plugin_reference')
      }
    }
    return {
      agentName: identity.agentName,
      marketplace,
      pluginId: `${identity.pluginRegisteredName}@${marketplace}`,
      pluginDir: join(
        runtime.providerHome,
        'plugins',
        'marketplaces',
        marketplace,
        'plugins',
        identity.pluginRegisteredName
      )
    }
  } catch {
    throw new Error('workbuddy_expert_identity_unavailable')
  }
}
