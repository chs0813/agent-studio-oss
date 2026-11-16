// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { hideProjectHome, showProjectHome, useProjectHomeRequested } from './project-home-request'

describe('project home request', () => {
  it('shows a project home until the person moves on', () => {
    const { result } = renderHook(() => useProjectHomeRequested('wt-1'))
    expect(result.current).toBe(false)
    act(() => showProjectHome('wt-1'))
    expect(result.current).toBe(true)
    act(() => hideProjectHome('wt-2'))
    expect(result.current).toBe(true)
    act(() => hideProjectHome('wt-1'))
    expect(result.current).toBe(false)
  })
})
