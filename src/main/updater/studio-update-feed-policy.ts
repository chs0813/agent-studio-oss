/** Agent Studio only installs binaries from a future independently owned release feed. */
export function shouldUseOfficialUpstreamReleaseFeed(): boolean {
  // Why: the product is source-derived but independently released; upstream binaries never
  // satisfy our identity, data-migration, Studio-feature, or rollback contracts.
  return false
}
