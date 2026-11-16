import { PRODUCT_IDENTITY } from './product-identity'

const LEGACY_PRODUCT_NAME = /\bOrca\b/g

export function brandAgentStudioText(value: string): string {
  return value.replace(LEGACY_PRODUCT_NAME, PRODUCT_IDENTITY.productName)
}
