import { useCallback, useEffect, useState } from 'react'
import { translate } from '@/i18n/i18n'
import type {
  StudioWorkshopActivation,
  StudioWorkshopPreview
} from '../../../../shared/studio-workshop-template'
import { Badge } from '../ui/badge'
import { Button } from '../ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '../ui/dialog'

const MEDIA_TEMPLATE = { id: 'ai-media-operations', version: 1 }
const KIND_LABELS: Record<StudioWorkshopPreview['items'][number]['kind'], string> = {
  organization_root: '组织',
  department: '部门',
  role: '岗位',
  workflow: '工作流',
  routine: '例行（默认关闭）'
}
const OPERATION_LABELS: Record<StudioWorkshopPreview['items'][number]['operation'], string> = {
  create: '新建',
  reuse: '已有',
  preserve: '保留你的修改',
  publish: '发布'
}

/** Previews the AI media template and saves it only after the operator confirms. */
export function MediaWorkshopActivation(): React.JSX.Element | null {
  const [preview, setPreview] = useState<StudioWorkshopPreview | null>(null)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<StudioWorkshopActivation | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(async () => {
    try {
      setPreview(await window.api.studioWorkshops.preview({ templateRef: MEDIA_TEMPLATE }))
      setError(null)
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    }
  }, [])
  useEffect(() => {
    void load()
  }, [load])
  if (!preview) {
    return error ? <span className="text-xs text-destructive">{error}</span> : null
  }
  const activated = preview.items.some(
    (item) => item.kind === 'department' && item.operation !== 'create'
  )
  const vacant = preview.warnings.includes('studio_workshop_role_vacant')
  const activate = async (): Promise<void> => {
    setBusy(true)
    try {
      const next = await window.api.studioWorkshops.activate({
        templateRef: MEDIA_TEMPLATE,
        expectedDirectoryRevision: preview.expectedDirectoryRevision,
        expectedWorkflowVersion: preview.expectedWorkflowVersion
      })
      setResult(next)
      if (next.status === 'applied') {
        setOpen(false)
      }
      await load()
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      {activated ? (
        <Badge variant="outline">
          {translate('agentStudio.workshop.activated', '业务线已启用')}
          {vacant ? ` · ${translate('agentStudio.workshop.vacant', '有岗位空缺')}` : ''}
        </Badge>
      ) : (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          {translate('agentStudio.workshop.activate', '启用业务线模板')}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {translate('agentStudio.workshop.previewTitle', '启用"AI 自媒体运营"模板')}
            </DialogTitle>
            <DialogDescription>
              {translate(
                'agentStudio.workshop.previewDescription',
                '只保存组织、岗位、工作流和例行配置；不创建 Agent、不运行模型、不发布内容。'
              )}
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-1 text-sm">
            {preview.items.map((item) => (
              <li key={`${item.kind}:${item.id}`} className="flex justify-between gap-3">
                <span>
                  {translate(`agentStudio.workshop.kind.${item.kind}`, KIND_LABELS[item.kind])}
                  {' · '}
                  {item.title}
                </span>
                <span className="text-muted-foreground">
                  {translate(
                    `agentStudio.workshop.operation.${item.operation}`,
                    OPERATION_LABELS[item.operation]
                  )}
                </span>
              </li>
            ))}
          </ul>
          {result?.status === 'partial' || error ? (
            <p role="alert" className="text-sm text-destructive">
              {error ?? result?.errors.map((entry) => entry.code).join(', ')}
            </p>
          ) : null}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>
              {translate('agentStudio.workshop.cancel', '取消')}
            </Button>
            <Button disabled={busy} onClick={() => void activate()}>
              {translate('agentStudio.workshop.confirm', '确认启用')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
