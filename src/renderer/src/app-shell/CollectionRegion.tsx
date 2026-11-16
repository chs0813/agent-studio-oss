import { useEffect, type ReactNode, type RefObject } from 'react'
import { PanelLeftOpen, X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

type CollectionRegionProps = {
  /** Whether any collection fills the column at all. */
  active: boolean
  /** The collection itself. It owns its own width, header, and resize handle. */
  children: ReactNode
  collectionRef: RefObject<HTMLDivElement | null>
  mode: 'inline' | 'overlay'
  overlayOpen: boolean
  onOverlayOpenChange: (open: boolean) => void
  /** Reopen button copy, so the control names the collection it restores. */
  overlayLabel: string
  /** Close button copy, mirroring `overlayLabel`. */
  closeLabel: string
}

/**
 * The shell's collection column (②).
 *
 * Why it takes its content instead of naming one: the column shows the sub-menus
 * of whatever the global navigation has selected, so which collection it holds is
 * the shell's decision, not this component's. It owns only the two things that are
 * the same for every collection — where the column sits, and how it degrades when
 * the window is too narrow to keep it inline.
 *
 * Why the collection owns its own width: the workspace tree and the session
 * directory each persist a width their users have already dragged. This region
 * adds no second width on top of theirs.
 */
export function CollectionRegion({
  active,
  children,
  collectionRef,
  mode,
  overlayOpen,
  onOverlayOpenChange,
  overlayLabel,
  closeLabel
}: CollectionRegionProps): React.JSX.Element | null {
  const overlay = mode === 'overlay'

  useEffect(() => {
    if (!active || !overlay || !overlayOpen) {
      return
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === 'Escape') {
        onOverlayOpenChange(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [active, onOverlayOpenChange, overlay, overlayOpen])

  if (!active) {
    return null
  }

  return (
    <>
      <div
        ref={collectionRef}
        className={cn(
          'shrink-0',
          overlay && !overlayOpen && 'hidden',
          overlay &&
            overlayOpen &&
            'absolute inset-y-0 left-0 z-30 w-[min(320px,100%)] border-r border-border bg-background shadow-lg'
        )}
        data-collection-mode={mode}
        data-collection-open={!overlay || overlayOpen ? 'true' : 'false'}
      >
        {children}
        {overlay ? (
          <Button
            variant="ghost"
            size="icon"
            className="absolute right-2 top-2 z-40 size-8 bg-background/90"
            aria-label={closeLabel}
            title={closeLabel}
            onClick={() => onOverlayOpenChange(false)}
            data-collection-close
          >
            <X className="size-4" />
          </Button>
        ) : null}
      </div>
      {overlay && !overlayOpen ? (
        <Button
          variant="outline"
          size="sm"
          className="absolute left-2 top-2 z-20 bg-background/90 shadow-sm"
          onClick={() => onOverlayOpenChange(true)}
          data-collection-open-trigger
        >
          <PanelLeftOpen className="size-4" />
          {overlayLabel}
        </Button>
      ) : null}
    </>
  )
}
