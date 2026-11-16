import { beforeEach } from 'vitest'

import { i18n } from '../../src/renderer/src/i18n/i18n'

// Keep component tests deterministic; a test that exercises another locale can
// still opt in explicitly after this reset runs.
beforeEach(async () => {
  await i18n.changeLanguage('en')
})
