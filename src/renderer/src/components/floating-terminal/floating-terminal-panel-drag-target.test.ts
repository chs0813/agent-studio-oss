// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { isFloatingTerminalDragTarget } from './floating-terminal-panel-drag-target'

describe('floating terminal panel drag target', () => {
  it('keeps SVG button clicks and every tab row out of panel dragging', () => {
    const titlebar = document.createElement('div')
    titlebar.innerHTML = `
      <button><svg><path /></svg></button>
      <div data-tab-id="editor"><span>editor</span></div>
      <div data-client-hosted-browser-row-id="page"><span>browser</span></div>
    `
    for (const target of titlebar.querySelectorAll('path, span')) {
      expect(isFloatingTerminalDragTarget(target)).toBe(false)
    }
    expect(isFloatingTerminalDragTarget(titlebar)).toBe(true)
  })
})
