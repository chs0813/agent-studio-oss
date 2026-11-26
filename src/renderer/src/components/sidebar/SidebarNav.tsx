import React from 'react'
import { CalendarClock, EyeOff, Files, GitFork, Search, Smartphone } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/store'
import { cn } from '@/lib/utils'
import { useShortcutKeyComboDetails } from '@/hooks/useShortcutLabel'
import { useMobileSidebarOnboardingBadge } from './mobile-sidebar-onboarding-badge'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { SetupGuideSidebarEntry } from './SetupGuideSidebarEntry'
import { SidebarTaskNavButton } from './SidebarTaskNavButton'
import { ProjectsNavEntry } from './ProjectsNavEntry'
import { ProjectExtensionNav } from './ProjectExtensionNav'
import { HideSidebarMenu } from './sidebar-nav-controls'
import { SidebarNavItem } from './SidebarNavItem'
import { useNavigationRailPresentation } from './NavigationRailContext'
import { translate } from '@/i18n/i18n'
import { lazyWithRetry } from '@/lib/lazy-with-retry'
import type { GlobalSettings } from '../../../../shared/global-settings-types'

export { getSetupGuideSidebarEntryReady, shouldShowSetupGuideEntry } from './SetupGuideSidebarEntry'

export function shouldShowMobileButton(
  settings: Partial<Pick<GlobalSettings, 'showMobileButton'>> | null | undefined
): boolean {
  return settings?.showMobileButton !== false
}

export function shouldShowAutomationsButton(
  settings: Partial<Pick<GlobalSettings, 'showAutomationsButton'>> | null | undefined
): boolean {
  return settings?.showAutomationsButton !== false
}

export function shouldShowArtifactsButton(
  settings: Partial<Pick<GlobalSettings, 'showArtifactsButton'>> | null | undefined
): boolean {
  return settings?.showArtifactsButton === true
}

export function shouldShowSkillsButton(
  settings: Partial<Pick<GlobalSettings, 'showSkillsButton'>> | null | undefined
): boolean {
  return settings?.showSkillsButton === true
}

export function shouldShowAgentDashboardButton(
  settings: Partial<Pick<GlobalSettings, 'experimentalAgentDashboardPopout'>> | null | undefined
): boolean {
  return settings?.experimentalAgentDashboardPopout === true
}

const AgentDashboardSidebarEntry = lazyWithRetry(() => import('./AgentDashboardSidebarEntry'))

