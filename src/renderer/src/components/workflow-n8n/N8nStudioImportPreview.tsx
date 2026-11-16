import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'
import { N8nNativeHostIntegrationCard } from '@/components/settings/N8nNativeHostIntegrationCard'
import type { N8nStudioImportPreview as Preview } from '../../../../shared/workflow-n8n-studio-import'

export function N8nStudioImportPreview({
  preview,
  busy,
  onRefresh
}: {
  preview: Preview
  busy: boolean
  onRefresh: () => void
}): React.JSX.Element {
  return (
    <section className="space-y-3 text-sm" data-n8n-studio-import-preview>
      <h3 className="font-medium">
        {translate('agentStudio.n8nWorkflow.sourceVersion', '{{title}} · v{{version}}', {
          title: preview.title,
          version: preview.version
        })}
      </h3>
      <p>
        {(preview.agents ?? [preview.agent])
          .map((agent) =>
            agent
              ? `${agent.displayName} · ${agent.system}`
              : translate(
                  'agentStudio.n8nStudioImport.missingAgent',
                  'The source Agent is unavailable.'
                )
          )
          .join(' → ')}
      </p>
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.n8nStudioImport.originalWorkspace',
          'This workflow uses the existing Agent’s workspace, model and permissions. Source version and plan references are preserved in n8n.'
        )}
      </p>
      {!preview.ready ? (
        <p role="status" className="text-sm text-muted-foreground">
          {translate(
            'agentStudio.n8nStudioImport.dependencies',
            'Enable the bridge and make the source Agent available, then refresh import dependencies.'
          )}
        </p>
      ) : null}
      <N8nNativeHostIntegrationCard onStatusChanged={onRefresh} />
      <Button variant="outline" disabled={busy} onClick={onRefresh}>
        {translate('agentStudio.n8nStudioImport.refresh', 'Refresh import dependencies')}
      </Button>
    </section>
  )
}
