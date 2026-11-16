import { useCallback, useEffect, useState } from 'react'
import type { BrowserSessionProfile } from '../../../../shared/browser-workspace-types'
import {
  networkEgressIds,
  type NetworkEgress,
  type NetworkEgressSettings
} from '../../../../shared/network-egress'
import { useAppStore } from '../../store'
import { useMountedRef } from '@/hooks/useMountedRef'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Label } from '../ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'

function choiceForEgress(id: string | null): string {
  return id === null ? 'application' : `exit:${id}`
}

function BrowserProfileEgressRow({
  profile,
  settings,
  refreshSettings
}: {
  profile: BrowserSessionProfile
  settings: NetworkEgressSettings
  refreshSettings: () => Promise<void>
}): React.JSX.Element {
  const mounted = useMountedRef()
  const binding = settings.networkEgressBindings?.find(
    (binding) =>
      binding.kind === 'browser_profile' &&
      binding.executionHostId === 'local' &&
      binding.resourceId === profile.id
  )
  const assigned = binding && !binding.pendingRelease ? binding.egressId : null
  const unconfirmed = Boolean(binding?.pendingRelease || binding?.retainedEgressIds?.length)
  const [draft, setDraft] = useState({ source: assigned, value: choiceForEgress(assigned) })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState(false)
  if (draft.source !== assigned) {
    setDraft({ source: assigned, value: choiceForEgress(assigned) })
  }
  const value = draft.source === assigned ? draft.value : choiceForEgress(assigned)
  const busy = (exit: NetworkEgress): boolean =>
    !exit.allowShared &&
    Boolean(
      settings.networkEgressBindings?.some(
        (binding) =>
          networkEgressIds(binding).includes(exit.id) &&
          !(
            binding.kind === 'browser_profile' &&
            binding.executionHostId === 'local' &&
            binding.resourceId === profile.id
          )
      )
    )
  return (
    <div className="space-y-2">
      <Label htmlFor={`browser-egress-${profile.id}`}>{profile.label}</Label>
      <div className="flex items-center gap-2">
        <Select
          value={value}
          disabled={saving}
          onValueChange={(next) => setDraft({ source: assigned, value: next })}
        >
          <SelectTrigger id={`browser-egress-${profile.id}`} className="min-w-0 flex-1">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="application">
              {translate('settings.browserEgress.application', 'Application proxy')}
            </SelectItem>
            <SelectItem value="auto" disabled={!settings.networkEgresses?.length}>
              {translate('settings.browserEgress.auto', 'Automatically allocate')}
            </SelectItem>
            {settings.networkEgresses?.map((exit) => (
              <SelectItem
                key={exit.id}
                value={choiceForEgress(exit.id)}
                disabled={!exit.proxyUrl || busy(exit)}
              >
                {exit.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button
          type="button"
          size="sm"
          disabled={saving}
          aria-label={translate('settings.browserEgress.applyNamed', 'Apply exit for {{name}}', {
            name: profile.label
          })}
          onClick={async () => {
            if (saving) {
              return
            }
            setSaving(true)
            setError(false)
            const egressId =
              value === 'application' ? null : value === 'auto' ? 'auto' : value.slice(5)
            try {
              const result = await window.api.browser.sessionAssignNetworkEgress({
                profileId: profile.id,
                egressId
              })
              if (!result) {
                throw new Error('network_egress_assignment_denied')
              }
              if (mounted.current) {
                setDraft({ source: assigned, value: choiceForEgress(result.egressId) })
              }
            } catch {
              if (mounted.current) {
                setError(true)
              }
            } finally {
              try {
                await refreshSettings()
              } catch {
                if (mounted.current) {
                  setError(true)
                }
              }
              if (mounted.current) {
                setSaving(false)
              }
            }
          }}
        >
          {translate('settings.browserEgress.apply', 'Apply')}
        </Button>
      </div>
      {(error || unconfirmed) && (
        <p role="alert" className="text-xs text-destructive">
          {translate(
            'settings.browserEgress.applyFailed',
            'Unable to confirm the exit. Refresh and retry.'
          )}
        </p>
      )}
    </div>
  )
}

export function BrowserProfileNetworkEgressSettings({
  settings
}: {
  settings: NetworkEgressSettings
}): React.JSX.Element {
  const mounted = useMountedRef()
  const refreshSettings = useAppStore((state) => state.fetchSettings)
  const [profiles, setProfiles] = useState<BrowserSessionProfile[]>([])
  const [loading, setLoading] = useState(false)
  const [failed, setFailed] = useState(false)
  const loadProfiles = useCallback(async () => {
    setLoading(true)
    setFailed(false)
    try {
      const result = await window.api.browser.sessionListProfiles()
      if (mounted.current) {
        setProfiles(result)
      }
    } catch {
      if (mounted.current) {
        setFailed(true)
      }
    } finally {
      if (mounted.current) {
        setLoading(false)
      }
    }
  }, [mounted])
  useEffect(() => {
    void loadProfiles()
  }, [loadProfiles])
  return (
    <section
      className="space-y-3 border-t border-border pt-4"
      aria-labelledby="browser-egress-title"
    >
      <div className="flex items-center justify-between gap-3">
        <Label id="browser-egress-title">
          {translate('settings.browserEgress.title', 'Local browser profiles')}
        </Label>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={loading}
          onClick={() => {
            void loadProfiles()
          }}
        >
          {translate('settings.browserEgress.refresh', 'Refresh')}
        </Button>
      </div>
      {failed && (
        <p role="alert" className="text-xs text-destructive">
          {translate(
            'settings.browserEgress.loadFailed',
            'Unable to read local browser profiles. Refresh and retry.'
          )}
        </p>
      )}
      {!loading && !failed && profiles.length === 0 && (
        <p className="text-xs text-muted-foreground">
          {translate(
            'settings.browserEgress.empty',
            'Create a browser profile in Browser settings to assign an exit.'
          )}
        </p>
      )}
      {profiles.map((profile) => (
        <BrowserProfileEgressRow
          key={profile.id}
          profile={profile}
          settings={settings}
          refreshSettings={refreshSettings}
        />
      ))}
    </section>
  )
}
