import React, { useState, useCallback, useMemo } from 'react'
import { ArrowLeft, RefreshCw, Search, EyeOff, ChevronDown, ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Toggle } from '@/components/ui/toggle'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import { translate } from '@/i18n/i18n'
import { useUnifiedSessions } from './use-unified-sessions'
import SessionListItem from './SessionListItem'
import { AGENT_SESSION_SYSTEM_LABELS, AGENT_SESSION_SYSTEMS } from './agent-session-systems'
import { isRuntimeSystem } from '../../../../shared/session-runtime-types'
import { useAppStore } from '@/store'
import { toast } from 'sonner'
import type {
  RuntimeSystem,
  SessionGroup,
  SessionSortKey,
  SessionSortDir,
  UnifiedSessionEntry
} from './types'
import { SESSION_GROUP_LABELS, SESSION_GROUP_ORDER } from './types'

const SYSTEMS: (RuntimeSystem | 'all')[] = ['all', ...AGENT_SESSION_SYSTEMS]

const SYSTEM_LABELS: Record<RuntimeSystem | 'all', string> = {
  all: 'All systems',
  ...AGENT_SESSION_SYSTEM_LABELS
}

type GroupSectionProps = {
  group: SessionGroup
  entries: UnifiedSessionEntry[]
  defaultExpanded?: boolean
  onFocus: (entry: UnifiedSessionEntry) => void
}

function GroupSection({ group, entries, defaultExpanded = true, onFocus }: GroupSectionProps) {
  const [expanded, setExpanded] = useState(defaultExpanded)
  if (entries.length === 0) {
    return null
  }
  return (
    <div className="mb-4">
      <button
        className="flex w-full items-center gap-1.5 px-2 py-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground hover:text-foreground"
        onClick={() => setExpanded((v) => !v)}
      >
        {expanded ? <ChevronDown className="h-3 w-3" /> : <ChevronRight className="h-3 w-3" />}
        {SESSION_GROUP_LABELS[group]}
        <span className="ml-1 rounded bg-muted px-1 text-[10px]">{entries.length}</span>
      </button>
      {expanded && (
        <div className="mt-1 space-y-0.5">
          {entries.map((entry) => (
            <SessionListItem key={entry.id} entry={entry} onFocus={onFocus} />
          ))}
        </div>
      )}
    </div>
  )
}

