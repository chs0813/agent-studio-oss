import { expect, it } from 'vitest'
import { stripStudioPromptDecorations } from './studio-prompt-decorations'

it('keeps only the user words of a decorated prompt', () => {
  const role = 'Agent Studio instance role context. Guidance.\nRole: Reviewer\nEnd of role context.'
  expect(
    stripStudioPromptDecorations(
      `[Studio message reference: hermes-receipt:abc-1; metadata only, do not echo.]\n\n測試\n\n${role}`
    )
  ).toBe('測試')
  expect(stripStudioPromptDecorations(`hello\n\n${role}`)).toBe('hello')
  expect(stripStudioPromptDecorations('plain text')).toBe('plain text')
  const note =
    '\n\nStudio session working directory: "/w".\nResolve relative paths here. ' +
    'Other paths explicitly requested by the user retain their existing permissions.'
  expect(stripStudioPromptDecorations(`ping${note}\n\n${role}`)).toBe('ping')
  // A user quoting the phrase mid-message is left alone.
  expect(stripStudioPromptDecorations('see Agent Studio instance role context. please')).toBe(
    'see Agent Studio instance role context. please'
  )
})

it('hides the notice Studio puts before a reply it stopped and sent again', () => {
  const notice = '【Studio 提示】为插入下面这条补充，Studio 在两次工具调用之间暂停了你上一轮回复。'
  expect(
    stripStudioPromptDecorations(`${notice}\n\n【原任务】\n\nfirst\n\n【补充消息】\nsecond`)
  ).toBe('first\n\n【补充消息】\nsecond')
  expect(stripStudioPromptDecorations(`${notice}\n\n看下这个`)).toBe('看下这个')
  // Only Studio's own leading notice: the same words later in a message are the person's.
  expect(stripStudioPromptDecorations(`引用：\n\n${notice}\n\nx`)).toBe(`引用：\n\n${notice}\n\nx`)
})

it('hides the one-line interrupt mark before a message sent with Stop & send', () => {
  expect(
    stripStudioPromptDecorations(
      '[用户中断了上一轮回复]中断时 Bash 仍在执行，结果可能不完整。\n\n继续'
    )
  ).toBe('继续')
})
