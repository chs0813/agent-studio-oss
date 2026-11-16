import type {
  N8nEngineStatus,
  N8nExecutionSummary
} from '../../../../shared/workflow-n8n-engine-types'
import type { N8nExecutionSelection } from './n8n-scoped-control-api'
import { Button } from '@/components/ui/button'
import { translate } from '@/i18n/i18n'

export function N8nExecutionControlButton({
  settings,
  supported,
  run,
  onSelect
}: {
  settings: N8nEngineStatus['settings'] | undefined
  supported: boolean
  run: N8nExecutionSummary
  onSelect: (selection: N8nExecutionSelection) => void
}): React.JSX.Element {
  return (
    <Button
      variant="outline"
      size="sm"
      disabled={!supported || !settings}
      title={
        !supported
          ? translate(
              'agentStudio.n8nControls.scopeUnavailable',
              'Execution controls are unavailable on this host.'
            )
          : undefined
      }
      onClick={() => {
        if (settings && supported) {
          onSelect({ run, connectionId: settings.connectionId, baseUrl: settings.baseUrl })
        }
      }}
    >
      {translate('agentStudio.n8nControls.open', 'Execution controls')}
    </Button>
  )
}
