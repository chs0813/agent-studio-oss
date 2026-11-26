import {
  nativeChatQueuePrompt,
  type NativeChatQueueItem
} from '../../shared/native-chat-message-queue'

/** The same tool used several times reads once: "Bash ×3". */
function counted(names: string[]): string {
  const counts = new Map<string, number>()
  for (const name of names) {
    counts.set(name, (counts.get(name) ?? 0) + 1)
  }
  return [...counts].map(([name, n]) => (n > 1 ? `${name} ×${n}` : name)).join('、')
}

/**
 * What the Agent is told when Studio stopped its reply to put a message in. The Agent's own
 * history already holds every call it made, so the notice names tools only: their commands
 * repeated here showed up as the person's words in the chat.
 */
export function nativeSteerStopNotice(
  tools: { finished: string[]; running: string[] },
  reason: 'auto' | 'operator'
): string {
  const running = tools.running.length
    ? `中断时 ${counted(tools.running)} 仍在执行，结果可能不完整。`
    : ''
  if (reason === 'operator') {
    // One line, as native apps mark an interrupt ("[Request interrupted by user]"); the person's
    // message follows unchanged.
    return `[用户中断了上一轮回复]${running}`
  }
  // Only replies stopped by an earlier Studio version (steerResume) still resume this way.
  return `【Studio 提示】为插入下面这条补充，Studio 在两次工具调用之间暂停了你上一轮回复。${running}请结合补充继续原任务，已完成的步骤不要重做。`
}

export function nativeSupplementText(item: NativeChatQueueItem): string {
  return `【补充消息】\n${nativeChatQueuePrompt(item)}`
}
