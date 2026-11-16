// Deterministic runtime/policy probes use their own receipts, not project memory.
// Keep this test-only: memory integration canaries and normal agent launches opt out.
export function nativeAcceptanceMemoryEnv(env = process.env) {
  return { ...env, HINDSIGHT_DISABLED: 'true' }
}
