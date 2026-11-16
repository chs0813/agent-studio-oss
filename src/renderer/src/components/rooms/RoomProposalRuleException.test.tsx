// @vitest-environment happy-dom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import i18next from 'i18next'
import en from '../../i18n/locales/en.json'
import zh from '../../i18n/locales/zh.json'
import ja from '../../i18n/locales/ja.json'
import ko from '../../i18n/locales/ko.json'
import es from '../../i18n/locales/es.json'
import fr from '../../i18n/locales/fr.json'
import { RoomProposalRuleException } from './RoomProposalRuleException'
vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
afterEach(cleanup)
it.each([false, true])(
  'shows the frozen exception reason and user-only approval requirement (%s)',
  (userSpecified) => {
    render(
      <RoomProposalRuleException exception={{ reason: 'Original request reason', userSpecified }} />
    )
    expect(screen.getByText('Original request reason')).toBeTruthy()
    expect(
      screen.getByText(
        'Only the user can approve this exception; the chief cannot approve on their behalf.'
      )
    ).toBeTruthy()
    expect(
      screen.getByText(userSpecified ? 'Specified by the user' : 'Special circumstances')
    ).toBeTruthy()
  }
)
it.each([
  ['en', en],
  ['zh', zh],
  ['ja', ja],
  ['ko', ko],
  ['es', es],
  ['fr', fr]
] as const)(
  'resolves proposal exception labels in %s without a fallback',
  async (language, catalog) => {
    const instance = i18next.createInstance()
    await instance.init({
      lng: language,
      fallbackLng: false,
      resources: { [language]: { translation: catalog } }
    })
    for (const [name, value] of Object.entries(catalog.studio.proposalRuleException)) {
      expect(instance.t(`studio.proposalRuleException.${name}`)).toBe(value)
    }
  }
)
