import type { NativeSessionAdapter } from '../../shared/native-session-adapter-types'

const DISPATCH_METHODS = new Set<PropertyKey>(['createSession', 'send', 'sendWithReceipt'])

/** Keep native getters/private fields on their owner; only new work checks availability. */
export function guardNativeSessionAdapterDispatch(
  adapter: NativeSessionAdapter,
  system: string,
  isEnabled: () => boolean
): NativeSessionAdapter {
  return new Proxy(adapter, {
    get(target, property) {
      const value: unknown = Reflect.get(target, property, target)
      if (typeof value !== 'function') {
        return value
      }
      if (DISPATCH_METHODS.has(property)) {
        return async (...args: unknown[]) => {
          if (!isEnabled()) {
            throw new Error(`native_session_adapter_disabled:${system}`)
          }
          return Reflect.apply(value, target, args)
        }
      }
      return value.bind(target)
    }
  })
}
