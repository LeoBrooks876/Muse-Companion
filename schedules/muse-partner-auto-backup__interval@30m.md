---
id: muse-partner-auto-backup
enabled: true
owner: space:<空间slug>
execution:
  kind: space_action
  slug: <空间slug>
  action: backup_auto_tick
  args: {}
mode: task
schedule:
  kind: interval
  timezone: Asia/Shanghai
  at: 2026-12-25T08:23:38
  every: 30m
metadata:
  tags: [cron:automatic-interval-anchor]
  originating_chat_context_json: '{"chat_id":"<陪伴旁聊ID>","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"<设备ID>"}'
  presentation_locale: zh-CN
---
Invoke the web artifact's published scheduled action and retain its run history.
