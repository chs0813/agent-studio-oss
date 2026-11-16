// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { GlobalSettings } from '../../../shared/global-settings-types'
import { renderAfterStartupAppearance } from './startup-document-appearance'

function settings(theme: GlobalSettings['theme']): GlobalSettings {
  return { theme } as GlobalSettings
}

describe('startup document appearance', () => {
  it('sets the main window root class before the first render', () => {
    document.documentElement.className = ''
    let classNameAtRender = ''
    const seedSettings = vi.fn()
    renderAfterStartupAppearance(
      () => {
        classNameAtRender = document.documentElement.className
      },
      {
        readSettings: () => settings('dark'),
        seedSettings,
        systemPrefersDark: () => false
      }
    )
    expect(classNameAtRender).toContain('dark')
    expect(classNameAtRender).not.toContain('light')
    expect(seedSettings).toHaveBeenCalledWith(expect.objectContaining({ theme: 'dark' }))
  })

  it('falls back to the system theme when the sync settings read throws', () => {
    document.documentElement.className = ''
    const seedSettings = vi.fn()
    let rendered = false
    expect(() =>
      renderAfterStartupAppearance(
        () => {
          rendered = true
        },
        {
          readSettings: () => {
            throw new Error('settings unavailable')
          },
          seedSettings,
          systemPrefersDark: () => true
        }
      )
    ).not.toThrow()
    expect(rendered).toBe(true)
    expect(seedSettings).not.toHaveBeenCalled()
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    expect(document.documentElement.classList.contains('light')).toBe(false)
  })
})
