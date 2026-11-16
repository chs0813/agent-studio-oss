const INHERIT_COPY = /inherit native settings|继承(?:原|本)系统(?:设置|配置)/i

export function validateNativeModelControlsObservation(observation) {
  const errors = []
  if (observation.modelTriggers.length !== 1) {
    errors.push(`expected one visible model trigger, found ${observation.modelTriggers.length}`)
  }
  if (observation.modelTriggers.some((label) => INHERIT_COPY.test(label))) {
    errors.push('model trigger still presents inheritance as a model value')
  }
  if (observation.pageTextHasInheritance) {
    errors.push('visible native chat still contains inheritance model copy')
  }
  if (!observation.menuVisible) {
    errors.push('model menu did not open')
  }
  if (observation.menuOverflowsHorizontally) {
    errors.push('model menu requires horizontal scrolling')
  }
  if (observation.groupToggleCount > 0 && !observation.groupToggleChangedRows) {
    errors.push('model group toggle did not collapse its rows')
  }
  return errors
}
