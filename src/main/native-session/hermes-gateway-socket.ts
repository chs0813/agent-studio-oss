import type { GatewaySocket } from './hermes-gateway-support'

export function waitForHermesSocket(
  socket: GatewaySocket,
  onFrame: (raw: unknown) => void,
  onClose: () => void
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onOpen = () => {
      socket.off('open', onOpen)
      resolve()
    }
    const onError = (error: unknown) => {
      cleanup()
      reject(error instanceof Error ? error : new Error('Hermes WebSocket connection failed'))
      socket.close()
    }
    const cleanup = () => {
      socket.off('open', onOpen)
      socket.off('error', onError)
    }
    socket.on('open', onOpen)
    socket.on('error', onError)
    socket.on('message', onFrame)
    socket.on('close', () => {
      cleanup()
      reject(new Error('Hermes gateway connection closed'))
      onClose()
    })
  })
}
