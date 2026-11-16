import { PanelRightClose } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store'
import type { useCollectionResponsiveLayout } from './use-collection-responsive-layout'

/**
 * Says why the right sidebar the user just opened is not on screen, and how to get it back.
 *
 * Why this exists: the layout policy hides the panel when the window is too narrow for even its
 * narrowest form, and a hidden panel behind a toggle that reads "on" looks like a dead button. The
 * two ways out are named here: widen the window to the width given, or close the panel so the toggle
 * stops claiming it is open. The policy only suppresses an open sidebar, so no open-check is needed.
 */
export function RightSidebarSuppressedNotice({
  responsive
}: {
  responsive: Pick<
    ReturnType<typeof useCollectionResponsiveLayout>,
    'policy' | 'rightSidebarNeededWidth'
  >
}): React.JSX.Element | null {
  const setOpen = useAppStore((state) => state.setRightSidebarOpen)
  if (!responsive.policy.suppressRightSidebar) {
    return null
  }
  return (
    <div
      role="status"
      data-right-sidebar-suppressed-notice
      className="fixed right-3 top-12 z-50 flex max-w-sm items-start gap-3 rounded-lg border border-border bg-popover p-3 text-sm text-popover-foreground shadow-md"
    >
      <p className="min-w-0 flex-1">
        {translate(
          'agentStudio.chatSidebar.suppressedNotice',
          'The window is too narrow to show the right sidebar. Widen it to at least {{width}}px to show it, or close it.',
          { width: Math.ceil(responsive.rightSidebarNeededWidth) }
        )}
      </p>
      <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
        <PanelRightClose />
        {translate('agentStudio.chatSidebar.suppressedNoticeClose', 'Close sidebar')}
      </Button>
    </div>
  )
}