export default function SessionListPage(): React.JSX.Element {
  const closeSessionsPage = useCallback(() => {
    useAppStore.getState().setActiveView('terminal')
  }, [])
  const [query, setQuery] = useState('')
  const [sortKey, setSortKey] = useState<SessionSortKey>('modifiedAt')
  const [sortDir, setSortDir] = useState<SessionSortDir>('desc')
  const [hideTemporary, setHideTemporary] = useState(false)
  const [selectedSystem, setSelectedSystem] = useState<RuntimeSystem | 'all'>('all')

  const { applyOptions, loading, error, lastRefreshed, capabilities, refresh } = useUnifiedSessions(
    { hideTemporary, selectedSystem }
  )

  const grouped = useMemo(
    () => applyOptions(query, sortKey, sortDir),
    [applyOptions, query, sortKey, sortDir]
  )

  const handleRefresh = useCallback(() => {
    void refresh()
  }, [refresh])

  const handleFocus = useCallback(async (entry: UnifiedSessionEntry) => {
    if (!entry.canFocus || !isRuntimeSystem(entry.system)) {
      return
    }
    const result = await window.api.sessionRuntime.focus({
      source: entry.focusSource,
      system: entry.system,
      paneKey: entry.paneKey ?? undefined,
      tabId: entry.tabId ?? undefined,
      sessionId: entry.sessionId
    })
    if (result.ok) {
      useAppStore.getState().setActiveView('terminal')
    } else {
      toast.error(
        `${translate('agentStudio.sessionPage.focusError', 'Cannot focus session: ')}${result.unblockTrigger ?? result.message}`
      )
    }
  }, [])

  const isLoading = loading

  const totalCount = SESSION_GROUP_ORDER.reduce((sum, g) => sum + grouped[g].length, 0)

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Header */}
      <div className="flex shrink-0 items-center justify-between border-b px-4 py-3">
        <div>
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="icon"
              className="h-7 w-7"
              onClick={closeSessionsPage}
              aria-label={translate('agentStudio.sessionPage.back', 'Back to workspace')}
            >
              <ArrowLeft className="h-4 w-4" />
            </Button>
            <h1 className="text-sm font-semibold">
              {translate('agentStudio.sessionPage.title', 'Sessions')}
            </h1>
          </div>
          <p className="text-xs text-muted-foreground">
            {isLoading
              ? translate('agentStudio.sessionPage.loading', 'Loading…')
              : `${totalCount} ${translate('agentStudio.sessionPage.session', 'session')}${totalCount !== 1 ? 's' : ''}`}
            {lastRefreshed && !isLoading && (
              <span className="ml-2">
                {translate('agentStudio.sessionPage.refreshed', '· refreshed ')}
                {lastRefreshed.toLocaleTimeString()}
              </span>
            )}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          onClick={handleRefresh}
          disabled={isLoading}
          aria-label={translate('agentStudio.sessionPage.refresh', 'Refresh sessions')}
        >
          <RefreshCw className={cn('h-4 w-4', isLoading && 'animate-spin')} />
        </Button>
      </div>

      {/* Filter toolbar */}
      <div className="flex shrink-0 flex-col gap-2 border-b px-4 py-2">
        {/* Search */}
        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <Input
            className="pl-8 h-8 text-sm"
            placeholder={translate('agentStudio.sessionPage.search', 'Search sessions…')}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>

        {/* Controls row */}
        <div className="flex items-center gap-2 flex-wrap">
          {/* System filter */}
          <Select
            value={selectedSystem}
            onValueChange={(v) => setSelectedSystem(v as RuntimeSystem | 'all')}
          >
            <SelectTrigger className="h-7 w-[140px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SYSTEMS.map((s) => (
                <SelectItem key={s} value={s}>
                  {SYSTEM_LABELS[s]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* Sort */}
          <Select value={sortKey} onValueChange={(v) => setSortKey(v as SessionSortKey)}>
            <SelectTrigger className="h-7 w-[130px] text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="modifiedAt">
                {translate('agentStudio.sessionPage.modified', 'Modified')}
              </SelectItem>
              <SelectItem value="createdAt">
                {translate('agentStudio.sessionPage.created', 'Created')}
              </SelectItem>
              <SelectItem value="title">
                {translate('agentStudio.sessionPage.titleSort', 'Title')}
              </SelectItem>
              <SelectItem value="messageCount">
                {translate('agentStudio.sessionPage.messages', 'Messages')}
              </SelectItem>
            </SelectContent>
          </Select>

          {/* Sort direction */}
          <Button
            variant="outline"
            size="icon"
            className="h-7 w-7"
            onClick={() => setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'))}
            aria-label={
              sortDir === 'asc'
                ? translate('agentStudio.sessionPage.ascending', 'Ascending')
                : translate('agentStudio.sessionPage.descending', 'Descending')
            }
          >
            <span className="text-xs">{sortDir === 'asc' ? '↑' : '↓'}</span>
          </Button>

          {/* Hide temporary */}
          <Toggle
            pressed={hideTemporary}
            onPressedChange={setHideTemporary}
            className="h-7 text-xs"
            aria-label={translate(
              'agentStudio.sessionPage.hideTemporary',
              'Hide temporary sessions'
            )}
          >
            <EyeOff className="mr-1 h-3 w-3" />
            {translate('agentStudio.sessionPage.hideTemp', 'Hide temp')}
          </Toggle>
        </div>
      </div>

      {/* Capability status strip */}
      {capabilities && (
        <div className="flex shrink-0 gap-2 overflow-x-auto border-b bg-muted/30 px-4 py-1.5">
          {AGENT_SESSION_SYSTEMS.map((sys) => {
            const cap = capabilities[sys]
            const hasList = cap?.capabilities.includes('list')
            return (
              <span
                key={sys}
                className={cn(
                  'shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium',
                  hasList
                    ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                    : 'bg-muted text-muted-foreground'
                )}
              >
                {sys}
              </span>
            )
          })}
        </div>
      )}

      {/* Error banner */}
      {error && (
        <div className="mx-4 mt-3 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
          <span className="font-medium">
            {translate('agentStudio.sessionPage.loadError', 'Load error:')}
          </span>
          <span>{error}</span>
        </div>
      )}

      {/* Session list */}
      <ScrollArea className="flex-1">
        <div className="px-2 py-2">
          {isLoading ? (
            <div className="space-y-2 px-2 pt-2">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-12 animate-pulse rounded-md bg-muted" />
              ))}
            </div>
          ) : totalCount === 0 ? (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <p className="text-sm font-medium">
                {translate('agentStudio.sessionPage.empty', 'No sessions found')}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {query
                  ? translate('agentStudio.sessionPage.trySearch', 'Try a different search term.')
                  : translate(
                      'agentStudio.sessionPage.startSession',
                      'Start an agent session to see it here.'
                    )}
              </p>
            </div>
          ) : (
            SESSION_GROUP_ORDER.map((group) => (
              <GroupSection
                key={group}
                group={group}
                entries={grouped[group]}
                defaultExpanded={group !== 'archived'}
                onFocus={handleFocus}
              />
            ))
          )}
        </div>
      </ScrollArea>

      {/* Read-only notice */}
      <div className="shrink-0 border-t bg-muted/20 px-4 py-1.5">
        <p className="text-[10px] text-muted-foreground">
          {translate(
            'agentStudio.sessionPage.readOnly',
            'Read-only history — return to Agent Sessions to create or open a managed Agent.'
          )}
        </p>
      </div>
    </div>
  )
}
