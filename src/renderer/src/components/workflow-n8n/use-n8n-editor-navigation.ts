import { useState } from 'react'

export function useN8nEditorNavigation(
  baseUrl: string | undefined,
  openEditor: (url: string) => Promise<boolean>
) {
  const [navigationFailed, setNavigationFailed] = useState(false)
  const navigate = async (path: string) => {
    if (!baseUrl) {
      return
    }
    setNavigationFailed(false)
    try {
      if (!(await openEditor(`${baseUrl}${path}`))) {
        setNavigationFailed(true)
      }
    } catch {
      setNavigationFailed(true)
    }
  }
  return { navigate, navigationFailed, setNavigationFailed }
}
