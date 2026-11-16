import React, { useRef } from 'react'
import { useAppStore } from '@/store'
import { useEditorScrollRestore } from './useEditorScrollRestore'
import MermaidBlock from './MermaidBlock'

type MermaidViewerProps = {
  content: string
  filePath: string
}

// Why: MermaidViewer is the full-file counterpart to MermaidBlock (which
// renders fenced mermaid blocks inside markdown). When a user opens a .mmd
// or .mermaid file in diagram mode, the entire file content is the diagram
// source — no markdown wrapper, no frontmatter, just mermaid syntax.
export default function MermaidViewer({
  content,
  filePath
}: MermaidViewerProps): React.JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null)
  const settings = useAppStore((s) => s.settings)
  const isDark =
    settings?.theme === 'dark' ||
    (settings?.theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches)

  // Why: Each viewing mode (source vs diagram) produces different DOM heights.
  // Mode-scoped keys prevent restoring a source-mode scroll position in diagram
  // mode (same reasoning as MarkdownPreview's scrollCacheKey).
  const scrollCacheKey = `${filePath}:mermaid-diagram`

  useEditorScrollRestore(rootRef, scrollCacheKey, content)

  return (
    <div ref={rootRef} className="mermaid-viewer h-full min-h-0 overflow-auto scrollbar-editor">
      <div className="mermaid-viewer-canvas">
        {/* Why: DOMPurify's SVG profile strips <foreignObject> elements that
           mermaid uses for HTML labels. Force SVG-native <text> labels so
           they survive sanitization — same fix as the markdown preview path. */}
        <MermaidBlock content={content.trim()} isDark={isDark} htmlLabels={false} />
      </div>
    </div>
  )
}
