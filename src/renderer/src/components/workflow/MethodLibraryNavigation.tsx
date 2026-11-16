import { TabsList, TabsTrigger } from '@/components/ui/tabs'
import { translate } from '@/i18n/i18n'

export function MethodLibraryHeading(): React.JSX.Element {
  return (
    <header className="border-b px-6 py-4">
      <p className="text-xs text-muted-foreground">
        {translate('agentStudio.methodLibrary.breadcrumb', 'Work / Method library')}
      </p>
      <h1 className="mt-1 text-xl font-semibold">
        {translate('agentStudio.methodLibrary.title', 'Method library')}
      </h1>
    </header>
  )
}

export function MethodLibraryTabList(): React.JSX.Element {
  return (
    <TabsList variant="line" className="mx-6 mt-3 shrink-0">
      <TabsTrigger value="runs">
        {translate('agentStudio.methodLibrary.runs', 'Run timeline')}
      </TabsTrigger>
      <TabsTrigger value="templates">
        {translate('agentStudio.methodLibrary.templates', 'Templates')}
      </TabsTrigger>
      <TabsTrigger value="edit">
        {translate('agentStudio.methodLibrary.edit', 'Edit steps')}
      </TabsTrigger>
    </TabsList>
  )
}
