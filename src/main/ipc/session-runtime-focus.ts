type RuntimeIdentityProbe = {
  getFreshAgentSessionIdentityForPane?: (
    paneKey: string
  ) => { agentType: string; providerSessionId: string } | null
}

/** Missing identity support is a safe block, never permission to focus by tab id. */
export function readFreshAgentSessionIdentity(
  runtime: unknown,
  paneKey: string
): { agentType: string; providerSessionId: string } | null {
  const probe = (runtime as RuntimeIdentityProbe).getFreshAgentSessionIdentityForPane
  return probe ? probe(paneKey) : null
}
