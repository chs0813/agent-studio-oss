import type { Dispatch, SetStateAction } from 'react'
import type { NativeChatSubscriptionFrame } from '../../../../preload/api/native-chat-api'
import type { AgentType, NativeChatMessage } from '../../../../shared/native-chat-types'
import {
  applyAppend,
  replaceList,
  type NativeChatMerger
} from '../../../../shared/native-chat-merge'
import { recoverLiveRead } from './native-chat-live-status'
import type { ReadState } from './native-chat-live-session-types'
import type { TranscriptLifecycleControl } from './use-native-chat-transcript-lifecycle'
import { rememberCompactArchiveOffset } from './native-chat-compact-archive'
import { compactArchiveBeforeOffset } from '../../../../shared/native-chat-compact-boundary'

export function createNativeChatStreamFrameConsumer(args: {
  agent: AgentType
  active: () => boolean
  onSnapshot: () => void
  onPending: () => void
  merger: NativeChatMerger
  limitRef: { current: number }
  advanceEpoch: () => void
  lifecycle: TranscriptLifecycleControl
  receiveContext: (frame: Extract<NativeChatSubscriptionFrame, { type: 'event' }>) => void
  setRead: Dispatch<SetStateAction<ReadState>>
  setAppended: Dispatch<SetStateAction<NativeChatMessage[]>>
  setHasMore: Dispatch<SetStateAction<boolean>>
  setLoadingEarlier: Dispatch<SetStateAction<boolean>>
  setTurnError: Dispatch<SetStateAction<string | null>>
  setLiveProviderTurnId: Dispatch<SetStateAction<string | null>>
}): (frame: NativeChatSubscriptionFrame) => void {
  return (frame) => {
    if (!args.active()) {
      return
    }
    if (frame.type === 'snapshot' || frame.type === 'replacement') {
      args.advanceEpoch()
      args.setLoadingEarlier(false)
      if ('error' in frame && frame.error) {
        args.setRead({ phase: 'error', error: frame.error })
        return
      }
      if (frame.type === 'snapshot' && frame.pending === true) {
        args.onPending()
        args.setRead({ phase: 'awaiting' })
        return
      }
      args.onSnapshot()
      args.lifecycle.replace(frame.lifecycle)
      if (frame.lifecycle?.state === 'completed' || frame.lifecycle?.state === 'interrupted') {
        args.setLiveProviderTurnId(null)
      }
      replaceList(args.merger, frame.messages)
      args.setAppended([])
      args.setRead({ phase: 'ready', messages: args.merger.list })
      args.setHasMore(frame.hasMore)
      rememberCompactArchiveOffset(
        args.limitRef,
        compactArchiveBeforeOffset(frame.messages, frame.hasMore, frame.beforeOffset ?? 0)
      )
      return
    }
    args.lifecycle.append(frame.lifecycle)
    if (frame.lifecycle?.state === 'working') {
      args.setLiveProviderTurnId(frame.lifecycle.turnId)
    } else if (frame.lifecycle?.state === 'completed' || frame.lifecycle?.state === 'interrupted') {
      args.setLiveProviderTurnId((current) =>
        current === frame.lifecycle?.turnId ? null : current
      )
    }
    if (frame.type === 'event') {
      args.receiveContext(frame)
      if (frame.error) {
        args.setTurnError(frame.error)
      } else if (frame.lifecycle?.state === 'working') {
        args.setTurnError(null)
      }
    }
    const messages =
      frame.type === 'event'
        ? (frame.messages ?? (frame.message ? [frame.message] : []))
        : frame.messages
    if (messages.length > 0) {
      const oldestId = args.merger.list[0]?.id
      const list = applyAppend(args.merger, messages, args.limitRef.current)
      if (oldestId !== undefined && list[0]?.id !== oldestId) {
        // Why: the view is the read followed by this live list. Trimming only the live list
        // left the read's old rows before a gap, and the turns in the gap lost their prompts.
        args.setRead({ phase: 'ready', messages: list })
        args.setAppended([])
        args.setHasMore(true)
        rememberCompactArchiveOffset(args.limitRef, null)
        return
      }
      args.setRead((current) => recoverLiveRead(current, args.agent))
      args.setAppended(list)
    }
  }
}
