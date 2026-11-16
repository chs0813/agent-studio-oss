import { useCallback, useEffect, useRef } from 'react'
import PluginPanel from '../right-sidebar/PluginPanel'
import type { PanelActionCall } from '../right-sidebar/plugin-panel-bridge-host'
import type { EaselCapabilitySection } from '../../../../shared/media/easel-workbench-view'

export function EaselCapabilityPanel({
  tabKey,
  section,
  skillId,
  executionWorkspace,
  onActionResult
}: {
  tabKey: string
  section: EaselCapabilitySection
  skillId?: string
  executionWorkspace?: string
  onActionResult?: (call: PanelActionCall, value: unknown) => Promise<void>
}): React.JSX.Element {
  const frame = useRef<Window | null>(null)
  const show = useCallback(
    (target: Window) => {
      frame.current = target
      target.postMessage(
        { type: 'studio-easel-view', section, ...(skillId ? { skillId } : {}) },
        '*'
      )
    },
    [section, skillId]
  )
  useEffect(() => {
    if (frame.current) {
      show(frame.current)
    }
  }, [show])
  return (
    <PluginPanel
      tabKey={tabKey}
      executionWorkspace={executionWorkspace}
      onActionResult={onActionResult}
      onFrameReady={show}
    />
  )
}
