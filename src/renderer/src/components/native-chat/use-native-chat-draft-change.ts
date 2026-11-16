import { useCallback, type Dispatch, type SetStateAction } from 'react'
import type { NativeChatComposerInput } from './native-chat-composer-input'
import type { HistoryState } from './native-chat-composer-state'

export function useNativeChatCaretSync(setCaret: Dispatch<SetStateAction<number>>) {
  return useCallback(
    (element: NativeChatComposerInput) => {
      setCaret(element.selectionStart ?? element.value.length)
    },
    [setCaret]
  )
}

export function useNativeChatDraftChange(args: {
  setDraft: (value: string) => void
  setHistory: Dispatch<SetStateAction<HistoryState>>
  syncCaret: (element: NativeChatComposerInput) => void
  handleDraftOrCaretChange: (draft: string, caret: number) => void
  setActiveSuggestion: Dispatch<SetStateAction<number>>
}) {
  return useCallback(
    (value: string, element: NativeChatComposerInput) => {
      args.setDraft(value)
      args.setHistory((previous) => ({ entries: previous.entries, index: null }))
      args.syncCaret(element)
      args.handleDraftOrCaretChange(value, element.selectionStart ?? value.length)
      args.setActiveSuggestion(0)
    },
    [args]
  )
}
