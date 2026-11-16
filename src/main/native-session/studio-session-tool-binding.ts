import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import type { NativeSessionToolSet } from '../../shared/native-session-tool-types'

type Resolver = (binding: NativeSessionBinding) => NativeSessionToolSet | undefined

let resolver: Resolver | null = null

/**
 * The Studio tools an Agent has in its own session (organization, tickets, messaging, approvals).
 * Adapters are built before Room v2 opens, so the host binds the resolver once it can serve them.
 */
export function bindStudioSessionTools(next: Resolver | null): void {
  resolver = next
}

/** Tools for a session that was given none: an Agent's own session, never a Room's. */
export function resolveStudioSessionTools(
  binding: NativeSessionBinding
): NativeSessionToolSet | undefined {
  return resolver?.(binding)
}

export function refreshNativeToolSet(
  tools: NativeSessionToolSet | undefined,
  binding: NativeSessionBinding
): NativeSessionToolSet | undefined {
  if (!tools) {
    return undefined
  }
  const next = tools.forNextTurn ? tools.forNextTurn(binding) : tools
  if (!next) {
    throw new Error('native_tool_authority_unavailable')
  }
  return next
}

/** One tool set serving both, for a provider that registers a single set per session. */
export function mergeNativeToolSets(
  first: NativeSessionToolSet | undefined,
  second: NativeSessionToolSet | undefined
): NativeSessionToolSet | undefined {
  if (!first || !second) {
    return first ?? second
  }
  const owner = new Map<string, NativeSessionToolSet>()
  const definitions: NativeSessionToolSet['definitions'][number][] = []
  for (const set of [first, second]) {
    for (const definition of set.definitions) {
      if (!owner.has(definition.name)) {
        owner.set(definition.name, set)
        definitions.push(definition)
      }
    }
  }
  const signal = AbortSignal.any(
    [first.signal, second.signal].filter((entry): entry is AbortSignal => entry !== undefined)
  )
  const merged: NativeSessionToolSet = {
    signal,
    namespaceKey: `${first.namespaceKey ?? 'tools'}+${second.namespaceKey ?? 'tools'}`,
    definitions,
    execute: (request) =>
      owner.get(request.tool)?.execute(request) ??
      Promise.resolve({ success: false, text: `native_tool_unknown: ${request.tool}` })
  }
  if (first.forNextTurn || second.forNextTurn) {
    let refreshed:
      | {
          left: NativeSessionToolSet | undefined
          right: NativeSessionToolSet | undefined
          tools: NativeSessionToolSet
        }
      | undefined
    merged.forNextTurn = (binding) => {
      const left = refreshNativeToolSet(first, binding)
      const right = refreshNativeToolSet(second, binding)
      if (left === first && right === second) {
        return merged
      }
      if (refreshed && refreshed.left === left && refreshed.right === right) {
        return refreshed.tools
      }
      const next = mergeNativeToolSets(left, right)
      if (!next) {
        throw new Error('native_tool_authority_unavailable')
      }
      refreshed = { left, right, tools: next }
      return next
    }
  }
  return merged
}

let connectorGrantResolver: ((agentId: string) => boolean) | null = null
export function bindStudioClaudeAiConnectorGrantResolver(
  next: ((agentId: string) => boolean) | null
) {
  connectorGrantResolver = next
  return () => {
    if (connectorGrantResolver === next) {
      connectorGrantResolver = null
    }
  }
}
export function hasStudioClaudeAiConnectorGrant(agentId: string | undefined): boolean {
  return agentId ? (connectorGrantResolver?.(agentId) ?? false) : false
}
