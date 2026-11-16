import { describe, expect, it } from 'vitest'
import {
  DOCUMENT_DARK_BACKGROUND,
  DOCUMENT_LIGHT_BACKGROUND,
  documentThemeBackgroundColor,
  resolveDocumentThemeIsDark
} from './document-appearance'

describe('document appearance', () => {
  it.each([
    ['system', true, true],
    ['system', false, false],
    ['light', true, false],
    ['dark', false, true]
  ] as const)('resolves %s when the system dark bit is %s', (theme, systemPrefersDark, isDark) => {
    expect(resolveDocumentThemeIsDark(theme, systemPrefersDark)).toBe(isDark)
    expect(documentThemeBackgroundColor(theme, systemPrefersDark)).toBe(
      isDark ? DOCUMENT_DARK_BACKGROUND : DOCUMENT_LIGHT_BACKGROUND
    )
  })
})
