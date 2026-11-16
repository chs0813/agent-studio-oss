import { z } from 'zod'
import { normalizeProxyUrl, type NetworkProxySettings } from './network-proxy'

const egressId = z
  .string()
  .trim()
  .min(1)
  .max(256)
  .refine((value) => value !== 'auto')
export const NetworkEgressSchema = z.object({
  id: egressId,
  name: z.string().trim().min(1).max(128),
  proxyUrl: z
    .string()
    .trim()
    .max(2048)
    .transform((value, context) => {
      const result = normalizeProxyUrl(value)
      if (!result.ok) {
        context.addIssue({ code: 'custom', message: 'Invalid network egress proxy URL' })
        return z.NEVER
      }
      return result.value
    }),
  allowShared: z.boolean().optional()
})
export const NetworkResourceSchema = z.object({
  kind: z.enum(['browser_profile', 'android_avd']),
  executionHostId: z.string().trim().min(1).max(256),
  resourceId: z.string().trim().min(1).max(256)
})
export const NetworkEgressBindingSchema = NetworkResourceSchema.extend({
  egressId,
  retainedEgressIds: z.array(egressId).min(1).optional(),
  pendingRelease: z.literal(true).optional()
})
export type NetworkEgress = z.infer<typeof NetworkEgressSchema>
export type NetworkResource = z.infer<typeof NetworkResourceSchema>
export type NetworkEgressBinding = z.infer<typeof NetworkEgressBindingSchema>
export type NetworkEgressSettings = {
  networkEgresses?: NetworkEgress[]
  networkEgressBindings?: NetworkEgressBinding[]
}

export const BrowserProfileEgressAssignmentSchema = z
  .object({
    profileId: z.string().trim().min(1).max(256),
    egressId: z.string().trim().min(1).max(256).nullable()
  })
  .strict()
export type BrowserProfileEgressAssignment = z.infer<typeof BrowserProfileEgressAssignmentSchema>

function resourceKey(resource: NetworkResource): string {
  return JSON.stringify([resource.kind, resource.executionHostId, resource.resourceId])
}

export function networkEgressIds(binding: NetworkEgressBinding): string[] {
  return [...new Set([binding.egressId, ...(binding.retainedEgressIds ?? [])])]
}

export function findNetworkEgressBinding(
  bindings: readonly NetworkEgressBinding[],
  resource: NetworkResource
): NetworkEgressBinding | undefined {
  return bindings.find((binding) => resourceKey(binding) === resourceKey(resource))
}

export const NetworkEgressConfigSchema = z
  .object({
    networkEgresses: z.array(NetworkEgressSchema).default([]),
    networkEgressBindings: z.array(NetworkEgressBindingSchema).default([])
  })
  .superRefine((config, context) => {
    const exits = new Map<string, NetworkEgress>()
    for (const [index, exit] of config.networkEgresses.entries()) {
      if (exits.has(exit.id)) {
        context.addIssue({
          code: 'custom',
          path: ['networkEgresses', index, 'id'],
          message: 'Duplicate network egress ID'
        })
      }
      exits.set(exit.id, exit)
    }
    const resources = new Set<string>()
    const occupied = new Set<string>()
    for (const [index, binding] of config.networkEgressBindings.entries()) {
      const key = resourceKey(binding)
      const ids = networkEgressIds(binding)
      const invalidExit = ids.some((id) => {
        const exit = exits.get(id)
        return !exit || (!exit.allowShared && occupied.has(id))
      })
      if (
        resources.has(key) ||
        invalidExit ||
        (binding.kind !== 'browser_profile' &&
          (binding.retainedEgressIds || binding.pendingRelease))
      ) {
        context.addIssue({
          code: 'custom',
          path: ['networkEgressBindings', index],
          message:
            'Network egress binding is duplicate, missing its exit, or requires explicit sharing'
        })
      }
      resources.add(key)
      for (const id of ids) {
        occupied.add(id)
      }
    }
  })

function requireEgress(exits: readonly NetworkEgress[], id: string): NetworkEgress {
  const exit = exits.find((candidate) => candidate.id === id)
  if (!exit) {
    throw new Error('network_egress_missing')
  }
  const normalized = normalizeProxyUrl(exit.proxyUrl)
  if (!normalized.ok || !normalized.value) {
    throw new Error('network_egress_unavailable')
  }
  return exit
}

export function assignNetworkEgress(
  exits: readonly NetworkEgress[],
  bindings: readonly NetworkEgressBinding[],
  resource: NetworkResource,
  selection: string | null
): NetworkEgressBinding[] {
  const key = resourceKey(resource)
  const current = bindings.find((binding) => resourceKey(binding) === key)
  const remaining = bindings.filter((binding) => resourceKey(binding) !== key)
  if (selection === null) {
    return remaining
  }
  let selectedId = selection
  if (selection === 'auto') {
    if (current) {
      selectedId = current.egressId
    } else {
      const available =
        exits.find(
          (exit) =>
            exit.proxyUrl &&
            !remaining.some((binding) => networkEgressIds(binding).includes(exit.id))
        ) ?? exits.find((exit) => exit.proxyUrl && exit.allowShared)
      if (!available) {
        throw new Error('network_egress_exhausted')
      }
      selectedId = available.id
    }
  }
  const exit = requireEgress(exits, selectedId)
  if (
    !exit.allowShared &&
    remaining.some((binding) => networkEgressIds(binding).includes(selectedId))
  ) {
    throw new Error('network_egress_in_use')
  }
  return [...remaining, { ...resource, egressId: selectedId }]
}

export function resolveResourceProxySettings(
  settings: NetworkProxySettings & NetworkEgressSettings,
  resource: NetworkResource
): NetworkProxySettings {
  const key = resourceKey(resource)
  const binding = settings.networkEgressBindings?.find((entry) => resourceKey(entry) === key)
  return {
    httpProxyUrl:
      binding && !binding.pendingRelease
        ? requireEgress(settings.networkEgresses ?? [], binding.egressId).proxyUrl
        : settings.httpProxyUrl,
    httpProxyBypassRules: settings.httpProxyBypassRules
  }
}
