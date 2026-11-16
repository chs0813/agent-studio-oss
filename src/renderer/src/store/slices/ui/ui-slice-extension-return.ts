import type { UiViewHistory } from './ui-slice-contract-core'
import type { UISlice } from './ui-slice-contract'

type ExtensionState = Pick<
  UISlice,
  'activeView' | 'activeProjectExtension' | 'projectExtensionBeforePage'
>

/**
 * A full page (Settings, Tasks, …) replaces the Studio surface under it, which lives in
 * `activeProjectExtension` rather than in `activeView`. Opening the page clears the extension so
 * the page shows; this keeps what it cleared so closing the page returns to that surface, not to
 * the bare workspace terminal. Only an open from the workspace view records it: a page opened
 * from another page keeps what the first one recorded.
 */
export function rememberProjectExtension(
  state: ExtensionState
): Pick<UISlice, 'projectExtensionBeforePage'> {
  return {
    projectExtensionBeforePage:
      state.activeView === 'terminal'
        ? state.activeProjectExtension
        : state.projectExtensionBeforePage
  }
}

/** Return to the view before the page, and to the Studio surface if that view is the workspace. */
export function restoreProjectExtension(
  state: ExtensionState,
  previousView: UiViewHistory
): Pick<UISlice, 'activeView'> &
  Partial<Pick<UISlice, 'activeProjectExtension' | 'projectExtensionBeforePage'>> {
  return previousView === 'terminal'
    ? {
        activeView: previousView,
        activeProjectExtension: state.projectExtensionBeforePage,
        projectExtensionBeforePage: null
      }
    : { activeView: previousView }
}
