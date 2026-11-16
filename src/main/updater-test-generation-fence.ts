/** Drops stale updater instances' calls and writes after the test resets. */
export function generationScopedUpdater<T extends object>(
  updater: T,
  currentGeneration: () => number
): T {
  const loadedGeneration = currentGeneration()
  return new Proxy(updater, {
    get(target, property) {
      const value = Reflect.get(target, property)
      if (loadedGeneration === currentGeneration() || typeof value !== 'function') {
        return value
      }
      return () => undefined
    },
    set(target, property, value) {
      return loadedGeneration === currentGeneration() ? Reflect.set(target, property, value) : true
    }
  })
}
