import { afterEach, describe, expect, it } from 'vitest'
import { i18n, translate } from './i18n'

afterEach(async () => {
  await i18n.changeLanguage('en')
})

describe('Agent Studio product branding', () => {
  it('brands translated values and inline fallbacks without touching upstream domains', () => {
    expect(translate('test.productBrand', 'Restart Orca')).toBe('Restart Agent Studio')
    expect(translate('test.productDomain', 'https://share.onorca.dev')).toBe(
      'https://share.onorca.dev'
    )
  })
})
