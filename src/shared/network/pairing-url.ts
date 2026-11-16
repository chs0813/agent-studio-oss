import {
  PAIRING_ENDPOINT_MAX_CHARACTERS,
  PAIRING_INPUT_MAX_CHARACTERS
} from '../mobile-pairing-protocol-limits'
import { isAgentStudioDeepLinkProtocol } from '../product-identity'

export function extractPairingCodeFromUrl(url: string): string | null {
  if (url.length > PAIRING_INPUT_MAX_CHARACTERS) {
    return null
  }
  const trimmed = url.trim()
  const match = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)([^?#]*)?/i.exec(trimmed)
  if (!match || !isAgentStudioDeepLinkProtocol(`${match[1]?.toLowerCase()}:`)) {
    return null
  }
  const host = match[2]?.toLowerCase()
  const pathname = match[3] ?? ''
  // Why: the pairing route carries authentication material; aliases, userinfo and ports are not routes.
  if (host !== 'pair' || (pathname !== '' && pathname !== '/')) {
    return null
  }
  const rest = trimmed.slice(match[0].length)
  const hashIndex = rest.indexOf('#')
  const query = hashIndex === -1 ? rest : rest.slice(0, hashIndex)
  const queryIndex = query.indexOf('?')
  if (queryIndex !== -1) {
    const code = new URLSearchParams(query.slice(queryIndex + 1)).get('code')
    if (code) {
      return code
    }
  }
  return hashIndex === -1 ? null : rest.slice(hashIndex + 1) || null
}

export function normalizePairingUrl(value: string): string | null {
  if (value.length > PAIRING_ENDPOINT_MAX_CHARACTERS || containsAsciiControlCharacter(value)) {
    return null
  }
  try {
    const endpoint = new URL(value)
    if (endpoint.protocol === 'http:') {
      endpoint.protocol = 'ws:'
    } else if (endpoint.protocol === 'https:') {
      endpoint.protocol = 'wss:'
    }
    if (
      (endpoint.protocol !== 'ws:' && endpoint.protocol !== 'wss:') ||
      !endpoint.hostname ||
      endpoint.username ||
      endpoint.password ||
      endpoint.hash ||
      endpoint.port === '0' ||
      isPairingWildcardHostname(endpoint.hostname)
    ) {
      return null
    }
    const formatted = endpoint.toString()
    return endpoint.pathname === '/' && !endpoint.search ? formatted.replace(/\/$/, '') : formatted
  } catch {
    return null
  }
}

function containsAsciiControlCharacter(value: string): boolean {
  for (const character of value) {
    const code = character.charCodeAt(0)
    if (code <= 31 || code === 127) {
      return true
    }
  }
  return false
}

export function isPairingWildcardHostname(hostname: string): boolean {
  const normalized = hostname.replace(/^\[|\]$/g, '').toLowerCase()
  return (
    normalized === '*' ||
    normalized === '0.0.0.0' ||
    normalized === '::' ||
    normalized === '::ffff:0:0'
  )
}
