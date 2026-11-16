import { SearchableSetting } from './SearchableSetting'
import { getMobileEmulatorSearchEntries } from './mobile-emulator-search'
import { useCallback, useEffect, useState } from 'react'
import type { AndroidAvdCatalog, AndroidAvdCommand } from '../../../../shared/android-avd-resources'
import { callRuntimeRpc } from '@/runtime/runtime-rpc-client'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import { useConfirmationDialog } from '../confirmation-dialog-context'

function operationError(error: unknown): string {
  const message = error instanceof Error ? error.message : ''
  if (message.includes('android_avd_java_unavailable')) {
    return translate(
      'settings.androidAvd.javaError',
      'An existing Java runtime is required. Configure JAVA_HOME or Android Studio, then retry.'
    )
  }
  if (message.includes('android_avd_running')) {
    return translate(
      'settings.androidAvd.runningError',
      'Shut down this instance before changing its exit or deleting it.'
    )
  }
  if (message.includes('android_avd_state_unverifiable')) {
    return translate(
      'settings.androidAvd.unverifiableError',
      'Device state could not be verified. Reconnect the emulator and refresh; its exit remains reserved.'
    )
  }
  if (message.includes('network_egress_exhausted') || message.includes('network_egress_in_use')) {
    return translate(
      'settings.androidAvd.busyError',
      'No unused HTTP exit is available. Add an exit or explicitly enable sharing in Network exits.'
    )
  }
  if (message.includes('android_avd_exists')) {
    return translate(
      'settings.androidAvd.existsError',
      'An instance with this name already exists. Choose another name.'
    )
  }
  return translate(
    'settings.androidAvd.error',
    'Could not confirm the Android operation. Check the SDK and refresh before retrying; existing resources are preserved.'
  )
}

