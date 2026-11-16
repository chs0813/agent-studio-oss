import React, { useEffect, useRef } from 'react'
import { CopyButton } from './checks-panel/comment-controls'
import { translate } from '@/i18n/i18n'
import { cn } from '@/lib/utils'

const LOG_EXCERPT_ERROR_LINE_PATTERN =
  /(?:##\[error\]|::error::|::error\b|\berror:|FAILED|exit code|ENOENT|EACCES|panic:|AssertionError)/i

function getLogExcerptScrollTop(pre: HTMLPreElement, logTail: string): number {
  const lines = logTail.split(/\r?\n/)
  let targetLineIndex = lines.length - 1
  for (let index = 0; index < lines.length; index += 1) {
    if (LOG_EXCERPT_ERROR_LINE_PATTERN.test(lines[index] ?? '')) {
      targetLineIndex = index
    }
  }

  const lineHeight = Number.parseFloat(getComputedStyle(pre).lineHeight)
  const approximateLineHeight = Number.isFinite(lineHeight) ? lineHeight : 16
  const targetScroll = targetLineIndex * approximateLineHeight
  const maxScroll = Math.max(0, pre.scrollHeight - pre.clientHeight)
  if (targetLineIndex < lines.length - 1) {
    return Math.min(maxScroll, Math.max(0, targetScroll - pre.clientHeight / 3))
  }
  return maxScroll
}

export function CheckJobLogTail({
  logTail,
  expanded = false
}: {
  logTail: string
  expanded?: boolean
}): React.JSX.Element {
  const logPreRef = useRef<HTMLPreElement | null>(null)

  useEffect(() => {
    const logPre = logPreRef.current
    if (!logPre) {
      return
    }
    // Why: noisy install/cache output buries failures at the top of the excerpt;
    // jump to the last error marker when present, otherwise the log end.
    logPre.scrollTop = getLogExcerptScrollTop(logPre, logTail)
  }, [expanded, logTail])

  return (
    <div className="mt-3 min-w-0">
      <div className="mb-1.5 flex min-w-0 items-center gap-2">
        <div className="min-w-0 flex-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
          {translate(
            'auto.components.right.sidebar.checks.panel.content.d713f500b2',
            'Log excerpt'
          )}
        </div>
        <CopyButton
          text={logTail}
          title={translate(
            'auto.components.right.sidebar.checks.panel.content.679bf2093c',
            'Copy log excerpt'
          )}
        />
      </div>
      <pre
        ref={logPreRef}
        className={cn(
          'overflow-auto whitespace-pre-wrap rounded bg-muted/40 p-3 font-mono text-xs text-muted-foreground scrollbar-sleek',
          expanded ? 'min-h-48 max-h-[min(50vh,32rem)]' : 'max-h-72'
        )}
      >
        {logTail}
      </pre>
    </div>
  )
}
