import { useEffect, useState } from 'react'
import { modelTierCopy as copy } from '@/i18n/model-tier-copy'
import type { ManagedAgentDirectorySnapshot } from '../../../../shared/managed-agent-directory-types'
import { ModelTierPanel } from '../sessions/ModelTierPanel'
import { SettingsSubsectionHeader } from './SettingsFormControls'

/** The tier table sets every system's models, so it lives with the Agent settings, not the org. */
export function ModelTierSettingsSection(): React.JSX.Element | null {
  const [snapshot, setSnapshot] = useState<ManagedAgentDirectorySnapshot | null>(null)
  useEffect(() => {
    const api = window.api?.managedAgents
    if (!api?.getDirectory) {
      return
    }
    let active = true
    const read = () =>
      void api.getDirectory().then(
        (next) => active && setSnapshot(next),
        () => undefined
      )
    read()
    const remove = api.onDirectoryChanged?.(read)
    return () => {
      active = false
      remove?.()
    }
  }, [])
  if (!snapshot) {
    return null
  }
  return (
    <section className="space-y-4" data-model-tier-settings>
      <SettingsSubsectionHeader title={copy('heading')} description={copy('intro')} />
      <ModelTierPanel key={snapshot.revision} snapshot={snapshot} embedded />
    </section>
  )
}