export function AndroidAvdSettings({
  selectedDevice,
  onSelect,
  onRefresh
}: {
  selectedDevice: string | null
  onSelect: (name: string) => Promise<void>
  onRefresh: () => Promise<void>
}): React.JSX.Element {
  const [catalog, setCatalog] = useState<AndroidAvdCatalog | null>(null)
  const [name, setName] = useState('')
  const [image, setImage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const confirm = useConfirmationDialog()
  const run = useCallback(
    async (command: AndroidAvdCommand) => {
      setBusy(true)
      setError('')
      try {
        setCatalog(
          await callRuntimeRpc<AndroidAvdCatalog>({ kind: 'local' }, 'emulator.androidAvd', command)
        )
        if (command.action !== 'catalog') {
          await onRefresh()
        }
        if (command.action === 'create') {
          setName('')
        }
      } catch (failure) {
        setError(operationError(failure))
      } finally {
        setBusy(false)
      }
    },
    [onRefresh]
  )
  useEffect(() => {
    void run({ action: 'catalog' })
  }, [run])
  const systemImage = image || catalog?.images[0] || ''
  return (
    <SearchableSetting
      title={translate('settings.androidAvd.title', 'Android instances')}
      description={translate(
        'settings.androidAvd.description',
        'Create a separate virtual device from an installed image. Configured exits are assigned automatically.'
      )}
      keywords={getMobileEmulatorSearchEntries()[4]?.keywords}
    >
      <section
        className="space-y-3"
        aria-label={translate('settings.androidAvd.title', 'Android instances')}
      >
        <div className="flex items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium">
              {translate('settings.androidAvd.title', 'Android instances')}
            </h3>
            <p className="text-xs text-muted-foreground">
              {translate(
                'settings.androidAvd.description',
                'Create a separate virtual device from an installed image. Configured exits are assigned automatically.'
              )}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void run({ action: 'catalog' })}
          >
            {translate('settings.androidAvd.refresh', 'Refresh instances')}
          </Button>
        </div>
        {error ? (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        ) : null}
        {catalog ? (
          <>
            <form
              className="flex flex-wrap items-end gap-2"
              onSubmit={(event) => {
                event.preventDefault()
                void run({ action: 'create', name: name.trim(), systemImage })
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="android-avd-name">
                  {translate('settings.androidAvd.name', 'Instance name')}
                </Label>
                <Input
                  id="android-avd-name"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  maxLength={80}
                  pattern="[a-zA-Z0-9][a-zA-Z0-9._-]*"
                  required
                  disabled={busy}
                />
              </div>
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="android-avd-image">
                  {translate('settings.androidAvd.image', 'Installed system image')}
                </Label>
                <Select
                  value={systemImage}
                  onValueChange={setImage}
                  disabled={busy || !catalog.images.length}
                >
                  <SelectTrigger id="android-avd-image">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {catalog.images.map((item) => (
                      <SelectItem key={item} value={item}>
                        {item}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button type="submit" disabled={busy || !name.trim() || !systemImage}>
                {translate('settings.androidAvd.create', 'Create instance')}
              </Button>
            </form>
            {!catalog.images.length ? (
              <p className="text-xs text-muted-foreground">
                {translate(
                  'settings.androidAvd.noImages',
                  'No installed Android system image was found. Install one through Android SDK tools, then refresh.'
                )}
              </p>
            ) : null}
            {catalog.instances.map((instance) => (
              <div
                key={instance.name}
                className="flex flex-wrap items-center gap-2 rounded-md border border-border p-3"
              >
                <div className="min-w-32 flex-1">
                  <p className="text-sm font-medium">{instance.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {instance.state === 'running'
                      ? translate('settings.androidAvd.running', 'Running')
                      : instance.state === 'stopped'
                        ? translate('settings.androidAvd.stopped', 'Stopped')
                        : instance.state === 'missing'
                          ? translate(
                              'settings.androidAvd.missing',
                              'Missing device; exit retained'
                            )
                          : translate('settings.androidAvd.unverifiable', 'Device state unknown')}
                  </p>
                </div>
                <Select
                  value={instance.egressId ? `exit:${instance.egressId}` : 'application'}
                  disabled={busy || instance.state !== 'stopped'}
                  onValueChange={(value) =>
                    void run({
                      action: 'assign',
                      name: instance.name,
                      egressId: value === 'application' ? null : value.slice(5)
                    })
                  }
                >
                  <SelectTrigger
                    className="w-48"
                    aria-label={translate('settings.androidAvd.exitFor', 'Exit for {{name}}', {
                      name: instance.name
                    })}
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="application">
                      {translate('settings.androidAvd.application', 'Application proxy')}
                    </SelectItem>
                    {catalog.exits.map((exit) => (
                      <SelectItem
                        key={exit.id}
                        value={`exit:${exit.id}`}
                        disabled={
                          !exit.supported ||
                          (exit.busy && exit.id !== instance.egressId && !exit.allowShared)
                        }
                      >
                        {exit.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={
                    busy ||
                    instance.state === 'missing' ||
                    instance.state === 'unverifiable' ||
                    selectedDevice === instance.name
                  }
                  onClick={() => {
                    setBusy(true)
                    void onSelect(instance.name)
                      .catch((failure) => setError(operationError(failure)))
                      .finally(() => setBusy(false))
                  }}
                >
                  {selectedDevice === instance.name
                    ? translate('settings.androidAvd.selected', 'Selected')
                    : translate('settings.androidAvd.select', 'Use instance')}
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy || (instance.state !== 'stopped' && instance.state !== 'missing')}
                  onClick={() => {
                    void confirm({
                      title: translate('settings.androidAvd.deleteFor', 'Delete {{name}}', {
                        name: instance.name
                      }),
                      description: translate(
                        'settings.androidAvd.deleteDescription',
                        'Permanently delete this virtual device and its data. Its exit is released only after retirement is confirmed.'
                      ),
                      confirmLabel: translate('settings.androidAvd.delete', 'Delete instance'),
                      cancelLabel: translate('settings.androidAvd.cancel', 'Cancel'),
                      confirmVariant: 'destructive'
                    }).then((confirmed) => {
                      if (confirmed) {
                        void run({ action: 'retire', name: instance.name })
                      }
                    })
                  }}
                  aria-label={translate('settings.androidAvd.deleteFor', 'Delete {{name}}', {
                    name: instance.name
                  })}
                >
                  {translate('settings.androidAvd.delete', 'Delete instance')}
                </Button>
              </div>
            ))}
          </>
        ) : null}
      </section>
    </SearchableSetting>
  )
}
