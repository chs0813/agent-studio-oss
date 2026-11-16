import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import type { N8nWorkflowSummary } from '../../../../shared/workflow-n8n-engine-types'
import { useN8nWorkflowImport, type N8nImportApi } from './use-n8n-workflow-import'
import { N8nStudioImportPreview } from './N8nStudioImportPreview'

export function N8nWorkflowImportDialog({
  api,
  open,
  onOpenChange,
  onImported
}: {
  api: N8nImportApi
  open: boolean
  onOpenChange: (open: boolean) => void
  onImported: (workflow: N8nWorkflowSummary) => void
}): React.JSX.Element {
  const {
    preview: result,
    busy,
    error,
    read,
    refresh,
    importWorkflow
  } = useN8nWorkflowImport(api, open, onImported, onOpenChange)
  const preview = result?.kind === 'n8n' ? result.value : null
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="scrollbar-sleek max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {translate('agentStudio.n8nWorkflow.import', 'Import workflow')}
          </DialogTitle>
        </DialogHeader>
        <label className="space-y-2 text-sm">
          <span>
            {translate('agentStudio.n8nWorkflow.importFile', 'n8n or Studio workflow JSON')}
          </span>
          <Input
            type="file"
            accept=".json,application/json"
            disabled={busy}
            onChange={(event) => void read(event.target.files?.[0])}
          />
        </label>
        {result?.kind === 'studio' ? (
          <N8nStudioImportPreview
            preview={result.value}
            busy={busy}
            onRefresh={() => void refresh()}
          />
        ) : null}
        {preview ? (
          <section className="space-y-3 text-sm" data-n8n-import-preview>
            <h3 className="font-medium">{preview.workflow.name}</h3>
            <div>
              <p className="text-muted-foreground">
                {translate('agentStudio.n8nWorkflow.nodeDependencies', 'Node dependencies')}
              </p>
              <ul className="list-inside list-disc">
                {preview.nodeTypes.map((type) => (
                  <li className="break-all" key={type}>
                    {type}
                  </li>
                ))}
              </ul>
            </div>
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.n8nWorkflow.dependencyNotice',
                'Confirm these nodes and versions are available in the original n8n editor before running. Community nodes may need installation by your service administrator.'
              )}
            </p>
            {preview.credentialNeeds.length ? (
              <div>
                <p>
                  {translate(
                    'agentStudio.n8nWorkflow.credentialNotice',
                    'Source credential IDs are removed. Select the required accounts in n8n before running:'
                  )}
                </p>
                <ul className="list-inside list-disc">
                  {preview.credentialNeeds.map((item) => (
                    <li key={item.node}>
                      {item.node}: {item.types.join(', ')}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {preview.omittedFields.length ? (
              <p className="text-xs text-muted-foreground">
                {translate(
                  'agentStudio.n8nWorkflow.omittedFields',
                  'Source identity, activation and saved execution data are not imported:'
                )}{' '}
                {preview.omittedFields.join(', ')}
              </p>
            ) : null}
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.n8nWorkflow.inactiveImport',
                'Import creates a new inactive definition. It does not start an Agent or replay a previous run.'
              )}
            </p>
          </section>
        ) : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
        <Button
          disabled={!result || busy || (result.kind === 'studio' && !result.value.ready)}
          onClick={() => void importWorkflow()}
        >
          {translate('agentStudio.n8nWorkflow.confirmImport', 'Import as a new workflow')}
        </Button>
      </DialogContent>
    </Dialog>
  )
}
