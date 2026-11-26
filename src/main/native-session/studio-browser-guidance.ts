import { ANTIGRAVITY_STUDIO_BROWSER_DENY_DECISION } from '../antigravity/hook-events'

// Why: Hermes and WorkBuddy must give the same redirect Antigravity already gives, so a denied
// native browser points at the Studio browser the user can see beside the chat.
const parsedDenyDecision: unknown = JSON.parse(ANTIGRAVITY_STUDIO_BROWSER_DENY_DECISION)

function readDenyReason(value: unknown): string {
  if (typeof value !== 'object' || value === null || !('reason' in value)) {
    throw new Error('Studio browser deny decision is missing a reason')
  }
  const reason = value.reason
  if (typeof reason !== 'string' || reason.trim().length === 0) {
    throw new Error('Studio browser deny decision is missing a reason')
  }
  return reason
}

export const STUDIO_BROWSER_DENY_REASON = readDenyReason(parsedDenyDecision)
