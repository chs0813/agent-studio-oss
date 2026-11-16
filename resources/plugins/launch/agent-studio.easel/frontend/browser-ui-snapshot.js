// Self-contained so the same validation can travel with the read-only browser export script.
export function validateBrowserUiSnapshot(value) {
  const fail = () => {
    throw new Error('浏览器快照格式无效；保留原数据并检查导出文件')
  }
  const object = (v, keys, required = []) => {
    if (
      !v ||
      typeof v !== 'object' ||
      Array.isArray(v) ||
      Object.keys(v).some((key) => !keys.includes(key)) ||
      required.some((key) => !Object.hasOwn(v, key))
    ) {
      fail()
    }
  }
  const text = (v) => {
    if (typeof v !== 'string') {
      fail()
    }
  }
  const number = (v) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) {
      fail()
    }
  }
  const optional = (v, key, check) => {
    if (Object.hasOwn(v, key)) {
      check(v[key])
    }
  }
  const boolean = (v) => {
    if (typeof v !== 'boolean') {
      fail()
    }
  }
  const nullableNumber = (v) => {
    if (v !== null) {
      number(v)
    }
  }
  const array = (v, check) => {
    if (!Array.isArray(v)) {
      fail()
    }
    v.forEach(check)
  }
  const platforms = [
    'xiaohongshu',
    'douyin',
    'kuaishou',
    'weixin-channels',
    'zhihu',
    'bilibili',
    'wechat-oa'
  ]
  const platform = (v) => {
    if (!platforms.includes(v)) {
      fail()
    }
  }
  const sessionKeys = ['easel_sessions', 'easel-sessions', 'postcraft_sessions']
  const activeKeys = ['easel_active_session', 'postcraft_active_session']
  const draftKeys = ['easel_publish_draft', 'postcraft_publish_draft']
  object(
    value,
    ['format', 'version', 'exportedAt', 'storage', 'tabSession'],
    ['format', 'version', 'exportedAt', 'storage']
  )
  if (value.format !== 'easel-browser-ui' || value.version !== 1) {
    fail()
  }
  text(value.exportedAt)
  if (!Number.isFinite(Date.parse(value.exportedAt))) {
    fail()
  }
  optional(value, 'tabSession', text)
  object(value.storage, [...sessionKeys, ...activeKeys, ...draftKeys, 'easel_analytics'])
  for (const key of activeKeys) {
    optional(value.storage, key, text)
  }
  for (const key of sessionKeys) {
    optional(value.storage, key, (sessions) =>
      array(sessions, (session) => {
        object(
          session,
          ['id', 'title', 'messages', 'persona', 'created', 'archived'],
          ['id', 'title', 'messages', 'created']
        )
        text(session.id)
        text(session.title)
        number(session.created)
        optional(session, 'persona', text)
        optional(session, 'archived', boolean)
        array(session.messages, (message) => {
          object(
            message,
            ['role', 'content', 'agentContent', 'attachments', 'thinking', 'activity'],
            ['role', 'content']
          )
          if (!['user', 'assistant'].includes(message.role)) {
            fail()
          }
          text(message.content)
          for (const field of ['agentContent', 'thinking', 'activity']) {
            optional(message, field, text)
          }
          optional(message, 'attachments', (attachments) =>
            array(attachments, (attachment) => {
              object(attachment, ['id', 'name', 'path'], ['id', 'name', 'path'])
              text(attachment.id)
              text(attachment.name)
              text(attachment.path)
            })
          )
        })
      })
    )
  }
  for (const key of draftKeys) {
    optional(value.storage, key, (draft) => {
      object(draft, ['title', 'body', 'tags', 'platforms', 'overrides'])
      for (const field of ['title', 'body', 'tags']) {
        optional(draft, field, text)
      }
      optional(draft, 'platforms', (items) => {
        array(items, platform)
        if (new Set(items).size !== items.length) {
          fail()
        }
      })
      optional(draft, 'overrides', (overrides) => {
        object(overrides, platforms)
        Object.values(overrides).forEach(text)
      })
    })
  }
  optional(value.storage, 'easel_analytics', (analytics) => {
    object(analytics, platforms)
    for (const observation of Object.values(analytics)) {
      if (observation === 'loading' || observation === 'error') {
        continue
      }
      object(observation, [
        'platform',
        'name',
        'nickname',
        'loggedIn',
        'followers',
        'likes',
        'following',
        'posts',
        'metrics',
        'notes',
        'growth',
        'fetched_at'
      ])
      for (const key of ['name', 'nickname']) {
        optional(observation, key, text)
      }
      optional(observation, 'platform', platform)
      optional(observation, 'loggedIn', boolean)
      for (const key of ['followers', 'likes', 'following', 'posts', 'fetched_at']) {
        optional(observation, key, nullableNumber)
      }
      optional(observation, 'metrics', (metrics) =>
        array(metrics, (metric) => {
          object(metric, ['label', 'value', 'vs'], ['label', 'value'])
          text(metric.label)
          text(metric.value)
          optional(metric, 'vs', text)
        })
      )
      optional(observation, 'notes', (notes) =>
        array(notes, (note) => {
          object(note, ['title', 'url', 'cover', 'stat'], ['title', 'url'])
          text(note.title)
          text(note.url)
          optional(note, 'cover', text)
          optional(note, 'stat', text)
        })
      )
      optional(observation, 'growth', (growth) => {
        object(growth, ['last', 'day', 'week', 'month', 'year'])
        for (const change of Object.values(growth)) {
          if (change === null) {
            continue
          }
          object(change, ['followers', 'likes', 'posts', 'since_days'])
          Object.values(change).forEach(nullableNumber)
        }
      })
    }
  })
  return value
}

export const easelBrowserUiExportScript = `(() => {
  const validate = ${validateBrowserUiSnapshot.toString()};
  const storage = Object.create(null);
  for (const key of ['easel_sessions', 'easel-sessions', 'postcraft_sessions', 'easel_active_session', 'postcraft_active_session', 'easel_publish_draft', 'postcraft_publish_draft', 'easel_analytics']) {
    const raw = localStorage.getItem(key);
    if (raw === null) { continue; }
    let value = key.endsWith('active_session') ? raw : JSON.parse(raw);
    if (['easel_sessions', 'easel-sessions', 'postcraft_sessions'].includes(key) && Array.isArray(value)) {
      value = value.map(({ sessionKey, pendingTurnId, ...history }) => history);
    }
    storage[key] = value;
  }
  const snapshot = { format: 'easel-browser-ui', version: 1, exportedAt: new Date().toISOString(), storage };
  const tabSession = sessionStorage.getItem('easel_tab_session');
  if (tabSession !== null) { snapshot.tabSession = tabSession; }
  validate(snapshot);
  const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: 'application/json' });
  if (blob.size > 16 * 1024 * 1024) { throw new Error('快照超过16 MiB；保留原数据，分批安排迁移'); }
  const url = URL.createObjectURL(blob);
  try {
    const link = document.createElement('a');
    link.href = url; link.download = 'easel-browser-ui.json'; link.click();
  } finally { setTimeout(() => URL.revokeObjectURL(url), 1000); }
  return snapshot;
})()`
