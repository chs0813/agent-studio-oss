import { useEffect, useState, useCallback, useRef } from 'react'
import {
  applyStudioDashboardUpdate,
  type StudioOpsDashboardSnapshot,
  type StudioOpsDashboardUpdate
} from '../../../../shared/studio-ops-dashboard'

export function useStudioDashboard() {
  const [snapshot, setSnapshot] = useState<StudioOpsDashboardSnapshot | null>(null)
  const [failed, setFailed] = useState(false)
  const reload = useRef<() => void>(() => {})
  useEffect(() => {
    let closed = false
    let current: StudioOpsDashboardSnapshot | null = null
    let pending = false
    let buffered: StudioOpsDashboardUpdate[] = []
    const load = () => {
      if (pending || closed) {
        return
      }
      pending = true
      void window.api.studioDashboard
        .getSnapshot()
        .then((next) => {
          if (closed) {
            return
          }
          current = next
          let gap = false
          for (const update of buffered.splice(0)) {
            const applied = applyStudioDashboardUpdate(current, update)
            if (!applied) {
              gap = true
              break
            }
            current = applied
          }
          setSnapshot(current)
          setFailed(false)
          pending = false
          if (gap) {
            load()
          }
        })
        .catch(() => {
          pending = false
          if (!closed) {
            setFailed(true)
          }
        })
    }
    const unsubscribe = window.api.studioDashboard.onChanged((update) => {
      if (closed) {
        return
      }
      if (pending || !current) {
        buffered.push(update)
        if (!pending) {
          load()
        }
        return
      }
      const next = applyStudioDashboardUpdate(current, update)
      if (!next) {
        buffered.push(update)
        load()
        return
      }
      current = next
      setSnapshot(next)
    })
    reload.current = load
    load()
    return () => {
      closed = true
      buffered = []
      unsubscribe()
      reload.current = () => {}
    }
  }, [])
  return { snapshot, failed, reload: useCallback(() => reload.current(), []) }
}
