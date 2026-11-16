import { Boxes } from 'lucide-react'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'

/**
 * The global navigation's Projects entry (①).
 *
 * Why one entry rather than one per project group: groups nest through
 * `parentGroupId`, so laying them out in the navigation would make ① grow with the
 * user's data. The entry selects the project *area*; the hierarchy itself belongs
 * to the collection column, where it can collapse.
 *
 * Why it is not the same icon as a project group header: ②'s first level is the
 * project group, and repeating the glyph at both levels would make two different
 * things look like one.
 */
export function ProjectsNavEntry(): React.JSX.Element {
  const activeView = useAppStore((state) => state.activeView)
  const activeProjectExtension = useAppStore((state) => state.activeProjectExtension)
  const openWorkspaceView = useAppStore((state) => state.openWorkspaceView)
  // Why: a project extension replaces the workspace surface, so the workspace is
  // not what the user is looking at even though the view id is still 'terminal'.
  const active = activeView === 'terminal' && activeProjectExtension === null

  return (
    <button
      type="button"
      data-projects-nav-entry=""
      onClick={openWorkspaceView}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] font-medium tracking-tight transition-colors',
        active
          ? 'bg-worktree-sidebar-accent text-worktree-sidebar-accent-foreground'
          : 'text-worktree-sidebar-foreground/60 hover:bg-worktree-sidebar-foreground/8'
      )}
    >
      <Boxes
        className={cn('size-4 shrink-0', !active && 'text-worktree-sidebar-foreground/30')}
        strokeWidth={active ? 2.25 : 1.75}
      />
      <span className="flex-1">{translate('agentStudio.nav.projects', 'Projects')}</span>
    </button>
  )
}
