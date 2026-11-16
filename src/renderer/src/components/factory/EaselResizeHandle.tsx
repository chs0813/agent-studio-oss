import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'
import {
  resizeEaselWorkbench,
  useEaselWorkbenchLayout,
  type EaselWorkbenchLayout
} from './easel-workbench-layout'

/** A draggable divider for one workbench pane; `sign` is +1 when dragging right/down grows it. */
export function EaselResizeHandle({
  pane,
  axis,
  sign,
  className
}: {
  pane: keyof EaselWorkbenchLayout
  axis: 'x' | 'y'
  sign: 1 | -1
  className: string
}): React.JSX.Element {
  const layout = useEaselWorkbenchLayout()
  const start = (event: React.PointerEvent<HTMLDivElement>): void => {
    event.preventDefault()
    const origin = axis === 'x' ? event.clientX : event.clientY
    const startSize = layout[pane]
    const move = (moveEvent: PointerEvent): void => {
      const position = axis === 'x' ? moveEvent.clientX : moveEvent.clientY
      resizeEaselWorkbench(pane, startSize + (position - origin) * sign)
    }
    const stop = (): void => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', stop)
      document.body.style.removeProperty('cursor')
    }
    document.body.style.cursor = axis === 'x' ? 'col-resize' : 'row-resize'
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', stop)
  }
  const step = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    const keys = axis === 'x' ? ['ArrowLeft', 'ArrowRight'] : ['ArrowUp', 'ArrowDown']
    const index = keys.indexOf(event.key)
    if (index !== -1) {
      event.preventDefault()
      resizeEaselWorkbench(pane, layout[pane] + (index === 1 ? 16 : -16) * sign)
    }
  }
  return (
    <div
      role="separator"
      tabIndex={0}
      aria-orientation={axis === 'x' ? 'vertical' : 'horizontal'}
      aria-valuenow={layout[pane]}
      aria-label={translate('agentStudio.easel.resizePane', '拖动调整大小')}
      onPointerDown={start}
      onKeyDown={step}
      className={cn(
        'z-10 bg-transparent transition-colors hover:bg-border focus-visible:bg-ring focus-visible:outline-none',
        axis === 'x' ? 'h-full w-1 cursor-col-resize' : 'h-1 w-full cursor-row-resize',
        className
      )}
    />
  )
}
