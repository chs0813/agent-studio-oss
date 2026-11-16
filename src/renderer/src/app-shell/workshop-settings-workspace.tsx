import { lazy } from 'react'
import { useAppStore } from '@/store'
import ProjectExtensionWorkspace from '../components/project-extensions/ProjectExtensionWorkspace'
import type { UiViewHistory } from '../store/slices/ui/ui-slice-contract-core'

const SuperFactoryWorkspacePage = lazy(
  () => import('../components/super-factory/SuperFactoryWorkspacePage')
)

/** Keep unsent workshop forms mounted during a visit to the existing Settings page. */
export function WorkshopSettingsWorkspace({
  activeView
}: {
  activeView: UiViewHistory
}): React.JSX.Element | null {
  const previousView = useAppStore((state) => state.previousViewBeforeSettings)
  const extension = useAppStore((state) => state.activeProjectExtension)
  const inSettings = activeView === 'settings'
  const origin = inSettings ? previousView : activeView
  const legacyFactory = origin === 'terminal' && extension === 'super-factory'
  if (origin !== 'super-factory' && !legacyFactory) {
    return null
  }
  return (
    <div
      className={inSettings ? 'hidden' : 'contents'}
      hidden={inSettings}
      aria-hidden={inSettings ? true : undefined}
    >
      {legacyFactory ? <ProjectExtensionWorkspace /> : <SuperFactoryWorkspacePage />}
    </div>
  )
}
