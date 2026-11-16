import { useEffect, useState } from 'react'
import { Workflow } from 'lucide-react'
import type { N8nEngineApi, N8nEngineStatus } from '../../../../shared/workflow-n8n-engine-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMountedRef } from '@/hooks/useMountedRef'
import { openN8nEditor } from '../workflow-n8n/n8n-editor-navigation'
import { translate } from '@/i18n/i18n'
import { IntegrationCardShell } from './integration-card-shell'

export function N8nEngineIntegrationCard({
  api = window.api?.n8nEngine,
  openEditor = openN8nEditor
}: {
  api?: N8nEngineApi
  openEditor?: (url: string) => Promise<boolean>
}): React.JSX.Element {
  const [status, setStatus] = useState<N8nEngineStatus | null>(null)
  const [baseUrl, setBaseUrl] = useState('http://127.0.0.1:5678')
  const [apiKey, setApiKey] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const mounted = useMountedRef()
  useEffect(() => {
    let active = true
    if (api) {
      void api
        .getStatus()
        .then((value) => {
          if (active) {
            setStatus(value)
            setBaseUrl(value.settings?.baseUrl ?? 'http://127.0.0.1:5678')
          }
        })
        .catch(() => {
          if (active) {
            setError(
              translate(
                'settings.n8nEngine.error',
                'Unable to connect to n8n. Check the service URL and API key.'
              )
            )
          }
        })
    }
    return () => {
      active = false
    }
  }, [api])

  const act = async (action: 'connect' | 'disconnect' | 'open') => {
    if (!api || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (action === 'open') {
        if (status?.settings && !(await openEditor(status.settings.baseUrl))) {
          throw new Error('browser_workspace_unavailable')
        }
      } else {
        const next =
          action === 'connect'
            ? await api.connect({ baseUrl: baseUrl.trim(), apiKey })
            : await api.disconnect()
        if (mounted.current) {
          setStatus(next)
          setApiKey('')
        }
      }
    } catch {
      if (mounted.current) {
        setError(
          action === 'open'
            ? translate(
                'settings.n8nEngine.editorError',
                'Unable to open the n8n editor in this workspace.'
              )
            : translate(
                'settings.n8nEngine.error',
                'Unable to connect to n8n. Check the service URL and API key.'
              )
        )
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }
  const configured = Boolean(status?.settings && status.hasCredential)
  return (
    <IntegrationCardShell
      icon={<Workflow className="size-5" />}
      name={translate('settings.n8nEngine.title', 'n8n service')}
      description={translate(
        'settings.n8nEngine.description',
        'Connect your n8n service to browse workflows and executions and use its original editor. The API key also needs tag:list and tag:create to preserve native task identities across reconnects.'
      )}
      settingsSectionId="n8n-engine"
      statusLabel={
        configured
          ? translate('settings.n8nEngine.configured', 'Configured')
          : translate('settings.n8nEngine.unconfigured', 'Not configured')
      }
      statusTone={configured ? 'connected' : 'neutral'}
      checking={busy}
    >
      <div className="mt-4 space-y-3 border-t border-border/60 pt-4">
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>{translate('settings.n8nEngine.url', 'Service URL')}</span>
          <Input
            value={baseUrl}
            onChange={(event) => setBaseUrl(event.target.value)}
            disabled={busy || !api}
          />
        </label>
        <label className="block space-y-1 text-xs text-muted-foreground">
          <span>{translate('settings.n8nEngine.key', 'n8n API key')}</span>
          <Input
            type="password"
            autoComplete="off"
            value={apiKey}
            onChange={(event) => setApiKey(event.target.value)}
            disabled={busy || !api}
          />
        </label>
        <p className="text-xs text-muted-foreground">
          {translate(
            'settings.n8nEngine.keyHelp',
            'Create this key in n8n Settings → n8n API. Agent models and provider credentials stay in their original systems.'
          )}
        </p>
        {status?.protectionGap && (
          <p className="text-xs text-destructive">{status.protectionGap}</p>
        )}
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={busy || !api || !baseUrl.trim() || !apiKey.trim()}
            onClick={() => void act('connect')}
          >
            {translate('settings.n8nEngine.connect', 'Connect')}
          </Button>
          <Button
            size="sm"
            variant="outline"
            disabled={busy || !configured}
            onClick={() => void act('open')}
          >
            {translate('settings.n8nEngine.editor', 'Open n8n editor')}
          </Button>
          <Button
            size="sm"
            variant="ghost"
            disabled={busy || !configured}
            onClick={() => void act('disconnect')}
          >
            {translate('settings.n8nEngine.disconnect', 'Disconnect')}
          </Button>
        </div>
      </div>
    </IntegrationCardShell>
  )
}
