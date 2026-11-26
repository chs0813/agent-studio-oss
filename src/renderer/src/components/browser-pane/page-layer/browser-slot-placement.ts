import { BROWSER_PAGE_PARK_SIZE, type BrowserPageHostClaim } from './browser-page-hosts'

export type BrowserSlotPlacement =
  /** Aligned to a visible host and interactive. */
  | { kind: 'hosted'; anchorName: string; zIndex: number | undefined }
  /** No host shows it, but something still needs its frames (agent, phone, remote viewer). */
  | { kind: 'parked' }
  | { kind: 'hidden' }

// Why above the floating panel (z-45) but under modals (z-50): a page shown inside the
// floating panel must paint over the panel's own body, yet every dialog still opens above it.
const FLOATING_HOSTED_Z_INDEX = 46

export function resolveBrowserSlotPlacement({
  hostClaim,
  groupAnchorName,
  retainPaint
}: {
  hostClaim: BrowserPageHostClaim | null
  groupAnchorName: string | null
  retainPaint: boolean
}): BrowserSlotPlacement {
  if (hostClaim) {
    return {
      kind: 'hosted',
      anchorName: hostClaim.anchorName,
      zIndex: hostClaim.kind === 'floating' ? FLOATING_HOSTED_Z_INDEX : undefined
    }
  }
  if (groupAnchorName) {
    return { kind: 'hosted', anchorName: groupAnchorName, zIndex: undefined }
  }
  return retainPaint ? { kind: 'parked' } : { kind: 'hidden' }
}

export function browserSlotPlacementKey(placement: BrowserSlotPlacement): string {
  return placement.kind === 'hosted'
    ? `hosted:${placement.anchorName}:${placement.zIndex ?? ''}`
    : placement.kind
}

export function browserSlotStyle(placement: BrowserSlotPlacement): React.CSSProperties {
  if (placement.kind === 'hosted') {
    const { anchorName } = placement
    // Why fixed: the page layer sits at the app root, outside every surface, so the viewport is
    // its containing block and any host earlier in the document can be its anchor.
    return {
      position: 'fixed',
      positionAnchor: anchorName,
      top: `anchor(${anchorName} top)`,
      left: `anchor(${anchorName} left)`,
      width: `anchor-size(${anchorName} width)`,
      height: `anchor-size(${anchorName} height)`,
      display: 'flex',
      pointerEvents: 'auto',
      zIndex: placement.zIndex
    } as React.CSSProperties
  }
  if (placement.kind === 'parked') {
    // Why on-screen, transparent and under everything rather than display:none or off-screen:
    // Chromium stops painting a guest in a display:none subtree, and a zero-size or culled
    // guest reports 0x0 to the agent driving it.
    return {
      position: 'fixed',
      top: 0,
      left: 0,
      width: BROWSER_PAGE_PARK_SIZE.width,
      height: BROWSER_PAGE_PARK_SIZE.height,
      display: 'flex',
      opacity: 0,
      pointerEvents: 'none',
      zIndex: -1
    }
  }
  return { position: 'fixed', top: 0, left: 0, width: 0, height: 0, display: 'none' }
}
