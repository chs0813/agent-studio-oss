import { useCallback, type ClipboardEvent } from 'react'
import { routeNativeChatHref } from '../../../../shared/native-chat-href-routing'
import { resolveNativeChatFileLink, type NativeChatFileLinkContext } from './native-chat-file-link'

/** Full path text for a transcript file link, or null when the href is not a file target. */
export function nativeChatFileLinkCopyText(
  href: string | null,
  context: NativeChatFileLinkContext | null
): string | null {
  if (!href) {
    return null
  }
  const resolved = resolveNativeChatFileLink(href, context)
  if (resolved) {
    const line = resolved.line ? `:${resolved.line}` : ''
    const column = resolved.line && resolved.column ? `:${resolved.column}` : ''
    return `${resolved.absolutePath}${line}${column}`
  }
  // Why: without a workspace context only already-absolute targets are trustworthy.
  const route = routeNativeChatHref(href)
  if (route.kind !== 'file' || !route.pathText.startsWith('/')) {
    return null
  }
  return route.line ? `${route.pathText}:${route.line}` : route.pathText
}

/** Replaces file-link labels in a copied fragment with their full paths; false when none matched. */
export function replaceNativeChatFileLinkLabels(
  container: ParentNode,
  pathFor: (href: string | null) => string | null
): boolean {
  let replaced = false
  for (const anchor of container.querySelectorAll('a[href]')) {
    const path = pathFor(anchor.getAttribute('href'))
    if (path) {
      anchor.textContent = path
      replaced = true
    }
  }
  return replaced
}

function renderedText(container: HTMLElement): string {
  // Why: innerText keeps paragraph and list line breaks but only works on attached, rendered nodes.
  container.style.cssText = 'position:fixed;left:-99999px;top:0;white-space:normal'
  document.body.appendChild(container)
  try {
    return container.innerText
  } finally {
    container.remove()
  }
}

/** Copying transcript text writes file links as full paths (like Codex) instead of their labels. */
export function useNativeChatFilePathCopy(
  context: NativeChatFileLinkContext | null
): (event: ClipboardEvent<HTMLElement>) => void {
  return useCallback(
    (event) => {
      const selection = window.getSelection()
      if (!selection || selection.isCollapsed || selection.rangeCount === 0) {
        return
      }
      const range = selection.getRangeAt(0)
      const startNode = range.startContainer
      const startElement = startNode instanceof Element ? startNode : startNode.parentElement
      if (startElement?.closest('textarea, input, [contenteditable="true"]')) {
        return
      }
      const pathFor = (href: string | null): string | null =>
        nativeChatFileLinkCopyText(href, context)
      const endNode = range.endContainer
      const endElement = endNode instanceof Element ? endNode : endNode.parentElement
      const enclosingAnchor = startElement?.closest('a[href]')
      let text: string | null = null
      if (enclosingAnchor && enclosingAnchor === endElement?.closest('a[href]')) {
        text = pathFor(enclosingAnchor.getAttribute('href'))
      } else {
        const container = document.createElement('div')
        container.appendChild(range.cloneContents())
        if (replaceNativeChatFileLinkLabels(container, pathFor)) {
          text = renderedText(container)
        }
      }
      if (!text) {
        return
      }
      event.preventDefault()
      event.clipboardData.setData('text/plain', text)
    },
    [context]
  )
}
