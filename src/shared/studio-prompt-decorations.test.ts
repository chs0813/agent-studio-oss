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
