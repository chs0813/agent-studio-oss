import { useEditorScrollRestore } from './useEditorScrollRestore'
import type { MarkdownPreviewFoundation } from './use-markdown-preview-foundation'

export function useMarkdownPreviewScrollViewport({
  foundation,
  scrollCacheKey
}: {
  foundation: MarkdownPreviewFoundation
  scrollCacheKey: string
}): void {
  const { rootRef, renderedContent } = foundation

  useEditorScrollRestore(rootRef, scrollCacheKey, renderedContent)
}
