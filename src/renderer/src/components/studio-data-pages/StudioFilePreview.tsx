import { useEffect, useState } from 'react'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription
} from '@/components/ui/dialog'
import { translate } from '@/i18n/i18n'
import { readRuntimeFilePreview } from '@/runtime/runtime-file-read-client'
import type { StudioFileRoot } from './studio-file-catalog'
import { studioFileContext, studioFilePath } from './studio-file-runtime'

export function StudioFilePreview({
  root,
  segments,
  onClose
}: {
  root: StudioFileRoot
  segments: string[]
  onClose: () => void
}): React.JSX.Element {
  const [content, setContent] = useState<string | null>(null)
  const [unavailable, setUnavailable] = useState(false)
  useEffect(() => {
    let current = true
    async function read(): Promise<void> {
      try {
        const result = await readRuntimeFilePreview(
          studioFileContext(root),
          studioFilePath(root, segments)
        )
        if (current) {
          if (result.isBinary) {
            setUnavailable(true)
          } else {
            setContent(result.content)
          }
        }
      } catch {
        if (current) {
          setUnavailable(true)
        }
      }
    }
    void read()
    return () => {
      current = false
    }
  }, [root, segments])
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) {
          onClose()
        }
      }}
    >
      <DialogContent className="max-h-[85vh] sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>{segments.at(-1)}</DialogTitle>
          <DialogDescription>
            {translate(
              'agentStudio.dataPages.files.readOnly',
              'Read-only preview. Indexing and asset metadata are managed by Easel.'
            )}
          </DialogDescription>
        </DialogHeader>
        {unavailable ? (
          <p role="status">
            {translate(
              'agentStudio.dataPages.files.previewUnavailable',
              'Text preview unavailable for this file or execution host.'
            )}
          </p>
        ) : content === null ? (
          <p role="status">{translate('agentStudio.dataPages.common.loading', 'Loading…')}</p>
        ) : (
          <pre className="scrollbar-sleek max-h-[65vh] overflow-auto whitespace-pre-wrap break-words rounded-md bg-muted p-3 text-xs">
            {content}
          </pre>
        )}
      </DialogContent>
    </Dialog>
  )
}
