import { Boxes } from 'lucide-react'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { SidebarNavItem } from './SidebarNavItem'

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
    <SidebarNavItem
      data-projects-nav-entry=""
      icon={Boxes}
      label={translate('agentStudio.nav.projects', 'Projects')}
      active={active}
      onClick={openWorkspaceView}
    />
  )
}
