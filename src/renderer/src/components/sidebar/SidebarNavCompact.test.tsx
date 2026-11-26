// @vitest-environment happy-dom

import type { ReactNode } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Search, Briefcase } from 'lucide-react'
import { getDefaultSettings } from '../../../../shared/constants'
import { NavigationRailPresentationContext } from './NavigationRailContext'
import { SidebarNavItem } from './SidebarNavItem'
import { StudioNavigationSection } from './StudioNavigationSection'
import { StudioNavigationButton } from './StudioNavigationButton'

const mocks = vi.hoisted(() => ({
  state: {} as Record<string, unknown>,
  openModal: vi.fn(),
  openMobilePage: vi.fn(),
  openProjectExtension: vi.fn(),
  dismissMobileBadge: vi.fn(),
  mobileBadgeVisible: true
}))

vi.mock('@/store', () => ({
  useAppStore: (selector: (state: Record<string, unknown>) => unknown) => selector(mocks.state)
}))

vi.mock('@/store/selectors', () => ({
  useRepoMap: () => new Map()
}))

vi.mock('@/hooks/useShortcutLabel', () => ({
  useShortcutKeyComboDetails: () => [{ keys: ['⌘', 'J'], doubleTap: false }]
}))

vi.mock('./mobile-sidebar-onboarding-badge', () => ({
  useMobileSidebarOnboardingBadge: () => ({
    visible: mocks.mobileBadgeVisible,
    hasPairedDevice: false,
    dismiss: mocks.dismissMobileBadge
  })
}))

vi.mock('../setup-guide/use-setup-guide-progress', () => ({
  useSetupGuideProgress: () => ({
    ready: true,
    coreDoneCount: 0,
    coreTotal: 1,
    stepDone: {}
  })
}))

vi.mock('@/components/ui/tooltip', () => ({
  TooltipProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  Tooltip: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
  TooltipContent: ({ children }: { children: ReactNode }) => (
    <span data-testid="tooltip-content">{children}</span>
  )
}))

import SidebarNav from './SidebarNav'

const COMPACT_CONTEXT = { compact: true, tooltipAvailable: true } as const

beforeEach(() => {
  vi.clearAllMocks()
  mocks.mobileBadgeVisible = true
  Object.defineProperty(window, 'api', {
    configurable: true,
    value: {
      studioDashboard: {
        onChanged: () => () => {},
        onOpenEvent: () => () => {},
        getSnapshot: async () => ({ alerts: [] })
      }
    }
  })
  mocks.state = {
    settings: getDefaultSettings('/tmp'),
    repos: [],
    activeView: 'terminal',
    activeProjectExtension: null,
    activeRepoId: null,
    activeModal: null,
    persistedUIReady: true,
    setupGuideSidebarDismissed: false,
    setSetupGuideSidebarDismissed: vi.fn(),
    openModal: mocks.openModal,
    openMobilePage: mocks.openMobilePage,
    openProjectExtension: mocks.openProjectExtension,
    openAutomationsPage: vi.fn(),
    openArtifactsPage: vi.fn(),
    openWorkflowPage: vi.fn(),
    openWorkspaceView: vi.fn(),
    openTaskPage: vi.fn(),
    updateSettings: vi.fn(),
    setStudioDashboardView: vi.fn(),
    setAgentDirectoryView: vi.fn(),
    openRoomDirectory: vi.fn(),
    setAgentChatSystem: vi.fn(),
    agentChatSystem: 'claude',
    agentDirectoryView: 'list',
    studioDashboardView: 'overview',
    roomDirectoryMode: 'group',
    preflightStatus: { glab: { installed: false } },
    preflightStatusChecked: true,
    refreshPreflightStatus: vi.fn(),
    linearStatus: { connected: false },
    linearStatusChecked: true,
    checkLinearConnection: vi.fn(),
    prefetchWorkItems: vi.fn()
  }
})

afterEach(cleanup)

describe('Sidebar compact icon mode', () => {
  it('renders icon-only buttons with tooltip label, shortcuts, and dot in compact mode', () => {
    const { container } = render(
      <NavigationRailPresentationContext.Provider value={COMPACT_CONTEXT}>
        <SidebarNavItem
          icon={Search}
          label="Search"
          compactDot
          shortcuts={[{ keys: ['⌘', 'J'], doubleTap: false }]}
        />
      </NavigationRailPresentationContext.Provider>
    )

    const button = screen.getByRole('button', { name: 'Search' })
    expect(button.textContent).toBe('')
    expect(button.querySelector('[data-nav-compact-dot]')).not.toBeNull()
    const tooltip = container.querySelector('[data-testid="tooltip-content"]')
    expect(tooltip?.textContent).toContain('Search')
    expect(tooltip?.textContent).toContain('⌘')
    expect(tooltip?.textContent).toContain('J')
  })

  it('renders StudioNavigationSection as an icon button that opens a full-label flyout popover', () => {
    const onOrderClick = vi.fn()
    render(
      <NavigationRailPresentationContext.Provider value={COMPACT_CONTEXT}>
        <StudioNavigationSection label="Work" icon={Briefcase} active={false} hasDot>
          <StudioNavigationButton label="Orders" onClick={onOrderClick} />
        </StudioNavigationSection>
      </NavigationRailPresentationContext.Provider>
    )

    const trigger = screen.getByRole('button', { name: 'Work' })
    expect(trigger.textContent).toBe('')
    expect(trigger.querySelector('[data-nav-compact-dot]')).not.toBeNull()
    expect(screen.queryByRole('button', { name: 'Orders' })).toBeNull()

    fireEvent.click(trigger)
    const orderButton = screen.getByRole('button', { name: 'Orders' })
    expect(orderButton.textContent).toBe('Orders')
    fireEvent.click(orderButton)
    expect(onOrderClick).toHaveBeenCalledOnce()
    expect(screen.queryByRole('button', { name: 'Orders' })).toBeNull()
  })

  it('keeps SidebarNav compact with zero visible text inside the rail while surfacing dots and flyouts', () => {
    const { container } = render(
      <NavigationRailPresentationContext.Provider value={COMPACT_CONTEXT}>
        <SidebarNav />
      </NavigationRailPresentationContext.Provider>
    )

    const nav = container.querySelector('[data-contextual-tour-target="sidebar-navigation"]')!
    // No visible text labels inside rail buttons when compact (only icon SVGs / progress ring + dots).
    for (const button of nav.querySelectorAll('button')) {
      expect(button.querySelector('span.truncate')).toBeNull()
      if (button.getAttribute('data-contextual-tour-target') !== 'setup-guide-entry') {
        expect(button.textContent).toBe('')
      }
    }
    // Setup guide and Work section show compact indicator dots for incomplete / new badges.
    const workTrigger = screen.getByRole('button', { name: 'Work' })
    expect(workTrigger.querySelector('[data-nav-compact-dot]')).not.toBeNull()
    const setupTrigger = screen.getByRole('button', { name: 'Onboarding checklist' })
    expect(setupTrigger.querySelector('[data-nav-compact-dot]')).not.toBeNull()

    // Clicking Work opens flyout with full expanded entries including Mobile badge.
    fireEvent.click(workTrigger)
    const mobileFlyoutButton = screen.getByRole('button', { name: /Agent Studio Mobile/ })
    expect(mobileFlyoutButton.textContent).toContain('New')
    fireEvent.click(mobileFlyoutButton)
    expect(mocks.openMobilePage).toHaveBeenCalledOnce()
  })
})
