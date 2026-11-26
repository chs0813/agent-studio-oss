const RECEIPT_MARKER =
  /^\[Studio message reference: [a-zA-Z0-9:_-]{1,240}; metadata only, do not echo\.\]\n\n/
const ROLE_CONTEXT_START = '\n\nAgent Studio instance role context.'
const ROLE_CONTEXT_END = 'End of role context.'
const STOP_NOTICE = /^(?:【Studio 提示】|\[用户中断了上一轮回复\])[^\n]*\n\n(?:【原任务】\n\n)?/
const WORKSPACE_NOTE_START = '\n\nStudio session working directory: '
const WORKSPACE_NOTE_END =
  'Other paths explicitly requested by the user retain their existing permissions.'

/**
 * The user's own words from a prompt Studio decorated before sending: the receipt marker
 * it may put first, the managed-Agent role context it appends last, and the
 * working-directory note it adds for Grok. Both are for the
 * Agent, not for the person reading the conversation back.
 */
export function stripStudioPromptDecorations(text: string): string {
  let stripped = stripStopNotice(text.replace(RECEIPT_MARKER, ''))
  const roleStart = stripped.lastIndexOf(ROLE_CONTEXT_START)
  if (roleStart !== -1 && stripped.trimEnd().endsWith(ROLE_CONTEXT_END)) {
    stripped = stripped.slice(0, roleStart)
  }
  // The working-directory note Studio adds to Grok prompts.
  const noteStart = stripped.lastIndexOf(WORKSPACE_NOTE_START)
  if (noteStart !== -1 && stripped.trimEnd().endsWith(WORKSPACE_NOTE_END)) {
    stripped = stripped.slice(0, noteStart)
  }
  return stripped
}

/** The notice Studio puts before a reply it stopped and sent again (native-chat-steer-notice). */
function stripStopNotice(text: string): string {
  return text.replace(STOP_NOTICE, '')
}
