import { describe, expect, it } from 'vitest'
import { brandAgentStudioText } from './agent-studio-brand-text'

describe('brandAgentStudioText', () => {
  it('changes the inherited visible product name without rewriting domains or identifiers', () => {
    expect(brandAgentStudioText('Restart Orca and open Orca CLI')).toBe(
      'Restart Agent Studio and open Agent Studio CLI'
    )
    expect(brandAgentStudioText('https://share.onorca.dev ORCA_STUDIO_MODE')).toBe(
      'https://share.onorca.dev ORCA_STUDIO_MODE'
    )
  })
})
