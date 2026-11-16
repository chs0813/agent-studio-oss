import { describe, expect, it } from 'vitest'
import { RIGHT_SIDEBAR_MIN_WIDTH } from '@/components/right-sidebar/right-sidebar-width'
import {
  COLLECTION_MIN_CENTER_WIDTH,
  fitRightSidebarWidth,
  resolveCollectionResponsivePolicy
} from './collection-responsive-policy'

const base = {
  active: true,
  shellWidth: 1400,
  globalSidebarWidth: 280,
  collectionWidth: 320,
  rightSidebarOpen: true,
  rightSidebarWidth: 280
}

describe('resolveCollectionResponsivePolicy', () => {
  it('keeps all regions visible when the center has its minimum width', () => {
    expect(resolveCollectionResponsivePolicy(base)).toEqual({
      suppressRightSidebar: false,
      collectionMode: 'inline',
      centerConstrained: false
    })
  })

  it('suppresses the right auxiliary region before changing the collection', () => {
    expect(resolveCollectionResponsivePolicy({ ...base, shellWidth: 1200 })).toEqual({
      suppressRightSidebar: true,
      collectionMode: 'inline',
      centerConstrained: false
    })
  })

  it('turns the collection into an overlay only after the right region is suppressed', () => {
    expect(resolveCollectionResponsivePolicy({ ...base, shellWidth: 1000 })).toEqual({
      suppressRightSidebar: true,
      collectionMode: 'overlay',
      centerConstrained: false
    })
  })

  it('does not reserve width for a right sidebar the user already closed', () => {
    expect(
      resolveCollectionResponsivePolicy({ ...base, shellWidth: 1200, rightSidebarOpen: false })
    ).toEqual({
      suppressRightSidebar: false,
      collectionMode: 'inline',
      centerConstrained: false
    })
  })

  it('reports the final unavoidable constraint without changing global-sidebar state', () => {
    expect(
      resolveCollectionResponsivePolicy({
        ...base,
        shellWidth: base.globalSidebarWidth + COLLECTION_MIN_CENTER_WIDTH - 1
      })
    ).toEqual({
      suppressRightSidebar: true,
      collectionMode: 'overlay',
      centerConstrained: true
    })
  })

  it('keeps the right sidebar when only its stored width is too wide for the window', () => {
    // 280 + 320 + 480 = 1080; 1400 leaves 320, enough for the minimum panel but not for 945.
    const wide = { ...base, rightSidebarWidth: 945 }
    expect(resolveCollectionResponsivePolicy(wide).suppressRightSidebar).toBe(false)
    expect(fitRightSidebarWidth(wide)).toBe(320)
  })

  it('fits the stored width to the room left, never below the panel minimum', () => {
    expect(fitRightSidebarWidth({ ...base, rightSidebarWidth: 280 })).toBe(280)
    expect(fitRightSidebarWidth({ ...base, shellWidth: 1200, rightSidebarWidth: 600 })).toBe(
      RIGHT_SIDEBAR_MIN_WIDTH
    )
    expect(fitRightSidebarWidth({ ...base, shellWidth: 0, rightSidebarWidth: 600 })).toBe(600)
  })

  it('does not affect the native project layout', () => {
    expect(resolveCollectionResponsivePolicy({ ...base, active: false, shellWidth: 700 })).toEqual({
      suppressRightSidebar: false,
      collectionMode: 'inline',
      centerConstrained: false
    })
  })
})
