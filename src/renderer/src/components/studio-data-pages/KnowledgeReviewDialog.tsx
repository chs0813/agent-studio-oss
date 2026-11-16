import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import type {
  StudioKnowledgeEntry,
  StudioKnowledgeProvider
} from '../../../../shared/studio-knowledge'
import { useKnowledgeDetail } from './use-knowledge-detail'
import { reviewDecision } from './knowledge-review-source'
type Props = {
  entry: StudioKnowledgeEntry | null
  review: boolean
  connected: boolean
  busy: boolean
  loadDetail?: StudioKnowledgeProvider['loadDetail']
  error?: string | null
  onClose: () => void
  onSubmit: (entry: StudioKnowledgeEntry, status: 'active' | 'retired', body?: string) => void
}
export function KnowledgeReviewDialog(props: Props): React.JSX.Element {
  const detail = useKnowledgeDetail(props.entry, props.loadDetail)
  const key = detail.source ? `${detail.source.id}:${detail.source.source_revision}` : 'unloaded'
  return (
    <Dialog
      open={props.entry !== null}
      onOpenChange={(open) => {
        if (!open && !props.busy) {
          props.onClose()
        }
      }}
    >
      <DialogContent className="max-h-[85vh] overflow-y-auto scrollbar-sleek sm:max-w-2xl">
        <KnowledgeReviewBody key={key} {...props} {...detail} />
      </DialogContent>
    </Dialog>
  )
}
function KnowledgeReviewBody({
  entry,
  review,
  connected,
  busy,
  error,
  onSubmit,
  source,
  failed,
  reload
}: Props & {
  source: StudioKnowledgeEntry | null
  failed: boolean
  reload: () => void
}): React.JSX.Element {
  const [draft, setDraft] = useState(source?.body ?? '')
  const [editing, setEditing] = useState(false)
  const decision = source && entry ? reviewDecision(source, entry, review) : null
  const approve = connected && !busy && Boolean(decision?.approve)
  return (
    <>
      <DialogHeader>
        <DialogTitle>
          {source?.title ??
            translate('agentStudio.dataPages.knowledge.originalTitle', 'Original knowledge')}
        </DialogTitle>
        <DialogDescription>
          {translate(
            'agentStudio.dataPages.knowledge.originalHint',
            'Decide on the displayed original. Reload explicitly to read a newer version.'
          )}
        </DialogDescription>
      </DialogHeader>
      {failed ? (
        <p role="alert">
          {translate(
            'agentStudio.dataPages.knowledge.unavailable',
            'Knowledge source is unavailable. Retry to read current data.'
          )}
        </p>
      ) : !source && entry ? (
        <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>
      ) : null}
      {source ? (
        <>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all text-sm">
            <dt>{translate('agentStudio.dataPages.knowledge.originalId', 'Original ID')}</dt>
            <dd>{source.id}</dd>
            <dt>
              {translate('agentStudio.dataPages.knowledge.originalStatus', 'Original status')}
            </dt>
            <dd>{source.status}</dd>
            <dt>{translate('agentStudio.dataPages.knowledge.originalScope', 'Original scope')}</dt>
            <dd>{source.scope}</dd>
            <dt>
              {translate('agentStudio.dataPages.knowledge.originalRevision', 'Original revision')}
            </dt>
            <dd className="font-mono text-xs">{source.source_revision}</dd>
          </dl>
          <details>
            <summary className="cursor-pointer text-sm">
              {translate('agentStudio.dataPages.knowledge.originalMetadata', 'Original metadata')}
            </summary>
            <pre className="whitespace-pre-wrap break-words text-xs">
              {JSON.stringify(source.source_metadata, null, 2)}
            </pre>
          </details>
          <pre className="whitespace-pre-wrap break-words font-sans text-sm">{source.body}</pre>
          {decision?.changed ? (
            <p role="status" className="text-sm text-muted-foreground">
              {source.status === 'active'
                ? translate(
                    'agentStudio.dataPages.knowledge.refreshReview',
                    'Original changed since this list loaded; refresh the review list before approving.'
                  )
                : translate(
                    'agentStudio.dataPages.knowledge.newerOriginal',
                    'This original differs from the list. Any decision applies to the version displayed here.'
                  )}
            </p>
          ) : null}
          <div className="space-y-1 rounded-md bg-muted p-3 text-xs text-muted-foreground">
            <p>
              {translate(
                'agentStudio.dataPages.knowledge.listContext',
                'List context only; not part of the original snapshot'
              )}
            </p>
            {review && entry?.review_reasons?.length ? (
              <p>{entry.review_reasons.join(', ')}</p>
            ) : null}
            {entry?.evidence_count !== undefined ? (
              <p>
                {translate('agentStudio.dataPages.knowledge.evidence', '{{count}} evidence', {
                  count: entry.evidence_count
                })}
              </p>
            ) : null}
            {typeof entry?.evidence_summary === 'string' ? <p>{entry.evidence_summary}</p> : null}
          </div>
          {editing ? (
            <Textarea
              aria-label={translate(
                'agentStudio.dataPages.knowledge.rewrite',
                'Rewrite before approval'
              )}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              disabled={busy}
              className="min-h-40"
            />
          ) : null}
        </>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="outline" disabled={busy || !entry} onClick={reload}>
          {translate('agentStudio.dataPages.knowledge.reloadOriginal', 'Reload original')}
        </Button>
        <Button variant="outline" disabled={!approve || editing} onClick={() => setEditing(true)}>
          {translate('agentStudio.dataPages.knowledge.rewrite', 'Rewrite before approval')}
        </Button>
        <Button
          disabled={!approve}
          onClick={() => {
            if (source) {
              onSubmit(source, 'active', editing && draft !== source.body ? draft : undefined)
            }
          }}
        >
          {translate('agentStudio.dataPages.knowledge.approve', 'Approve')}
        </Button>
        <Button
          variant="outline"
          disabled={!connected || busy || !decision?.retire}
          onClick={() => {
            if (source) {
              onSubmit(source, 'retired')
            }
          }}
        >
          {translate('agentStudio.dataPages.knowledge.retire', 'Retire')}
        </Button>
      </div>
    </>
  )
}
