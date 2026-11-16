import { reviewListSource } from './knowledge-review-source'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Badge } from '@/components/ui/badge'
import { translate } from '@/i18n/i18n'
import type { StudioKnowledgeEntry } from '../../../../shared/studio-knowledge'
type Props = {
  entries: StudioKnowledgeEntry[]
  selected: string[]
  onSelect: (ids: string[]) => void
  onRead: (item: StudioKnowledgeEntry) => void
  onSubmit: (items: StudioKnowledgeEntry[], status: 'active' | 'retired') => void
  review: boolean
  connected: boolean
  busy: boolean
  cursor?: string
  next: string | null
  onPage: (cursor?: string) => void
}
export function KnowledgeRecordList({
  entries,
  selected,
  onSelect,
  onRead,
  onSubmit,
  review,
  connected,
  busy,
  cursor,
  next,
  onPage
}: Props): React.JSX.Element {
  const [openFailed, setOpenFailed] = useState(false)
  const sources = new Map(
    entries.map((entry) => [entry.id, review ? reviewListSource(entry) : null])
  )
  const openSource = window.api?.shell?.openObsidianUrl
  const actionName = (label: string) =>
    connected
      ? label
      : `${label} · ${translate(
          'agentStudio.dataPages.knowledge.integrationPending',
          'Integration pending'
        )}`
  const approve = translate('agentStudio.dataPages.knowledge.approve', 'Approve')
  const retire = translate('agentStudio.dataPages.knowledge.retire', 'Retire')
  return (
    <>
      {openFailed ? (
        <p role="alert">
          {translate(
            'agentStudio.dataPages.knowledge.unavailable',
            'Knowledge source is unavailable. Retry to read current data.'
          )}
        </p>
      ) : null}
      {entries.length === 0 ? (
        <p className="rounded-lg border border-dashed p-8 text-center text-sm text-muted-foreground">
          {translate('agentStudio.dataPages.knowledge.empty', 'No matching knowledge')}
        </p>
      ) : (
        <div className="space-y-3">
          {entries.map((item) => (
            <article key={item.id} className="rounded-lg border bg-background p-4">
              <div className="flex items-start gap-3">
                <Checkbox
                  aria-label={`${translate(
                    'agentStudio.dataPages.knowledge.select',
                    'Select knowledge'
                  )}: ${item.title}`}
                  checked={selected.includes(item.id)}
                  disabled={
                    busy || !sources.get(item.id) || sources.get(item.id)?.status === 'retired'
                  }
                  onCheckedChange={(checked) =>
                    onSelect(
                      checked === true
                        ? [...selected.filter((id) => id !== item.id), item.id]
                        : selected.filter((id) => id !== item.id)
                    )
                  }
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-medium">{item.title}</h2>
                    <Badge variant="secondary">{item.type}</Badge>
                    <Badge variant="outline">{item.status}</Badge>
                  </div>
                  <p className="whitespace-pre-wrap break-words text-sm text-muted-foreground">
                    {item.summary}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[item.scope, ...item.systems, ...item.topics].filter(Boolean).join(' · ')}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() => onRead(item)}
                    >
                      {translate('agentStudio.dataPages.knowledge.read', 'Read content')}
                    </Button>
                    {item.link?.startsWith('obsidian://') ? (
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={!openSource}
                        onClick={() => {
                          setOpenFailed(false)
                          if (openSource && item.link) {
                            void openSource(item.link).catch(() => setOpenFailed(true))
                          }
                        }}
                      >
                        {translate(
                          'agentStudio.dataPages.knowledge.openObsidian',
                          'Open in Obsidian'
                        )}
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      disabled={!connected || busy}
                      onClick={() => onSubmit([item], 'active')}
                    >
                      {actionName(approve)}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={!connected || busy}
                      onClick={() => onSubmit([item], 'retired')}
                    >
                      {actionName(retire)}
                    </Button>
                  </div>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
      <div className="flex justify-end gap-2">
        {cursor ? (
          <Button variant="outline" onClick={() => onPage(undefined)}>
            {translate('agentStudio.dataPages.common.firstPage', 'First page')}
          </Button>
        ) : null}
        <Button
          variant="outline"
          disabled={!next}
          onClick={() => {
            if (next) {
              onPage(next)
            }
          }}
        >
          {translate('agentStudio.dataPages.common.nextPage', 'Next page')}
        </Button>
      </div>
    </>
  )
}
