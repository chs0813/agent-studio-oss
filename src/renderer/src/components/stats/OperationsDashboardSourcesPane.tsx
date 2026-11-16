import { useEffect, useState } from 'react'
import { ExternalLink, RefreshCw } from 'lucide-react'
import { toast } from 'sonner'
import type {
  OperationsDashboardSource,
  OperationsDashboardSources
} from '../../../../shared/operations-dashboard-sources'
import { Button } from '../ui/button'
import { translate } from '@/i18n/i18n'
import { formatGatewayTimestamp } from './gateway-operations-format'
import { openOperationsDashboard } from './open-operations-dashboard'

function statusLabel(status: OperationsDashboardSource['status']): string {
  switch (status) {
    case 'available':
      return translate('operations.dashboard.available', 'Available')
    case 'unreachable':
      return translate('operations.dashboard.offline', 'Offline or not responding')
    case 'authentication':
      return translate('operations.dashboard.authentication', 'Authentication required')
    case 'invalid_response':
      return translate('operations.dashboard.incompatible', 'Incompatible service response')
    case 'unsupported_client':
      return translate('operations.dashboard.desktopOnly', 'Available in the desktop app')
  }
}

export function OperationsDashboardSourcesPane(): React.JSX.Element {
  const [sources, setSources] = useState<OperationsDashboardSources | null>(null)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const [refresh, setRefresh] = useState(0)
  useEffect(() => {
    let active = true
    setLoading(true)
    void window.api.rateLimits
      .getDashboardSources()
      .then((snapshot) => {
        if (active) {
          setSources(snapshot)
          setFailed(false)
        }
      })
      .catch(() => {
        if (active) {
          setFailed(true)
        }
      })
      .finally(() => {
        if (active) {
          setLoading(false)
        }
      })
    return () => {
      active = false
    }
  }, [refresh])

  return (
    <section className="space-y-4" aria-busy={loading} data-testid="operations-dashboard-sources">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold">
            {translate('operations.dashboard.title', 'System dashboards')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {translate(
              'operations.dashboard.owner',
              'Original dashboards retain their data, authentication and refresh settings.'
            )}
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={loading}
          onClick={() => setRefresh((value) => value + 1)}
        >
          <RefreshCw className="size-3.5" />
          {translate('operations.dashboard.refresh', 'Refresh')}
        </Button>
      </div>
      {loading && (
        <p role="status" className="text-xs text-muted-foreground">
          {translate('operations.dashboard.loading', 'Checking dashboard sources…')}
        </p>
      )}
      {failed && (
        <p role="alert" className="text-xs text-muted-foreground">
          {translate(
            'operations.dashboard.readFailed',
            'Could not check dashboard sources. Refresh to try again.'
          )}
        </p>
      )}
      {sources &&
        [sources.evolve].map((source) => (
          <div key={source.name} className="space-y-2 rounded-lg border border-border p-4">
            <div className="flex items-center justify-between gap-3">
              <h4 className="text-sm font-semibold">{source.name}</h4>
              <Button
                variant="outline"
                size="sm"
                disabled={!source.url}
                onClick={() => {
                  if (source.url) {
                    void openOperationsDashboard(source.url, source.name).catch(() => {
                      toast.error(
                        translate(
                          'operations.dashboard.openFailed',
                          'Could not open the dashboard.'
                        )
                      )
                    })
                  }
                }}
              >
                <ExternalLink className="size-3.5" />
                {translate('operations.dashboard.openOriginal', 'Open original dashboard')}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground" role="status">
              {statusLabel(source.status)}
            </p>
            <dl className="space-y-1 text-xs">
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">
                  {translate('operations.dashboard.source', 'Source')}
                </dt>
                <dd className="break-all">{source.url ?? source.name}</dd>
              </div>
              <div className="flex flex-wrap gap-x-2">
                <dt className="text-muted-foreground">
                  {translate('operations.dashboard.sourceUpdated', 'Source updated')}
                </dt>
                <dd>
                  {formatGatewayTimestamp(
                    source.sourceUpdatedAt ? Date.parse(source.sourceUpdatedAt) : null
                  )}
                </dd>
              </div>
            </dl>
          </div>
        ))}
      {sources && (
        <p className="text-xs text-muted-foreground">
          {translate('operations.dashboard.checked', 'Last checked')}{' '}
          {formatGatewayTimestamp(Date.parse(sources.observedAt))}
        </p>
      )}
    </section>
  )
}
