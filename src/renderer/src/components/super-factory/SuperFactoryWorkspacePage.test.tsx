// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useAppStore } from '@/store'
import SuperFactoryWorkspacePage from './SuperFactoryWorkspacePage'

vi.mock('@/components/factory/SuperFactoryPage', () => ({
  SuperFactoryPage: ({ title, onClose }: { title?: string; onClose?: () => void }) => (
    <section data-shared-easel>
      <h1>{title}</h1>
      <button onClick={onClose}>Back to project</button>
    </section>
  )
}))
const saved = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(saved, true)
})
describe('integrated Super Factory entry', () => {
  it('opens existing shared Easel capabilities by default and returns to the workspace', () => {
    useAppStore.setState({ activeView: 'super-factory', selectedLeftSubmenuId: null })
    const { container } = render(<SuperFactoryWorkspacePage />)
    expect(container.querySelector('[data-shared-easel]')).not.toBeNull()
    expect(screen.getByRole('heading').textContent).toBe('Easel shared capabilities')
    fireEvent.click(screen.getByRole('button'))
    expect(useAppStore.getState().activeView).toBe('terminal')
    expect(useAppStore.getState().activeProjectExtension).toBeNull()
  })
  it('does not claim an unconnected business workshop is an available Easel business flow', () => {
    useAppStore.setState({ activeView: 'super-factory', selectedLeftSubmenuId: 'sales-ops' })
    const { container } = render(<SuperFactoryWorkspacePage />)
    expect(container.querySelector('[data-shared-easel]')).toBeNull()
    expect(screen.getByText('This workshop is not connected yet')).not.toBeNull()
  })
})
