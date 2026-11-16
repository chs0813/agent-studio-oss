// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { AutomationAgentField } from './AutomationAgentField'

vi.mock('../sessions/use-managed-agent-directory-registry', () => ({
  useManagedAgentDirectoryRegistry: () => ({
    managedInstances: [
      { id: 'first-stable-id', system: 'hermes', displayName: 'Research Alpha' },
      { id: 'second-stable-id', system: 'hermes', displayName: 'Research Beta' }
    ],
    registryError: null,
    registryLoading: false
  })
}))

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(async () => {
  await act(async () => root.unmount())
  container.remove()
})

it('selects the exact directory member when two Agents use the same system', async () => {
  const onChange = vi.fn()
  await act(async () =>
    root.render(<AutomationAgentField value="first-stable-id" onChange={onChange} />)
  )
  expect(container.textContent).toContain('Research Alpha')
  const trigger = container.querySelector('button')
  if (!trigger) {
    throw new Error('Agent selector trigger missing')
  }
  await act(async () =>
    trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  )
  const second = [...document.querySelectorAll('[role="option"]')].find((option) =>
    option.textContent?.includes('Research Beta')
  )
  if (!(second instanceof HTMLElement)) {
    throw new Error('Second directory member missing')
  }
  await act(async () => second.click())
  expect(onChange).toHaveBeenCalledWith('second-stable-id')
  expect(onChange).not.toHaveBeenCalledWith('hermes')
})
