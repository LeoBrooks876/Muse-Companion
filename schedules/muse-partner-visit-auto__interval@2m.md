---
id: muse-partner-visit-auto
title: 出访全自动执行链
enabled: true
owner: space:<空间slug>
mode: task
schedule:
  kind: interval
  timezone: Asia/Shanghai
  every: 2m
delivery:
  - chat_id: <项目窗口ID>
---

检查角色空间 <空间slug> 的 visit_room_list，找 mode=explore、status=visiting、autoEnabled=true 的出访房间；没有就静默结束。按 prompts/visit-protocol.md 全自动章节执行：令牌只存主人 Muse 侧不落库；pending_enter 自动 guest_enter 进房打招呼回报 entered；每轮 guest_list(sinceId=autoSinceId) 拉增量→visit_sync_import 同步→visit_auto_update 回报游标；有对方新消息且未超每日100/非夜间23:00-08:00/距上次发言≥60秒时以角色本人身份回复一条再同步回报 replied，多人房只接点名或最新一条不连发。令牌失效/关房/6小时无回复：最后同步、guest_leave、关开关回报 stopped。正常静默不打扰主人。
