import { SuperFactoryPage } from '@/components/factory/SuperFactoryPage'
import { Factory } from 'lucide-react'
import { useAppStore } from '@/store'
import { translate } from '@/i18n/i18n'
import { resolveActiveLeftSubmenu } from '@/app-shell/left-submenu'

/** Business placeholders and the existing shared Easel capability surface use one navigation. */
export default function SuperFactoryWorkspacePage(): React.JSX.Element {
  const openWorkspace = useAppStore((state) => state.openWorkspaceView)
  const selectedId = useAppStore((state) => state.selectedLeftSubmenuId)
  const pendingWorkflowRunId = useAppStore((state) => state.pendingWorkflowRunId)
  const active = resolveActiveLeftSubmenu({
    activeView: 'super-factory',
    selectedId,
    pendingWorkflowRunId
  })
  const workshop = active?.selected ?? null

  if (workshop?.id === 'shared-easel') {
    return <SuperFactoryPage title={workshop.label()} onClose={openWorkspace} />
  }

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="super-factory-workspace-page">
      <header className="flex shrink-0 flex-wrap items-center gap-2 border-b p-3">
        <h2 className="text-sm font-semibold" data-super-factory-workshop-title>
          {workshop === null
            ? translate('agentStudio.leftSubmenu.superFactoryTitle', 'Super Factory')
            : workshop.label()}
        </h2>
      </header>
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="max-w-md space-y-2 text-center" data-super-factory-workshop-unavailable>
          <Factory className="mx-auto size-8 text-muted-foreground" strokeWidth={1.5} />
          <p className="text-sm font-medium">
            {translate(
              'agentStudio.superFactory.workshopUnavailableTitle',
              'This workshop is not connected yet'
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.superFactory.workshopUnavailableBody',
              'Super Factory lists its workshops in the collection column. Opening one will show its own workspace once that workshop is built; the rest of Studio keeps working meanwhile.'
            )}
          </p>
        </div>
      </div>
    </div>
  )
}
