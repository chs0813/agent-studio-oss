// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { EaselCapabilityPanel } from './EaselCapabilityPanel'

vi.mock('../right-sidebar/PluginPanel', () => ({
  default: ({ onFrameReady }: { onFrameReady: (frame: Window) => void }) => (
    <button onClick={() => onFrameReady(window)}>Frame loaded</button>
  )
}))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

it('selects the original sandboxed capability form on load and updates it without replacing the frame', () => {
  const send = vi.spyOn(window, 'postMessage').mockImplementation(() => {})
  const { rerender } = render(
    <EaselCapabilityPanel tabKey="plugin:easel:workshop" section="news" />
  )
  expect(send).not.toHaveBeenCalled()
  const frame = screen.getByRole('button', { name: 'Frame loaded' })
  fireEvent.click(frame)
  expect(send).toHaveBeenCalledExactlyOnceWith({ type: 'studio-easel-view', section: 'news' }, '*')
  rerender(
    <EaselCapabilityPanel tabKey="plugin:easel:workshop" section="skills" skillId="data-report" />
  )
  expect(screen.getByRole('button', { name: 'Frame loaded' })).toBe(frame)
  expect(send).toHaveBeenLastCalledWith(
    { type: 'studio-easel-view', section: 'skills', skillId: 'data-report' },
    '*'
  )
})
