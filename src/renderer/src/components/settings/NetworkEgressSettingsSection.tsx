import { useState } from 'react'
import {
  NetworkEgressConfigSchema,
  NetworkEgressSchema,
  networkEgressIds,
  type NetworkEgress,
  type NetworkEgressSettings
} from '../../../../shared/network-egress'
import { useAppStore } from '../../store'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { Switch } from '../ui/switch'
import { BrowserProfileNetworkEgressSettings } from './BrowserProfileNetworkEgressSettings'

export function NetworkEgressSettingsSection({
  settings
}: {
  settings: NetworkEgressSettings
}): React.JSX.Element {
  const persist = useAppStore((state) => state.updateSettingsOrThrow)
  const mounted = useMountedRef()
  const [editingId, setEditingId] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [proxyUrl, setProxyUrl] = useState('')
  const [allowShared, setAllowShared] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const exits = settings.networkEgresses ?? []
  const bindings = settings.networkEgressBindings ?? []

  const reset = (): void => {
    setEditingId(null)
    setName('')
    setProxyUrl('')
    setAllowShared(false)
    setError(null)
  }
  const save = async (networkEgresses: NetworkEgress[]): Promise<boolean> => {
    if (saving) {
      return false
    }
    const parsed = NetworkEgressConfigSchema.safeParse({
      networkEgresses,
      networkEgressBindings: bindings
    })
    if (!parsed.success) {
      setError(
        translate(
          'settings.networkEgress.assignmentConflict',
          'Exit changes conflict with saved resource assignments.'
        )
      )
      return false
    }
    setSaving(true)
    setError(null)
    try {
      await persist({ networkEgresses: parsed.data.networkEgresses })
      return true
    } catch {
      if (mounted.current) {
        setError(
          translate('settings.networkEgress.saveFailed', 'Unable to save network exits. Try again.')
        )
      }
      return false
    } finally {
      if (mounted.current) {
        setSaving(false)
      }
    }
  }

  return (
    <section
      className="space-y-3 border-t border-border pt-4"
      aria-labelledby="network-egress-title"
    >
      <div className="space-y-1">
        <Label id="network-egress-title">
          {translate('settings.networkEgress.title', 'Network exits')}
        </Label>
        <p className="text-xs text-muted-foreground">
          {translate(
            'settings.networkEgress.description',
            'Browser and phone resources share this exit directory. New resources use an available exclusive exit unless sharing is enabled.'
          )}
        </p>
      </div>
      {exits.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'settings.networkEgress.empty',
            'No network exits configured. Add an existing proxy to enable resource allocation.'
          )}
        </p>
      )}
      <ul className="space-y-2">
        {exits.map((exit) => {
          const count = bindings.filter((binding) =>
            networkEgressIds(binding).includes(exit.id)
          ).length
          return (
            <li
              key={exit.id}
              className="flex items-center justify-between gap-3 rounded-md border border-border p-3"
            >
              <div className="min-w-0 space-y-1">
                <p className="truncate text-sm font-medium">{exit.name}</p>
                <p className="text-xs text-muted-foreground">
                  {translate('settings.networkEgress.occupancy', 'Used by {{count}} resources', {
                    count
                  })}
                  {' · '}
                  {exit.allowShared
                    ? translate('settings.networkEgress.shared', 'Shared')
                    : translate('settings.networkEgress.exclusive', 'Exclusive')}
                </p>
                {!exit.proxyUrl && (
                  <p className="text-xs text-destructive">
                    {translate(
                      'settings.networkEgress.unavailable',
                      'Credentials unavailable. Replace the proxy URL to recover this exit.'
                    )}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving}
                  aria-label={translate('settings.networkEgress.editNamed', 'Edit {{name}}', {
                    name: exit.name
                  })}
                  onClick={() => {
                    setEditingId(exit.id)
                    setName(exit.name)
                    setProxyUrl(exit.proxyUrl)
                    setAllowShared(exit.allowShared ?? false)
                    setError(null)
                  }}
                >
                  {translate('settings.networkEgress.edit', 'Edit')}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving || count > 0}
                  aria-label={translate('settings.networkEgress.deleteNamed', 'Delete {{name}}', {
                    name: exit.name
                  })}
                  onClick={async () => {
                    if (
                      (await save(exits.filter((entry) => entry.id !== exit.id))) &&
                      mounted.current &&
                      editingId === exit.id
                    ) {
                      reset()
                    }
                  }}
                >
                  {translate('settings.networkEgress.delete', 'Delete')}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      <form
        className="space-y-3"
        onSubmit={async (event) => {
          event.preventDefault()
          const existing = exits.find((exit) => exit.id === editingId)
          if (editingId && !existing) {
            setError(
              translate(
                'settings.networkEgress.assignmentConflict',
                'Exit changes conflict with saved resource assignments.'
              )
            )
            return
          }
          const parsed = NetworkEgressSchema.safeParse({
            id: editingId ?? crypto.randomUUID(),
            name,
            proxyUrl,
            allowShared
          })
          if (!parsed.success || (!proxyUrl.trim() && (!existing || existing.proxyUrl))) {
            setError(
              translate(
                'settings.networkEgress.invalid',
                'Enter an exit name and a valid proxy URL.'
              )
            )
            return
          }
          const next = editingId
            ? exits.map((exit) => (exit.id === editingId ? parsed.data : exit))
            : [...exits, parsed.data]
          if ((await save(next)) && mounted.current) {
            reset()
          }
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="network-egress-name">
            {translate('settings.networkEgress.name', 'Exit name')}
          </Label>
          <Input
            id="network-egress-name"
            value={name}
            onChange={(event) => setName(event.target.value)}
            maxLength={128}
            disabled={saving}
            required
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="network-egress-url">
            {translate('settings.networkEgress.proxyUrl', 'Proxy URL')}
          </Label>
          <Input
            id="network-egress-url"
            type="password"
            value={proxyUrl}
            onChange={(event) => setProxyUrl(event.target.value)}
            maxLength={2048}
            autoComplete="off"
            autoCapitalize="none"
            spellCheck={false}
            disabled={saving}
            required={!editingId}
          />
        </div>
        <div className="flex items-center justify-between gap-3">
          <Label htmlFor="network-egress-shared">
            {translate('settings.networkEgress.allowShared', 'Allow shared use')}
          </Label>
          <Switch
            id="network-egress-shared"
            checked={allowShared}
            onCheckedChange={setAllowShared}
            disabled={saving}
          />
        </div>
        {error && (
          <p role="alert" className="text-xs text-destructive">
            {error}
          </p>
        )}
        <div className="flex gap-2">
          <Button type="submit" size="sm" disabled={saving}>
            {editingId
              ? translate('settings.networkEgress.save', 'Save exit')
              : translate('settings.networkEgress.add', 'Add exit')}
          </Button>
          {editingId && (
            <Button type="button" variant="ghost" size="sm" disabled={saving} onClick={reset}>
              {translate('settings.networkEgress.cancel', 'Cancel')}
            </Button>
          )}
        </div>
      </form>
      {exits.length > 0 && <BrowserProfileNetworkEgressSettings settings={settings} />}
    </section>
  )
}
