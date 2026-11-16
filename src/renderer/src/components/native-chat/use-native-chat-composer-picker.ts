import { useNativeChatComposerCatalog } from './use-native-chat-composer-catalog'
import { useNativeChatPickerState } from './use-native-chat-picker-state'
import { applyMentionSuggestion } from './native-chat-composer-state'

export function useNativeChatComposerPicker(
  args: Omit<Parameters<typeof useNativeChatPickerState>[0], 'agentCommands' | 'sessionSkillNames'>
) {
  const { agentCommands, sessionSkillNames } = useNativeChatComposerCatalog(args.agent)
  const picker = useNativeChatPickerState({
    agent: args.agent,
    terminalTabId: args.terminalTabId,
    draftScopeKey: args.draftScopeKey,
    draft: args.draft,
    caret: args.caret,
    textareaRef: args.textareaRef,
    setDraft: args.setDraft,
    setCaret: args.setCaret,
    setActiveSuggestion: args.setActiveSuggestion,
    agentCommands,
    sessionSkillNames
  })
  return {
    ...picker,
    onAcceptMention: () => {
      if (picker.autocomplete.mode !== 'mention') {
        return
      }
      const result = applyMentionSuggestion(args.draft, args.caret, picker.autocomplete.query)
      args.setDraft(result.draft)
      args.setCaret(result.caret)
      const textarea = args.textareaRef.current
      textarea?.focus()
      requestAnimationFrame(() => textarea?.setSelectionRange(result.caret, result.caret))
    }
  }
}
