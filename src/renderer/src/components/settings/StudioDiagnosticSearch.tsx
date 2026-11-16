import { useMemo, useState } from 'react'
import type { StudioDiagnosticEntry } from '../../../../shared/studio-diagnostic-types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { translate } from '@/i18n/i18n'
import { summarizeStudioDiagnostics } from './studio-diagnostic-summary'

export function StudioDiagnosticSearch({ enabled }: { enabled: boolean }): React.JSX.Element {
  const [entries, setEntries] = useState<StudioDiagnosticEntry[]>([])
  const [query, setQuery] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(false)
  const matched = useMemo(() => {
    const term = query.trim().toLowerCase()
    return entries.filter((entry) =>
      term
        ? `${entry.name} ${Object.entries(entry.fields)
            .map(([key, value]) => `${key} ${value}`)
            .join(' ')}`
            .toLowerCase()
            .includes(term)
        : true
    )
  }, [entries, query])
  const filtered = matched.slice(0, 30)
  const summary = useMemo(
    () => summarizeStudioDiagnostics(entries.length, matched),
    [entries.length, matched]
  )

  const refresh = async (): Promise<void> => {
    setBusy(true)
    setError(false)
    try {
      setEntries(await window.api.diagnostics.listStudioEvents(1440))
      setLoaded(true)
    } catch {
      setError(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="min-w-0 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <Input
          aria-label={translate('agentStudio.diagnostics.search', '搜索诊断代码或关联码')}
          placeholder={translate('agentStudio.diagnostics.search', '搜索诊断代码或关联码')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="min-w-48 flex-1"
          disabled={!enabled}
        />
        <Button
          variant="outline"
          size="sm"
          disabled={!enabled || busy}
          onClick={() => void refresh()}
        >
          {busy
            ? translate('agentStudio.diagnostics.loading', '正在读取…')
            : translate('agentStudio.diagnostics.refresh', '读取最近 24 小时')}
        </Button>
      </div>
      {!enabled ? (
        <p className="text-xs text-muted-foreground">
          {translate('agentStudio.diagnostics.disabled', '诊断已关闭，无法读取记录。')}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {translate('agentStudio.diagnostics.readFailed', '读取诊断失败，请检查本机诊断开关。')}
        </p>
      ) : null}
      {loaded ? (
        <div className="space-y-2 text-xs">
          <div className="rounded border px-2 py-1.5 text-muted-foreground">
            <p>
              {translate('agentStudio.diagnostics.currentSample', '当前检索样本')}{' '}
              {summary.sampleCount}
              {' · '}
              {translate('agentStudio.diagnostics.currentMatches', '当前匹配')}{' '}
              {summary.matchedCount}
              {' · '}
              {translate('agentStudio.diagnostics.failures', '错误/失败')} {summary.failureCount}
              {' · '}
              {translate('agentStudio.diagnostics.unconfirmed', '结果待核实')}{' '}
              {summary.unconfirmedCount}
            </p>
            <p>
              {translate('agentStudio.diagnostics.timedEntries', '含耗时')} {summary.timedCount}
              {' · '}
              {translate('agentStudio.diagnostics.averageDuration', '平均')}{' '}
              {summary.averageDurationMs === null
                ? '—'
                : `${Math.round(summary.averageDurationMs)} ms`}
              {' · P95 '}
              {summary.p95DurationMs === null ? '—' : `${Math.round(summary.p95DurationMs)} ms`}
            </p>
            {summary.phaseAverages.length > 0 ? (
              <p className="break-all">
                {translate('agentStudio.diagnostics.phaseDuration', '阶段平均耗时')}{' '}
                {summary.phaseAverages
                  .map(
                    ({ phase, averageDurationMs, count }) =>
                      `${phase}=${Math.round(averageDurationMs)} ms (${count})`
                  )
                  .join(' · ')}
              </p>
            ) : null}
          </div>
          <div className="scrollbar-sleek max-h-56 space-y-1 overflow-y-auto">
            {filtered.length === 0 ? (
              <p className="text-muted-foreground">
                {translate('agentStudio.diagnostics.empty', '没有匹配的记录。')}
              </p>
            ) : (
              filtered.map((entry) => (
                <div key={entry.id} className="rounded border px-2 py-1.5">
                  <p className="font-medium">{entry.name}</p>
                  <p className="break-all text-muted-foreground">
                    {entry.at} ·{' '}
                    {entry.durationMs === null ? '—' : `${Math.round(entry.durationMs)} ms`} ·{' '}
                    {Object.entries(entry.fields)
                      .map(([key, value]) => `${key}=${value}`)
                      .join(' · ')}
                  </p>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  )
}
