import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { n8nTemplateMigrationCopy as copy } from '@/i18n/n8n-template-migration-copy'
import type {
  N8nTemplateMigrationApi,
  N8nTemplatePreview
} from '../../../../shared/workflow-n8n-template-migration'
import { isN8nVersionApplied } from '../../../../shared/n8n-publication-status'

export function N8nTemplateMigrationDialog({
  api,
  connectionId,
  workflowId,
  onSaved,
  onClose,
  onOpenEditor
}: {
  api?: N8nTemplateMigrationApi
  connectionId: string
  workflowId: string
  onSaved: () => void
  onClose: () => void
  onOpenEditor?: () => void
}): React.JSX.Element {
  const [preview, setPreview] = useState<N8nTemplatePreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const perform = async (action: 'check' | 'save' | 'publish') => {
    if (!api || busy) {
      return
    }
    setBusy(true)
    setError(null)
    try {
      if (action === 'publish' && preview && api.publishDraft) {
        const result = await api.publishDraft({
          connectionId,
          workflowId,
          sourceVersionId: preview.sourceVersionId,
          sourceHash: preview.sourceHash
        })
        setPreview({
          ...preview,
          active: result.workflow.active,
          publication: undefined,
          activeVersionId: result.workflow.activeVersionId ?? null
        })
        setSaved(false)
        onSaved()
      } else if (action === 'save' && preview) {
        await api.saveDraft({
          connectionId,
          workflowId,
          sourceVersionId: preview.sourceVersionId,
          sourceHash: preview.sourceHash
        })
        setSaved(true)
        onSaved()
      } else {
        setSaved(false)
        setPreview(null)
        setPreview(await api.preview({ connectionId, workflowId }))
      }
    } catch (cause) {
      setPreview(null)
      const message = cause instanceof Error ? cause.message : ''
      setError(
        copy(
          message.includes('n8n_template_not_recognized')
            ? 'unrelated'
            : message.includes('n8n_template_source_changed')
              ? 'changed'
              : 'error'
        )
      )
    } finally {
      setBusy(false)
    }
  }
  const changed = !!preview && (preview.waits.length > 0 || preview.enableProgress)
  const publicationRequested =
    !changed && preview?.active === true && preview.activeVersionId === preview.sourceVersionId
  const applied =
    !!preview?.publication &&
    publicationRequested &&
    isN8nVersionApplied(preview.publication, preview.sourceVersionId)
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent
        className="scrollbar-sleek max-h-[85vh] overflow-y-auto"
        data-n8n-template-migration
      >
        <DialogHeader>
          <DialogTitle>{copy('title')}</DialogTitle>
          <DialogDescription>{copy('notice')}</DialogDescription>
        </DialogHeader>
        {!api || error ? (
          <p role="alert" className="text-sm text-muted-foreground">
            {!api ? copy('unavailable') : error}
          </p>
        ) : null}
        {preview ? (
          <section className="space-y-2 text-sm" aria-busy={busy}>
            <h3 className="font-medium">{preview.name}</h3>
            <p className="break-all text-xs text-muted-foreground">
              {copy('draft')}: {preview.sourceVersionId}
            </p>
            {preview.activeVersionId ? (
              <p className="break-all text-xs text-muted-foreground">
                {copy('published')}: {preview.activeVersionId}
              </p>
            ) : null}
            {preview.publication &&
            preview.publication.status !== 'unverifiable' &&
            preview.publication.liveVersionId ? (
              <p className="break-all text-xs text-muted-foreground">
                {copy('liveVersion')}: {preview.publication.liveVersionId}
              </p>
            ) : null}
            <ul className="list-inside list-disc">
              {preview.waits.map((wait) => (
                <li key={wait.node}>
                  {wait.node}: {wait.seconds} s → 65 s
                </li>
              ))}
            </ul>
            {preview.enableProgress ? <p>{copy('progress')}</p> : null}
            {!changed ? <p>{copy('unchanged')}</p> : null}
          </section>
        ) : null}
        {saved ? (
          <p role="status" className="text-sm">
            {copy('saved')}
          </p>
        ) : null}
        {applied ? (
          <p role="status" className="text-sm">
            {copy('applied')}
          </p>
        ) : null}
        {publicationRequested && !applied ? (
          <p role="status" className="text-sm">
            {copy('publishedStatus')}
          </p>
        ) : null}
        {preview?.publication && !applied ? (
          <p className="text-xs text-muted-foreground">
            {copy(
              preview.publication.status === 'unverifiable'
                ? preview.publication.reason === 'login_required'
                  ? 'loginRequired'
                  : 'unverifiable'
                : preview.publication.status === 'failed' ||
                    preview.publication.status === 'partial'
                  ? 'publicationFailed'
                  : 'publicationPending'
            )}
          </p>
        ) : null}
        {api && !api.publishDraft ? (
          <p className="text-xs text-muted-foreground">{copy('publishUnavailable')}</p>
        ) : null}
        <div className="flex flex-wrap justify-end gap-2">
          {onOpenEditor ? (
            <Button variant="outline" onClick={onOpenEditor}>
              {copy('editor')}
            </Button>
          ) : null}
          <Button variant="outline" disabled={!api || busy} onClick={() => void perform('check')}>
            {copy('check')}
          </Button>
          <Button disabled={!api || busy || !changed || saved} onClick={() => void perform('save')}>
            {copy('save')}
          </Button>
          {api?.publishDraft ? (
            <Button
              disabled={busy || !preview || changed || saved || publicationRequested}
              onClick={() => void perform('publish')}
            >
              {copy('publish')}
            </Button>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  )
}
