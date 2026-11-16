import type { StudioUsageControls } from '../../shared/studio-usage-controls'

/** Set once at startup (studio-usage-controls-wiring.ts); read by the dashboard IPC. */
let source: (() => StudioUsageControls) | null = null

export function setStudioUsageControlsSource(next: (() => StudioUsageControls) | null): void {
  source = next
}

export function readStudioUsageControls(): StudioUsageControls | null {
  return source ? source() : null
}
