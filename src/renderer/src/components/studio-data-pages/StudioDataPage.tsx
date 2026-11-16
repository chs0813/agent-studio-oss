import { StudioFilesPage } from './StudioFilesPage'
import { StudioToolsPage } from './StudioToolsPage'
import { StudioSubscriptionsPage } from './StudioSubscriptionsPage'
import { useTranslation } from 'react-i18next'
import type { StudioDataPageId } from '../../../../shared/studio-data-pages'
import type {
  StudioKnowledgeApproval,
  StudioKnowledgeProvider
} from '../../../../shared/studio-knowledge'
import { StudioKnowledgePage } from './StudioKnowledgePage'
export type StudioDataPageProps = {
  pageId: StudioDataPageId
  onRequestKnowledgeApproval?: StudioKnowledgeApproval
  knowledgeProvider?: StudioKnowledgeProvider
}
export function StudioDataPage({
  onRequestKnowledgeApproval,
  knowledgeProvider,
  pageId
}: StudioDataPageProps): React.JSX.Element {
  useTranslation()
  if (pageId === 'studio-files') {
    return <StudioFilesPage />
  }
  if (pageId === 'studio-tools') {
    return <StudioToolsPage />
  }
  if (pageId === 'studio-subscriptions') {
    return <StudioSubscriptionsPage />
  }
  return (
    <StudioKnowledgePage
      provider={knowledgeProvider}
      onRequestApproval={onRequestKnowledgeApproval}
    />
  )
}
