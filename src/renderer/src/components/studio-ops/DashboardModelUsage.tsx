import { useCallback, useEffect, useRef, useState } from 'react'
import { translate } from '@/i18n/i18n'
import { Button } from '../ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select'
import type { ClaudeUsageRange } from '../../../../shared/claude-usage-types'
import type { StudioUsageSnapshot } from '../../../../shared/studio-usage'

export function DashboardModelUsage() {
  const [range, setRange] = useState<ClaudeUsageRange>('7d')
  const [usage, setUsage] = useState<StudioUsageSnapshot | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const load = useCallback(
    async (force = false) => {
      const request = ++generation.current
      setBusy(true)
      try {
        const result = await window.api.studioDashboard.getUsage(range, force)
        if (generation.current === request) {
          setUsage(result)
          setFailed(false)
        }
      } catch {
        if (generation.current === request) {
          setFailed(true)
        }
      } finally {
        if (generation.current === request) {
          setBusy(false)
        }
      }
    },
    [range]
  )
  useEffect(() => {
    const close = window.api.studioDashboard.onUsageChanged(() => void load())
    void load()
    return () => {
      // eslint-disable-next-line react-hooks/exhaustive-deps -- This is a request sequence, not a DOM ref.
      generation.current++
      close()
    }
  }, [load])
  const enable = async () => {
    try {
      await window.api.claudeUsage.setEnabled({ enabled: true })
      await load(true)
    } catch {
      setFailed(true)
    }
  }
  const number = (value: number) => value.toLocaleString()
  return (
    <section className="min-w-0 space-y-3 rounded-lg border bg-background p-4" data-studio-usage>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">
          {translate('agentStudio.usage.title', 'Claude usage by Room and Agent')}
        </h2>
        <div className="flex items-center gap-2">
          <Select
            value={range}
            onValueChange={(value) => {
              if (value === '7d' || value === '30d' || value === '90d' || value === 'all') {
                setRange(value)
              }
            }}
          >
            <SelectTrigger
              className="w-36"
              aria-label={translate('agentStudio.usage.range', 'Statistics range')}
            >
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(['7d', '30d', '90d', 'all'] as const).map((value) => (
                <SelectItem value={value} key={value}>
                  {value === 'all'
                    ? translate('agentStudio.usage.all', 'All indexed history')
                    : value}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Button variant="outline" disabled={busy} onClick={() => void load(true)}>
            {translate('agentStudio.usage.refresh', 'Refresh local records')}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {translate(
          'agentStudio.usage.explanation',
          'Counts verified model responses and tokens from local transcripts; this is not remaining subscription quota. Includes earlier activity in linked native sessions.'
        )}
      </p>
      {(failed || usage?.failed) && (
        <p role="alert" className="text-xs text-destructive">
          {translate('agentStudio.usage.failed', 'Some local usage records could not be read.')}
        </p>
      )}
      {usage && !usage.enabled && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          {translate('agentStudio.usage.disabled', 'Local usage tracking is disabled.')}
          <Button size="sm" variant="outline" onClick={() => void enable()}>
            {translate('agentStudio.usage.enable', 'Enable local usage tracking')}
          </Button>
        </div>
      )}
      {usage && (
        <>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.usage.coverage',
              '{{indexed}} indexed session(s); {{missing}} missing; {{ambiguous}} with ambiguous ownership.',
              {
                indexed: usage.indexedSessions,
                missing: usage.missingSessions,
                ambiguous: usage.ambiguousSessions
              }
            )}
            {usage.lastScanAt ? ` · ${new Date(usage.lastScanAt).toLocaleString()}` : ''}
            {usage.truncatedAttribution
              ? ` · ${translate('agentStudio.usage.truncated', 'Attribution limit reached; partial coverage')}`
              : ''}
          </p>
          <div className="overflow-x-auto scrollbar-sleek">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b">
                  {[
                    'scope',
                    'agent',
                    'model',
                    'responses',
                    'input',
                    'cacheRead',
                    'cacheWrite',
                    'output'
                  ].map((key) => (
                    <th key={key} className="whitespace-nowrap px-2 py-2 font-medium">
                      {translate(`agentStudio.usage.columns.${key}`, key)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {usage.rows.map((row) => (
                  <tr
                    key={JSON.stringify([row.agentId, row.roomId, row.model])}
                    className="border-b last:border-0"
                  >
                    <td className="max-w-40 break-words px-2 py-2">
                      {row.roomTitle ??
                        translate('agentStudio.globalActivity.privateChat', 'Private chat')}
                    </td>
                    <td className="max-w-40 break-words px-2 py-2">{row.agentName}</td>
                    <td
                      className="max-w-48 break-all px-2 py-2"
                      title={new Date(row.lastResponseAt).toLocaleString()}
                    >
                      {row.model ??
                        translate('agentStudio.dashboard.modelUnknown', 'Model not reported')}
                    </td>
                    {(
                      [
                        ['responses', row.responses],
                        ['input', row.inputTokens],
                        ['cacheRead', row.cacheReadTokens],
                        ['cacheWrite', row.cacheWriteTokens],
                        ['output', row.outputTokens]
                      ] as const
                    ).map(([key, value]) => (
                      <td className="whitespace-nowrap px-2 py-2 tabular-nums" key={key}>
                        {number(value)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!usage.rows.length && (
            <p className="text-xs text-muted-foreground">
              {translate(
                'agentStudio.usage.empty',
                'No indexed responses for linked Studio sessions in this range.'
              )}
            </p>
          )}
        </>
      )}
    </section>
  )
}
