import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import {
  setBrowserPageUserControlled,
  useBrowserAgentDrivesAnyPage,
  useBrowserPageUserControlled
} from './browser-agent-activity-state'

/** Hands the page between its agent and the user; shown while an agent drives it or the user holds it. */
export function BrowserAgentControlBar({
  browserPageId
}: {
  browserPageId: string
}): React.JSX.Element | null {
  const agentActive = useBrowserAgentDrivesAnyPage([browserPageId])
  const held = useBrowserPageUserControlled(browserPageId)
  if (!held && !agentActive) {
    return null
  }
  const setHeld = (next: boolean): void => {
    setBrowserPageUserControlled(browserPageId, next)
    // Why: main is the gate; if it never answers yes the agent still drives, so the mirror must not claim otherwise.
    void Promise.resolve(window.api.browser.setUserControl?.({ browserPageId, held: next }))
      .then((ok) => {
        if (ok !== true && next) {
          setBrowserPageUserControlled(browserPageId, false)
        }
      })
      .catch(() => {
        if (next) {
          setBrowserPageUserControlled(browserPageId, false)
        }
      })
  }
  return (
    <div
      data-browser-agent-control-bar
      className="absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-2 rounded-full border border-border bg-popover/95 py-1 pr-1 pl-3 text-xs text-popover-foreground shadow-md"
    >
      <span
        aria-hidden
        className={cn(
          'size-1.5 shrink-0 rounded-full',
          held ? 'bg-amber-500' : 'animate-pulse bg-sky-500'
        )}
      />
      <span className="whitespace-nowrap">
        {held
          ? translate('browser.userControl.userHolds', 'You have control · the agent is paused')
          : translate('browser.userControl.agentActive', 'The agent is using this page')}
      </span>
      <Button
        size="xs"
        variant={held ? 'default' : 'secondary'}
        className="rounded-full"
        onClick={() => setHeld(!held)}
      >
        {held
          ? translate('browser.userControl.handBack', 'Hand back')
          : translate('browser.userControl.takeOver', 'Take control')}
      </Button>
    </div>
  )
}
