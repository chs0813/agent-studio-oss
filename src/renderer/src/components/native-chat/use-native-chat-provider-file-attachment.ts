import { useCallback, type Dispatch, type SetStateAction } from 'react'
import type {
  NativeSessionAttachment,
  NativeSessionAttachmentInput
} from '../../../../shared/native-session-attachments'
import { isNativeChatImageAttachmentPath } from './native-chat-image-paste'

type ProviderFile = Extract<NativeSessionAttachment, { kind: 'file' | 'directory' }>

export function useNativeChatProviderFileAttachment({
  useNativeProviderTransport,
  capability,
  attachResolvedPaths,
  setNotice,
  setProviderFiles,
  setPendingProviderFiles
}: {
  useNativeProviderTransport: boolean
  capability: NativeSessionAttachmentInput | null
  attachResolvedPaths(paths: string[], connectionId?: string | null): void
  setNotice: Dispatch<SetStateAction<string | null>>
  setProviderFiles: Dispatch<SetStateAction<ProviderFile[]>>
  setPendingProviderFiles: Dispatch<SetStateAction<number>>
}) {
  return useCallback(
    (paths: string[], connectionId?: string | null) => {
      if (!useNativeProviderTransport) {
        attachResolvedPaths(paths, connectionId)
        return
      }
      const images = paths.filter(isNativeChatImageAttachmentPath)
      const others = paths.filter((path) => !isNativeChatImageAttachmentPath(path))
      if (images.length > 0) {
        attachResolvedPaths(images, connectionId)
      }
      if (others.length === 0) {
        return
      }
      if (!capability || (capability.file === 'none' && capability.directory === 'none')) {
        setNotice('当前 Provider 不支持文件或文件夹。')
        return
      }
      setPendingProviderFiles((count) => count + others.length)
      void Promise.all(others.map((path) => window.api.nativeChat.describeAttachmentPath(path)))
        .then((descriptors) => {
          if (
            descriptors.some((item) => item.kind === 'image' || capability[item.kind] === 'none')
          ) {
            setNotice('当前 Provider 不支持所选文件或文件夹。')
            return
          }
          setProviderFiles((current) => [
            ...current,
            ...descriptors.filter(
              (item): item is Extract<NativeSessionAttachment, { kind: 'file' | 'directory' }> =>
                item.kind !== 'image'
            )
          ])
          setNotice(null)
        })
        .catch(() => setNotice('附件读取失败，请确认本机文件仍可访问。'))
        .finally(() => setPendingProviderFiles((count) => count - others.length))
    },
    [
      attachResolvedPaths,
      capability,
      setNotice,
      useNativeProviderTransport,
      setProviderFiles,
      setPendingProviderFiles
    ]
  )
}
