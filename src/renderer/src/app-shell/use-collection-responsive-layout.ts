import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { DEFAULT_AGENT_SESSION_PANE_WIDTH } from '@/components/sessions/agent-session-directory-helpers'
import { RIGHT_SIDEBAR_MIN_WIDTH } from '@/components/right-sidebar/right-sidebar-width'
import { useAppStore } from '@/store'
import {
  COLLECTION_MIN_CENTER_WIDTH,
  fitRightSidebarWidth,
  resolveCollectionResponsivePolicy
} from './collection-responsive-policy'

type CollectionResponsiveLayoutInput = {
  /** Whether a collection column is on screen for the area the shell has selected. */
  active: boolean
  globalSidebarOpen: boolean
  globalSidebarWidth: number
  /**
   * The width the collection column paints at before anything has measured it.
   *
   * Why the caller supplies it: each collection persists its own dragged width,
   * and seeding this with another area's default would put the first frame on
   * the wrong side of the inline/overlay threshold — a visible flip once the
   * observer reports the real width. Defaults to the Agent-session directory's,
   * which is the collection the shell has carried the longest.
   */
  initialCollectionWidth?: number
  rightSidebarOpen: boolean
  rightSidebarWidth: number
}

export function useCollectionResponsiveLayout({
  active,
  globalSidebarOpen,
  globalSidebarWidth,
  initialCollectionWidth = DEFAULT_AGENT_SESSION_PANE_WIDTH,
  rightSidebarOpen,
  rightSidebarWidth
}: CollectionResponsiveLayoutInput) {
  const shellRef = useRef<HTMLDivElement>(null)
  const collectionRef = useRef<HTMLDivElement>(null)
  const [shellWidth, setShellWidth] = useState(0)
  const [collectionWidth, setCollectionWidth] = useState(initialCollectionWidth)
  const [collectionOverlayRequestedOpen, setCollectionOverlayOpen] = useState(false)

  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') {
      setShellWidth(window.innerWidth)
      return
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width && width > 0) {
        setShellWidth(width)
      }
    })
    if (shellRef.current) {
      observer.observe(shellRef.current)
    }
    return () => observer.disconnect()
  }, [])

  useLayoutEffect(() => {
    if (!active || typeof ResizeObserver === 'undefined') {
      return
    }
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width
      if (width && width > 0) {
        setCollectionWidth(width)
      }
    })
    if (collectionRef.current) {
      observer.observe(collectionRef.current)
    }
    return () => observer.disconnect()
  }, [active])

  const policy = useMemo(
    () =>
      resolveCollectionResponsivePolicy({
        active,
        shellWidth,
        globalSidebarWidth: globalSidebarOpen ? globalSidebarWidth : 0,
        collectionWidth,
        rightSidebarOpen,
        rightSidebarWidth
      }),
    [
      active,
      collectionWidth,
      globalSidebarOpen,
      globalSidebarWidth,
      rightSidebarOpen,
      rightSidebarWidth,
      shellWidth
    ]
  )

  const setRightSidebarPanelWidth = useAppStore((state) => state.setRightSidebarPanelWidth)
  const fittedRightSidebarWidth = fitRightSidebarWidth({
    shellWidth,
    globalSidebarWidth: globalSidebarOpen ? globalSidebarWidth : 0,
    collectionWidth,
    rightSidebarWidth
  })
  // Why: a width dragged wide in a larger window (or saved by an older build) would otherwise
  // leave the panel suppressed in every smaller one. Narrow the stored value to what fits.
  useEffect(() => {
    if (
      active &&
      rightSidebarOpen &&
      !policy.suppressRightSidebar &&
      fittedRightSidebarWidth < rightSidebarWidth
    ) {
      setRightSidebarPanelWidth(fittedRightSidebarWidth)
    }
  }, [
    active,
    fittedRightSidebarWidth,
    policy.suppressRightSidebar,
    rightSidebarOpen,
    rightSidebarWidth,
    setRightSidebarPanelWidth
  ])
  // Why published: the panel's own drag limit only knew the window width, so it could be dragged
  // wide enough to cover the conversation. It now stops where the centre column keeps its minimum.
  const setRightSidebarFitMaxWidth = useAppStore((state) => state.setRightSidebarFitMaxWidth)
  const fitMax =
    active && rightSidebarOpen
      ? fitRightSidebarWidth({
          shellWidth,
          globalSidebarWidth: globalSidebarOpen ? globalSidebarWidth : 0,
          collectionWidth,
          rightSidebarWidth: Number.MAX_SAFE_INTEGER
        })
      : null
  useEffect(() => {
    setRightSidebarFitMaxWidth(fitMax)
    return () => setRightSidebarFitMaxWidth(null)
  }, [fitMax, setRightSidebarFitMaxWidth])
  // The smallest window, in CSS px, in which the right sidebar can show beside everything else.
  const rightSidebarNeededWidth =
    (globalSidebarOpen ? globalSidebarWidth : 0) +
    collectionWidth +
    COLLECTION_MIN_CENTER_WIDTH +
    RIGHT_SIDEBAR_MIN_WIDTH

  const collectionOverlayOpen =
    policy.collectionMode === 'overlay' && collectionOverlayRequestedOpen

  return {
    shellRef,
    collectionRef,
    shellWidth,
    collectionWidth,
    rightSidebarNeededWidth,
    policy,
    collectionOverlayOpen,
    setCollectionOverlayOpen
  }
}
