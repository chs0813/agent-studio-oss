// Build-time diagnostic upload routing. Kept outside ipc/diagnostics.ts so
// crash reporting can attach logs through the same pinned endpoint rules.

export function resolveDiagnosticBuildTokenEndpoint(): string | null {
  const endpoint =
    typeof AGENT_STUDIO_DIAGNOSTICS_TOKEN_URL !== 'undefined'
      ? AGENT_STUDIO_DIAGNOSTICS_TOKEN_URL
      : ((globalThis as { AGENT_STUDIO_DIAGNOSTICS_TOKEN_URL?: string | null })
          .AGENT_STUDIO_DIAGNOSTICS_TOKEN_URL ?? null)
  return typeof endpoint === 'string' && endpoint.length > 0 ? endpoint : null
}

export function resolveDiagnosticBuildIdentity(): 'stable' | 'rc' | null {
  const ident =
    typeof AGENT_STUDIO_BUILD_IDENTITY !== 'undefined'
      ? AGENT_STUDIO_BUILD_IDENTITY
      : ((globalThis as { AGENT_STUDIO_BUILD_IDENTITY?: 'stable' | 'rc' | null })
          .AGENT_STUDIO_BUILD_IDENTITY ?? null)
  return ident === 'stable' || ident === 'rc' ? ident : null
}

export function resolveDiagnosticTokenEndpoint(): string | null {
  const buildEndpoint = resolveDiagnosticBuildTokenEndpoint()
  // Official builds must stay pinned to the CI-substituted endpoint; user env
  // cannot redirect uploads that the UI labels as going to Agent Studio support.
  if (resolveDiagnosticBuildIdentity()) {
    return buildEndpoint
  }
  const fromEnv = process.env.AGENT_STUDIO_DIAGNOSTICS_TOKEN_URL
  if (fromEnv && fromEnv.length > 0) {
    return fromEnv
  }
  return buildEndpoint
}

export function resolveDiagnosticOrcaChannel(): 'stable' | 'rc' | 'dev' {
  const ident = resolveDiagnosticBuildIdentity()
  if (ident === 'stable' || ident === 'rc') {
    return ident
  }
  return 'dev'
}