const SidebarNav = React.memo(function SidebarNav() {
  // Why: this memo boundary needs its own language subscription, while
  // translate() preserves Orca's pseudo-localization behavior.
  useTranslation()
  const { compact } = useNavigationRailPresentation()
  const worktreePaletteShortcutCombos = useShortcutKeyComboDetails('worktree.palette')
  const openAutomationsPage = useAppStore((s) => s.openAutomationsPage)
  const openMobilePage = useAppStore((s) => s.openMobilePage)
  const openArtifactsPage = useAppStore((s) => s.openArtifactsPage)
  const openWorkflowPage = useAppStore((s) => s.openWorkflowPage)
  const openModal = useAppStore((s) => s.openModal)
  const updateSettings = useAppStore((s) => s.updateSettings)
  const activeView = useAppStore((s) => s.activeView)
  const showAgentDashboardButton = useAppStore((s) => shouldShowAgentDashboardButton(s.settings))
  const showAutomationsButton = useAppStore((s) => shouldShowAutomationsButton(s.settings))
  const showMobileButton = useAppStore((s) => shouldShowMobileButton(s.settings))
  const showArtifactsButton = useAppStore((s) => shouldShowArtifactsButton(s.settings))
  const automationsActive = activeView === 'automations'
  const mobileActive = activeView === 'mobile'
  const artifactsActive = activeView === 'artifacts'
  const workflowActive = activeView === 'workflow'
  const mobileOnboardingBadge = useMobileSidebarOnboardingBadge(showMobileButton)
  const hideAutomationsButton = React.useCallback(() => {
    void updateSettings({ showAutomationsButton: false })
  }, [updateSettings])
  const hideMobileButton = React.useCallback(() => {
    void updateSettings({ showMobileButton: false })
  }, [updateSettings])
  const hideArtifactsButton = React.useCallback(() => {
    void updateSettings({ showArtifactsButton: false })
  }, [updateSettings])

  return (
    <div
      className={cn('flex flex-col gap-0.5 pt-2 pb-1', compact ? 'px-1.5' : 'px-2')}
      data-contextual-tour-target="sidebar-navigation"
    >
      <SidebarNavItem
        variant="subtle"
        icon={Search}
        label={translate('auto.components.sidebar.SidebarNav.80611a8b10', 'Search')}
        aria-label={translate(
          'auto.components.sidebar.SidebarNav.0c3395fd32',
          'Search worktrees and browser tabs'
        )}
        shortcuts={worktreePaletteShortcutCombos}
        revealShortcutsOnHover
        onClick={() => openModal('worktree-palette')}
      />
      <SetupGuideSidebarEntry />
      <ProjectExtensionNav
        workHasDot={mobileOnboardingBadge.visible}
        dashboard={
          <>
            {showAgentDashboardButton ? (
              <React.Suspense fallback={null}>
                <AgentDashboardSidebarEntry />
              </React.Suspense>
            ) : null}
          </>
        }
        work={
          <>
            <SidebarTaskNavButton
              label={translate('agentStudio.navigation.externalTasks', '外部任务')}
            />
            {showAutomationsButton ? (
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <SidebarNavItem
                    icon={CalendarClock}
                    label={translate('agentStudio.navigation.triggers', '触发器')}
                    active={automationsActive}
                    onClick={openAutomationsPage}
                  />
                </ContextMenuTrigger>
                <HideSidebarMenu onHide={hideAutomationsButton} />
              </ContextMenu>
            ) : null}
            <SidebarNavItem
              icon={GitFork}
              data-workflow-nav-entry=""
              label={translate('agentStudio.navigation.methods', '方法库')}
              active={workflowActive}
              onClick={() => openWorkflowPage()}
            />
          </>
        }
        venue={
          <>
            <ProjectsNavEntry />
            {showArtifactsButton ? (
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <SidebarNavItem
                    icon={Files}
                    label={translate('auto.components.sidebar.SidebarNav.artifacts', 'Artifacts')}
                    active={artifactsActive}
                    onClick={openArtifactsPage}
                  />
                </ContextMenuTrigger>
                <HideSidebarMenu onHide={hideArtifactsButton} />
              </ContextMenu>
            ) : null}
            {showMobileButton ? (
              <ContextMenu>
                <ContextMenuTrigger asChild>
                  <div
                    className={cn(
                      'group flex w-full items-center rounded-md text-[13px] font-medium tracking-tight transition-colors',
                      mobileActive
                        ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
                        : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
                    )}
                  >
                    <SidebarNavItem
                      icon={Smartphone}
                      label={translate(
                        'auto.components.sidebar.SidebarNav.1b5c41caee',
                        'Orca Mobile'
                      )}
                      active={mobileActive}
                      compactDot={mobileOnboardingBadge.visible}
                      badge={
                        mobileOnboardingBadge.visible ? (
                          <span className="shrink-0 rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground">
                            {translate('auto.components.sidebar.SidebarNav.c86d83b5c3', 'New')}
                          </span>
                        ) : undefined
                      }
                      className="min-w-0 flex-1 hover:bg-transparent"
                      onClick={() => {
                        mobileOnboardingBadge.dismiss()
                        openMobilePage()
                      }}
                    />
                    {mobileOnboardingBadge.hasPairedDevice ? (
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-xs"
                            className={cn(
                              'mr-1 text-worktree-sidebar-foreground/55 hover:bg-worktree-sidebar-foreground/10 hover:text-worktree-sidebar-foreground',
                              mobileActive &&
                                'text-worktree-sidebar-accent-foreground/70 hover:text-worktree-sidebar-accent-foreground'
                            )}
                            onClick={(event) => {
                              event.stopPropagation()
                              hideMobileButton()
                            }}
                            aria-label={translate(
                              'auto.components.sidebar.SidebarNav.d599269755',
                              'Hide from sidebar'
                            )}
                          >
                            <EyeOff className="size-3.5" />
                          </Button>
                        </TooltipTrigger>
                        <TooltipContent side="top" sideOffset={4}>
                          {translate(
                            'auto.components.sidebar.SidebarNav.d599269755',
                            'Hide from sidebar'
                          )}
                        </TooltipContent>
                      </Tooltip>
                    ) : null}
                  </div>
                </ContextMenuTrigger>
                <HideSidebarMenu onHide={hideMobileButton} />
              </ContextMenu>
            ) : null}{' '}
          </>
        }
      />
    </div>
  )
})

export default SidebarNav
