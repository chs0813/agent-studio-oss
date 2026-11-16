import type {
  ConversationArchiveUpdate,
  ConversationDeleteRequest,
  ConversationDeleteResult
} from '../../shared/conversation-archive'

export type ConversationArchiveApi = {
  list: () => Promise<string[]>
  /** Resolves with the whole archive after the change. */
  setArchived: (update: ConversationArchiveUpdate) => Promise<string[]>
  /** Reserved; always answers `unsupported` for now. */
  delete: (request: ConversationDeleteRequest) => Promise<ConversationDeleteResult>
  onChanged: (listener: () => void) => () => void
}
