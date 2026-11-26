import type { NativeSessionBinding } from '../../shared/native-session-adapter-types'
import { observeNativeChatFolderWrites } from './native-chat-folder-writes'

let call = 0

/** Has the chat's reply in progress edit a file in `folder` (its own cwd by default). */
export function recordFolderWrite(
  binding: NativeSessionBinding,
  folder = binding.cwd ?? '/'
): void {
  call += 1
  observeNativeChatFolderWrites({
    binding,
    message: {
      id: `folder-write-${call}`,
      role: 'assistant',
      timestamp: null,
      source: 'transcript',
      blocks: [
        {
          type: 'tool-call',
          callId: `folder-write-${call}`,
          name: 'Write',
          input: { file_path: `${folder.replace(/\/+$/u, '')}/edited.txt`, content: 'x' }
        }
      ]
    }
  })
}
