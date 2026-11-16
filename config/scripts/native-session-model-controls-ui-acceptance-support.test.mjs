import { expect, test } from 'vitest'
import { validateNativeModelControlsObservation } from './native-session-model-controls-ui-acceptance-support.mjs'

const passing = {
  modelTriggers: ['模型：Agent Gateway Auto'],
  pageTextHasInheritance: false,
  menuVisible: true,
  menuOverflowsHorizontally: false,
  groupToggleCount: 1,
  groupToggleChangedRows: true
}

test('accepts one reported or explicitly unconfirmed model control', () => {
  expect(validateNativeModelControlsObservation(passing)).toEqual([])
  expect(
    validateNativeModelControlsObservation({
      ...passing,
      modelTriggers: ['模型：当前模型未确认'],
      groupToggleCount: 0,
      groupToggleChangedRows: false
    })
  ).toEqual([])
})

test('rejects inherited values, duplicates, overflow and inert group toggles', () => {
  const errors = validateNativeModelControlsObservation({
    ...passing,
    modelTriggers: ['Model: Inherit native settings', 'Model: Grok 4.7'],
    pageTextHasInheritance: true,
    menuOverflowsHorizontally: true,
    groupToggleChangedRows: false
  })
  expect(errors).toHaveLength(5)
})
