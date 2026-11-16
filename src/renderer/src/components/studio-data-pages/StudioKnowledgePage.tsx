import { useKnowledgeSubmission } from './use-knowledge-submission'
import { reviewListSource, reviewDecision } from './knowledge-review-source'
import { KnowledgeReviewDialog } from './KnowledgeReviewDialog'
import { useMemo, useState } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Tabs, TabsList, TabsTrigger, TabsContent } from '@/components/ui/tabs'
import { translate } from '@/i18n/i18n'
import type {
  StudioKnowledgeEntry,
  StudioKnowledgeRead,
  StudioKnowledgeApproval,
  StudioKnowledgeProvider
} from '../../../../shared/studio-knowledge'
import { useKnowledgeRead } from './use-knowledge-read'
import { KnowledgeRuntimeStatus } from './KnowledgeRuntimeStatus'
import { KnowledgeRecordList } from './KnowledgeRecordList'

type View = 'reviews' | 'knowledge' | 'stats'
function isView(value: string): value is View {
  return ['reviews', 'knowledge', 'stats'].includes(value)
}
export function StudioKnowledgePage({
  onRequestApproval,
  provider
}: {
  onRequestApproval?: StudioKnowledgeApproval
  provider?: StudioKnowledgeProvider
}): React.JSX.Element {
  const [view, setView] = useState<View>('reviews')
  const [query, setQuery] = useState('')
  const [search, setSearch] = useState('')
  const [scope, setScope] = useState('')
  const [system, setSystem] = useState('')
  const [type, setType] = useState('')
  const [status, setStatus] = useState('active')
  const [filters, setFilters] = useState<{
    scope?: string
    system?: string
    type?: string
    status?: string
  }>({
    status: 'active'
  })
  const [cursor, setCursor] = useState<string>()
  const [selected, setSelected] = useState<string[]>([])
  const [detail, setDetail] = useState<StudioKnowledgeEntry | null>(null)
  const [detailReview, setDetailReview] = useState(false)
  const request = useMemo<StudioKnowledgeRead>(
    () =>
      view === 'stats'
        ? { kind: 'stats', window: '7d' }
        : view === 'reviews'
          ? { kind: 'reviews', cursor }
          : {
              kind: 'knowledge',
              query: search || undefined,
              cursor,
              filters
            },
    [view, search, cursor, filters]
  )
  const { result, loading, reload } = useKnowledgeRead(request, provider?.read)
  const entries = result?.ok && result.kind !== 'stats' ? result.value.items : []
  const next = result?.ok && result.kind !== 'stats' ? result.value.cursor : null
  const fromReview = view === 'reviews' && result?.ok === true && result.kind === 'reviews'
  const { busy, notice, submit, clearNotice } = useKnowledgeSubmission(
    onRequestApproval,
    () => {
      setSelected([])
      setDetail(null)
      reload()
    },
    (appliedIds) => {
      setSelected((current) => current.filter((id) => !appliedIds.includes(id)))
      reload()
    }
  )
  const openDetail = (item: StudioKnowledgeEntry): void => {
    clearNotice()
    setDetailReview(fromReview)
    setDetail(item)
  }
  const handleListSubmit = (items: StudioKnowledgeEntry[], status: 'active' | 'retired'): void => {
    const sources = items.map(reviewListSource)
    if (
      fromReview &&
      items.length > 0 &&
      sources.every(
        (source, index) =>
          source &&
          reviewDecision(source, items[index], true)[status === 'active' ? 'approve' : 'retire']
      )
    ) {
      void submit(
        sources.filter((source): source is StudioKnowledgeEntry => source !== null),
        status
      )
    } else if (items.length === 1) {
      openDetail(items[0])
    }
  }
  const selectedEntries = entries.filter((item) => selected.includes(item.id))
  const batchRetire =
    selectedEntries.length > 0 &&
    selectedEntries.length === selected.length &&
    selectedEntries.every((item) => {
      const source = reviewListSource(item)
      return source && fromReview && reviewDecision(source, item, true).retire
    })
  const batchApprove =
    batchRetire &&
    selectedEntries.every((item) => {
      const source = reviewListSource(item)
      return source && reviewDecision(source, item, true).approve
    })
  return (
    <section className="mx-auto w-full max-w-6xl space-y-5 p-5" data-studio-page="studio-knowledge">
      <header className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">
            {translate('agentStudio.dataPages.knowledge.title', 'Knowledge library')}
          </h1>
          <p className="text-sm text-muted-foreground">
            {translate(
              'agentStudio.dataPages.knowledge.description',
              'Evolve knowledge, review candidates and runtime status'
            )}
          </p>
        </div>
        <Button variant="outline" disabled={loading} onClick={reload}>
          {translate('agentStudio.dataPages.common.refresh', 'Refresh')}
        </Button>
      </header>
      <Tabs
        value={view}
        onValueChange={(value) => {
          if (isView(value)) {
            setView(value)
            setCursor(undefined)
            setSelected([])
            clearNotice()
          }
        }}
      >
        <TabsList>
          <TabsTrigger value="reviews">
            {translate('agentStudio.dataPages.knowledge.reviewTab', 'Pending review')}
          </TabsTrigger>
          <TabsTrigger value="knowledge">
            {translate('agentStudio.dataPages.knowledge.knowledgeTab', 'Knowledge')}
          </TabsTrigger>
          <TabsTrigger value="stats">
            {translate('agentStudio.dataPages.knowledge.runtimeTab', 'Runtime status')}
          </TabsTrigger>
        </TabsList>
        <TabsContent value={view} className="space-y-5">
          {view === 'reviews' ? (
            <div className="flex flex-wrap items-center gap-2">
              <p className="mr-auto text-sm text-muted-foreground">
                {translate(
                  'agentStudio.dataPages.knowledge.reviewHint',
                  'Review policy belongs to Autonomy & approvals → Knowledge promotion.'
                )}
              </p>
              <Button
                variant="outline"
                disabled={!onRequestApproval || busy || !batchApprove}
                onClick={() => handleListSubmit(selectedEntries, 'active')}
              >
                {translate('agentStudio.dataPages.knowledge.approveSelected', 'Approve selected')}
              </Button>
              <Button
                variant="outline"
                disabled={!onRequestApproval || busy || !batchRetire}
                onClick={() => handleListSubmit(selectedEntries, 'retired')}
              >
                {translate('agentStudio.dataPages.knowledge.retireSelected', 'Retire selected')}
              </Button>
            </div>
          ) : null}
          {view === 'knowledge' ? (
            <form
              className="grid gap-2 sm:grid-cols-2 lg:grid-cols-6"
              onSubmit={(event) => {
                event.preventDefault()
                setSearch(query.trim())
                setFilters({
                  scope: scope.trim() || undefined,
                  system: system.trim() || undefined,
                  type: type.trim() || undefined,
                  status: status.trim() || undefined
                })
                setCursor(undefined)
                setSelected([])
                reload()
              }}
            >
              <Input
                aria-label={translate('agentStudio.dataPages.knowledge.search', 'Search knowledge')}
                placeholder={translate(
                  'agentStudio.dataPages.knowledge.search',
                  'Search knowledge'
                )}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <Input
                aria-label={translate('agentStudio.dataPages.common.type', 'Type')}
                placeholder={translate('agentStudio.dataPages.common.type', 'Type')}
                value={type}
                onChange={(event) => {
                  setType(event.target.value)
                }}
              />
              <Input
                aria-label={translate('agentStudio.dataPages.common.scope', 'Scope')}
                placeholder={translate('agentStudio.dataPages.common.scope', 'Scope')}
                value={scope}
                onChange={(event) => {
                  setScope(event.target.value)
                }}
              />
              <Input
                aria-label={translate('agentStudio.dataPages.common.system', 'System')}
                placeholder={translate('agentStudio.dataPages.common.system', 'System')}
                value={system}
                onChange={(event) => {
                  setSystem(event.target.value)
                }}
              />
              <Input
                aria-label={translate('agentStudio.dataPages.common.status', 'Status')}
                placeholder={translate('agentStudio.dataPages.common.status', 'Status')}
                value={status}
                onChange={(event) => setStatus(event.target.value)}
              />
              <Button type="submit">
                {translate('agentStudio.dataPages.common.search', 'Search')}
              </Button>
            </form>
          ) : null}
          {notice ? (
            <p role="status" className="text-sm">
              {notice}
            </p>
          ) : null}
          {loading ? (
            <p role="status" className="py-8 text-sm text-muted-foreground">
              {translate('agentStudio.dataPages.common.loading', 'Loading…')}
            </p>
          ) : result && !result.ok ? (
            <p role="alert" className="rounded-lg border border-destructive/40 p-4 text-sm">
              {translate(
                'agentStudio.dataPages.knowledge.unavailable',
                'Knowledge source is unavailable. Retry to read current data.'
              )}
            </p>
          ) : result?.ok && result.kind === 'stats' ? (
            <KnowledgeRuntimeStatus stats={result.value} />
          ) : (
            <KnowledgeRecordList
              entries={entries}
              selected={selected}
              onSelect={setSelected}
              onRead={openDetail}
              onSubmit={handleListSubmit}
              review={fromReview}
              connected={Boolean(onRequestApproval)}
              busy={busy}
              cursor={cursor}
              next={next}
              onPage={(value) => {
                setCursor(value)
                setSelected([])
              }}
            />
          )}
        </TabsContent>
      </Tabs>
      <KnowledgeReviewDialog
        key={detail?.id ?? ''}
        entry={detail}
        connected={Boolean(onRequestApproval)}
        review={detailReview}
        busy={busy}
        loadDetail={provider?.loadDetail}
        error={notice}
        onClose={() => setDetail(null)}
        onSubmit={(entry, status, body) => void submit([entry], status, body)}
      />
    </section>
  )
}
