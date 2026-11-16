import { z } from 'zod'

export const easelContentSourceHashes = z
  .object({
    'assets.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'skills/card-design/scripts/card_audit.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'skills/data-report/scripts/report.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'shared/scripts/render_card.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'mindmap.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'skills/infographic/scripts/gif_chart.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'shared/scripts/output_paths.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'doc_convert.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'wordcount.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'news/rss_parser.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'news/fetch_news.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'news/daily_briefing.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'rss_digest.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'persona.py': z.string().regex(/^[a-f0-9]{64}$/),
    'profile_baseline.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'templates.py': z.string().regex(/^[a-f0-9]{64}$/),
    'calendar_ops.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
    'trends.py': z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional()
  })
  .strict()
