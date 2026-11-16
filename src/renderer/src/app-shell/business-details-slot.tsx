import {
  createContext,
  useContext,
  useMemo,
  useState,
  type ComponentProps,
  type ReactNode
} from 'react'
import { createPortal } from 'react-dom'
import { useAppStore } from '@/store'
import { Button } from '@/components/ui/button'
import { DETAILS_CONTENT_GUARD } from '@/components/right-sidebar/details-content-guard'

type DetailsSlot = {
  target: HTMLDivElement | null
  setTarget: (target: HTMLDivElement | null) => void
}

const DetailsContext = createContext<DetailsSlot | null>(null)

/**
 * The way into the details pane, shared by every surface that owns one.
 *
 * Why callers may pass button props: the same control has to read as a labelled row in one surface
 * and as a compact action in another, and a second component for the compact form would be a second
 * place that knows how the pane opens. The caller's props are spread first so the behaviour this
 * button exists for — opening the pane — cannot be replaced from the outside, and the test hook
 * stays on the element whichever form the caller asked for.
 */
export function BusinessDetailsButton({
  children,
  ...props
}: { children: ReactNode } & Omit<ComponentProps<typeof Button>, 'children'>): React.JSX.Element {
  // Why a toggle: on Studio pages this is the only right-sidebar switch, so it must also reopen.
  const open = useAppStore((state) => state.rightSidebarOpen)
  const setOpen = useAppStore((state) => state.setRightSidebarOpen)
  return (
    <Button
      variant="ghost"
      size="sm"
      {...props}
      aria-pressed={open}
      onClick={() => setOpen(!open)}
      data-business-open-details
    >
      {children}
    </Button>
  )
}

export function BusinessDetailsProvider({ children }: { children: ReactNode }): React.JSX.Element {
  const [target, setTarget] = useState<HTMLDivElement | null>(null)
  const value = useMemo(() => ({ target, setTarget }), [target])
  return <DetailsContext.Provider value={value}>{children}</DetailsContext.Provider>
}

export function BusinessDetailsTarget(): React.JSX.Element {
  const slot = useContext(DetailsContext)
  return (
    <div
      ref={slot?.setTarget}
      className={`min-h-0 flex-1 overflow-y-auto scrollbar-sleek ${DETAILS_CONTENT_GUARD}`}
      data-business-details-target
    />
  )
}

export function BusinessDetails({ children }: { children: ReactNode }): React.ReactNode {
  const slot = useContext(DetailsContext)
  // Standalone pages retain their inline details; the desktop shell owns one target.
  if (!slot) {
    return children
  }
  return slot.target ? createPortal(children, slot.target) : null
}
