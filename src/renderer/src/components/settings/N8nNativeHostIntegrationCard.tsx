import { useEffect, useState } from 'react'
import { Workflow } from 'lucide-react'
import type { N8nNativeHostApi } from '../../../../shared/workflow-n8n-settings'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { IntegrationCardShell } from './integration-card-shell'

type HostStatus = Awaited<ReturnType<N8nNativeHostApi['getStatus']>>

export function N8nNativeHostIntegrationCard({
  api = window.api?.n8nNativeHost,
  onStatusChanged
}: {
  api?: N8nNativeHostApi
  onStatusChanged?: () => void
}): React.JSX.Element {
  const [status, setStatus] = useState<HostStatus | null>(null)
  const [port, setPort] = useState('0')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [exportedPath, setExportedPath] = useState<string | null>(null)
  const mounted = useMountedRef()

  useEffect(() => {
    let active = true
    if (api) {
      void api
        .getStatus()
        .then((value) => {
          if (active) {
            setStatus(value)
            setPort(String(value.settings?.port ?? 0))
          }
        })
        .catch(() => {
          if (active) {
            setError(translate('settings.n8nNativeHost.readError', 'Unable to read bridge status.'))
          }
        })
    }
    return () => {
      active = false
    }
  }, [api])

  const act = async (action: 'enable' | 'stop' | 'export' | 'refresh') => {
    if (!api || busy) {
      return
    }
    const selectedPort = Number(port)
    if (
      action === 'enable' &&
      (!/^\d+$/.test(port) || !Number.isInteger(selectedPort) || selectedPort > 65535)
    ) {
      setError(translate('settings.n8nNativeHost.portError', 'Enter a port from 0 to 65535.'))
      return
    }
    setBusy(true)
    setError(null)
    setExportedPath(null)
    try {
      if (action === 'enable') {
        await api.configure({ enabled: true, port: selectedPort })
      }
      if (action === 'stop') {
        await api.stop()
      }
      if (action === 'export') {
        const result = await api.exportCredential()
        if (mounted.current && result.written && result.path) {
          setExportedPath(result.path)
        }
      }
      const value = await api.getStatus()
      if (mounted.current) {
        setStatus(value)
        setPort(String(value.settings?.port ?? 0))
        onStatusChanged?.()
      }
    } catch {
      if (mounted.current) {
        setError(
          translate(
            'settings.n8nNativeHost.actionError',
            'The bridge operation failed. Refresh its status and try again.'
          )
        )
      }
    } finally {
      if (mounted.current) {
        setBusy(false)
      }
    }
  }

  return (
    <IntegrationCardShell
      icon={<Workflow className="size-5" />}
      name="n8n"
      settingsSectionId="n8n-native-host"
      description={translate(
        'settings.n8nNativeHost.description',
        'Let n8n workflows use your existing Agents. Start n8n separately and import the exported bridge credential there.'
      )}
      statusLabel={
        status?.running
          ? translate('settings.n8nNativeHost.enabled', 'Bridge enabled')
          : translate('settings.n8nNativeHost.disabled', 'Bridge disabled')
      }
      statusTone={status?.running ? 'connected' : 'neutral'}
      checking={busy}
    >
      {!api ? (
        <p className="text-xs text-muted-foreground">
          {translate(
            'settings.n8nNativeHost.unavailable',
            'This app version does not provide the n8n bridge.'
          )}
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            <label htmlFor="n8n-native-port" className="text-xs text-muted-foreground">
              {translate('settings.n8nNativeHost.port', 'Local port')}
            </label>
            <Input
              id="n8n-native-port"
              className="w-24"
              inputMode="numeric"
              value={port}
              disabled={busy || Boolean(status?.running)}
              onChange={(event) => setPort(event.target.value)}
            />
            <span className="text-xs text-muted-foreground">
              {translate(
                'settings.n8nNativeHost.portHelp',
                '0 chooses an available port and saves it.'
              )}
            </span>
          </div>
          {status?.bridgeUrl && (
            <p className="break-all font-mono text-xs" data-testid="n8n-native-bridge-url">
              {status.bridgeUrl}
            </p>
          )}
          {status?.startupError && (
            <p role="alert" className="text-xs text-destructive">
              {translate(
                'settings.n8nNativeHost.startupError',
                'The saved bridge could not start. Check the port and enable it again.'
              )}
            </p>
          )}
          {status?.protectionGap && (
            <p role="status" className="text-xs text-muted-foreground">
              {translate(
                'settings.n8nNativeHost.protectionGap',
                'System credential protection is unavailable. The bridge credential uses a file restricted to this user.'
              )}
            </p>
          )}
          {status?.running && !status.capabilities.output && (
            <p className="text-xs text-muted-foreground">
              {translate(
                'settings.n8nNativeHost.outputUnavailable',
                'This host can submit tasks but cannot materialize their outputs.'
              )}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              disabled={busy || !status}
              onClick={() => void act(status?.running ? 'stop' : 'enable')}
            >
              {status?.running
                ? translate('settings.n8nNativeHost.stop', 'Disable bridge')
                : translate('settings.n8nNativeHost.enable', 'Enable bridge')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !status?.running}
              onClick={() => void act('export')}
            >
              {translate('settings.n8nNativeHost.export', 'Export n8n credential')}
            </Button>
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => void act('refresh')}>
              {translate('settings.n8nNativeHost.refresh', 'Refresh')}
            </Button>
          </div>
          {exportedPath && (
            <p role="status" className="break-all text-xs text-muted-foreground">
              {translate('settings.n8nNativeHost.exported', 'Credential saved:')} {exportedPath}
            </p>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {error}
        </p>
      )}
    </IntegrationCardShell>
  )
}
