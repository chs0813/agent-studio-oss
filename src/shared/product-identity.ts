import productIdentity from '../../product-identity.json'

export const PRODUCT_IDENTITY = productIdentity

const CURRENT_PROTOCOL = `${productIdentity.protocolScheme}:`
const LEGACY_PROTOCOL = `${productIdentity.legacyProtocolScheme}:`

export function isAgentStudioDeepLinkProtocol(protocol: string): boolean {
  return protocol === CURRENT_PROTOCOL || protocol === LEGACY_PROTOCOL
}

export function startsWithAgentStudioDeepLink(value: string): boolean {
  const normalized = value.trimStart().toLowerCase()
  return normalized.startsWith(CURRENT_PROTOCOL) || normalized.startsWith(LEGACY_PROTOCOL)
}
