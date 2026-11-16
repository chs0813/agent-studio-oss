import { describe, expect, it } from 'vitest'
import { mapAcpConfigOptions } from './acp-session-option-snapshot'

describe('native ACP option categories', () => {
  it.each(['model', 'thought_level'])(
    'recognizes native %s id with a provider-specific category',
    (id) => {
      const option = mapAcpConfigOptions([
        {
          id,
          name: id,
          type: 'select',
          category: 'provider-specific',
          currentValue: 'native-current',
          options: [{ value: 'native-current', name: 'Native current' }]
        }
      ])[0]
      expect(option?.category).toBe(id)
      expect(option?.id).toBe(id)
      expect(option?.kind).toMatchObject({ currentValue: 'native-current' })
    }
  )
})
