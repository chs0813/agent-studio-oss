/** "Unknown ref" for a ref never issued; 0.39+ also says "Stale ref for role=…" once its element is gone. */
export function isAgentBrowserStaleRefError(message: string): boolean {
  return /unknown ref|stale ref|ref not found|element not found: @e/i.test(message)
}

// agent-browser 0.31+ adds its daemon's launch bookkeeping to every reply; it is not page data.
export function withoutDaemonLifecycle(data: unknown): unknown {
  if (!data || typeof data !== 'object' || Array.isArray(data) || !('lifecycle' in data)) {
    return data
  }
  const { lifecycle: _lifecycle, ...rest } = data
  return rest
}
