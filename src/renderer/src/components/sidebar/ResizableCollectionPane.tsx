import { useState, type ComponentPropsWithoutRef } from 'react'
import { useSidebarResize, clampSidebarResizeWidth } from '@/hooks/useSidebarResize'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'

export function ResizableCollectionPane({
  defaultWidth,
  embedded = false,
  className,
  children,
  ...props
}: ComponentPropsWithoutRef<'aside'> & {
  defaultWidth: number
  embedded?: boolean
}): React.JSX.Element {
  const [width, setWidth] = useState(defaultWidth)
  const { containerRef, onResizeStart, isResizing } = useSidebarResize<HTMLElement>({
    isOpen: !embedded,
    width,
    minWidth: 180,
    maxWidth: 600,
    deltaSign: 1,
    setWidth
  })
  return (
    <aside
      {...props}
      ref={embedded ? undefined : containerRef}
      className={cn(
        'relative flex h-full min-h-0 flex-col overflow-hidden',
        embedded ? 'w-full flex-1' : 'shrink-0',
        className
      )}
      style={embedded ? undefined : { width }}
    >
      {children}
      {!embedded ? (
        <div
          role="separator"
          tabIndex={0}
          aria-label={translate('agentStudio.collection.resizeAria', 'Resize sidebar')}
          aria-orientation="vertical"
          aria-valuemin={180}
          aria-valuemax={600}
          aria-valuenow={width}
          data-collection-pane-resize-handle
          onMouseDown={onResizeStart}
          onKeyDown={(event) => {
            if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
              event.preventDefault()
              setWidth((current) =>
                clampSidebarResizeWidth(current + (event.key === 'ArrowRight' ? 10 : -10), 180, 600)
              )
            }
          }}
          className={cn(
            'group absolute right-0 top-0 z-20 flex h-full w-3 cursor-col-resize justify-end outline-none focus-visible:bg-ring/10',
            isResizing && 'bg-ring/10'
          )}
        >
          <span
            className={cn(
              'h-full w-px bg-transparent transition-colors group-hover:bg-ring/50 group-focus-visible:bg-ring',
              isResizing && 'bg-ring'
            )}
          />
        </div>
      ) : null}
    </aside>
  )
}
