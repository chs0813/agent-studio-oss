import { z } from 'zod'
import {
  easelPlanningReadSchemas,
  easelPlanningWriteSchemas
} from '../../shared/media/easel-planning-requests'
import {
  easelCalendarUpcomingRequest,
  easelCalendarSeedRequest,
  easelCalendarImportRequest,
  easelCalendarRecordPublishRequest
} from '../../shared/media/easel-calendar-events'
import {
  easelPublishLogRecordRequest,
  easelPublishLogQueryRequest,
  easelPublishLogStatRequest
} from '../../shared/media/easel-publish-log'

const calendar = z.union([
  easelPlanningReadSchemas[0],
  easelPlanningReadSchemas[1],
  easelPlanningReadSchemas[2],
  easelPlanningReadSchemas[6],
  easelPlanningWriteSchemas[0],
  easelPlanningWriteSchemas[1],
  easelPlanningWriteSchemas[6],
  easelCalendarUpcomingRequest,
  easelCalendarSeedRequest,
  easelCalendarImportRequest,
  easelCalendarRecordPublishRequest
])
const publishLog = z.union([
  easelPublishLogRecordRequest,
  easelPublishLogQueryRequest,
  easelPublishLogStatRequest
])
export const easelCalendarNativeTool = {
  name: 'easel_calendar',
  description:
    'Original schedule and event calendar through the sole workspace schedule owner. Operations schedule.list/get/context/create/update/check/checks/upcoming/seedHolidays/importEvents/recordPublish. Read existing IDs before updates; events merge idempotently by title/date. Holiday seeding uses original lunar conversion, not guessed dates. recordPublish appends an already published fact and best-effort forwards to the existing publication log; requires sourceDescription. Check ok/skipped and publicationLog.status; a failed log does not undo calendar success. Retry the log only, never the calendar append. Preserves host EASEL_CALENDAR_AUTORECORD=0 and optional forwardLog=false. Draft plans and calendar events do not prove publication. No account authorization, scheduler process, public posting, external notification or caller/workspace override.',
  inputSchema: z.toJSONSchema(calendar)
}
export const easelPublishLogNativeTool = {
  name: 'easel_publish_log',
  description:
    'Original deterministic publish-log.record/query/stat in the same existing current or legacy dataset consumed by analysis. Preserve IDs/history, report original sample warnings; numeric IDs are original. since/until filter original timestamp wall dates; until includes the whole specified day without rewriting timestamps. Recording requires sourceDescription and an already published event from user report or verified evidence. A draft, plan, preflight success or test artifact is not a publication. Do not record when no existing publication is provided; query/stat can honestly be empty. No external publishing, account access, new calendar record or duplicate dataset. No caller/workspace override.',
  inputSchema: z.toJSONSchema(publishLog)
}
export const parseEaselCalendarNativeRequest = (value: unknown) => calendar.parse(value)
export const parseEaselPublishLogNativeRequest = (value: unknown) => publishLog.parse(value)
