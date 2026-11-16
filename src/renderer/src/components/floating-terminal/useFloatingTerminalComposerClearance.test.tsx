// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from 'vitest'
import { cleanup, renderHook, waitFor } from '@testing-library/react'
import { useFloatingTerminalComposerClearance } from './useFloatingTerminalComposerClearance'

afterEach(() => {
  cleanup()
  document.querySelectorAll('[data-native-chat-input-area]').forEach((element) => element.remove())
  vi.restoreAllMocks()
})

it('clears queue actions as well as the editor and releases clearance when the input area closes', async () => {
  const area = document.createElement('div')
  area.setAttribute('data-native-chat-input-area', '')
  vi.spyOn(area, 'getBoundingClientRect').mockReturnValue(new DOMRect(701, 611, 811, 314))
  const editor = document.createElement('div')
  editor.setAttribute('data-native-file-drop-target', 'composer')
  vi.spyOn(editor, 'getBoundingClientRect').mockReturnValue(new DOMRect(717, 779, 779, 100))
  area.append(editor)
  document.body.append(area)
  const preferred = { left: 1462, top: 826 }
  const { result, rerender } = renderHook(
    ({ enabled }) => useFloatingTerminalComposerClearance(preferred, enabled),
    { initialProps: { enabled: true } }
  )

  expect(result.current).toEqual({ left: 1462, top: 567 })
  rerender({ enabled: false })
  expect(result.current).toBe(preferred)
  rerender({ enabled: true })
  expect(result.current).toEqual({ left: 1462, top: 567 })
  area.remove()
  await waitFor(() => expect(result.current).toBe(preferred))
})
