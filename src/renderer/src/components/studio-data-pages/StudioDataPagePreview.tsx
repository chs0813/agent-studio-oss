import type { StudioKnowledgeProvider } from '../../../../shared/studio-knowledge'
import { useState } from 'react'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import { studioDataPageIds, type StudioDataPageId } from '../../../../shared/studio-data-pages'
import { StudioDataPage } from './StudioDataPage'
export function StudioDataPagePreview({
  initialPage = 'studio-knowledge',
  mode = 'developer',
  knowledgeProvider
}: {
  initialPage?: StudioDataPageId
  mode?: 'developer' | 'page'
  knowledgeProvider?: StudioKnowledgeProvider
}): React.JSX.Element {
  const title =
    initialPage === 'studio-files'
      ? translate('agentStudio.dataPages.files.title', 'Files')
      : initialPage === 'studio-tools'
        ? translate('agentStudio.dataPages.tools.title', 'Skills and MCP')
        : initialPage === 'studio-subscriptions'
          ? translate('agentStudio.dataPages.subscriptions.title', 'Subscriptions and quota')
          : translate('agentStudio.dataPages.knowledge.title', 'Knowledge library')
  const [open, setOpen] = useState(false)
  const [page, setPage] = useState<StudioDataPageId>(initialPage)
  return (
    <div className="space-y-2 rounded-lg border p-4">
      {mode === 'developer' ? (
        <>
          {' '}
          <h3 className="text-sm font-medium">
            {translate('agentStudio.dataPages.common.previewTitle', 'Studio data pages')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {translate(
              'agentStudio.dataPages.common.previewHint',
              'Developer preview; the main navigation uses the same registered pages.'
            )}
          </p>
        </>
      ) : null}
      <Button variant="outline" onClick={() => setOpen(true)}>
        {mode === 'page'
          ? title
          : translate('agentStudio.dataPages.common.openPreview', 'Open page preview')}
      </Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto scrollbar-sleek sm:max-w-6xl">
          <DialogHeader className={mode === 'page' ? 'sr-only' : undefined}>
            <DialogTitle>
              {translate('agentStudio.dataPages.common.previewTitle', 'Studio data pages')}
            </DialogTitle>
            <DialogDescription>
              {translate(
                'agentStudio.dataPages.common.previewHint',
                'Developer preview; the main navigation uses the same registered pages.'
              )}
            </DialogDescription>
          </DialogHeader>
          {mode === 'developer' ? (
            <nav
              className="flex flex-wrap gap-2"
              aria-label={translate(
                'agentStudio.dataPages.common.previewTitle',
                'Studio data pages'
              )}
            >
              {studioDataPageIds.map((id) => (
                <Button
                  key={id}
                  size="sm"
                  variant={page === id ? 'default' : 'outline'}
                  onClick={() => setPage(id)}
                >
                  {id === 'studio-subscriptions'
                    ? translate(
                        'agentStudio.dataPages.subscriptions.title',
                        'Subscriptions and quota'
                      )
                    : id === 'studio-knowledge'
                      ? translate('agentStudio.dataPages.knowledge.title', 'Knowledge library')
                      : id === 'studio-tools'
                        ? translate('agentStudio.dataPages.tools.title', 'Skills and MCP')
                        : translate('agentStudio.dataPages.files.title', 'Files')}
                </Button>
              ))}
            </nav>
          ) : null}
          <StudioDataPage pageId={page} knowledgeProvider={knowledgeProvider} />
        </DialogContent>
      </Dialog>
    </div>
  )
}
