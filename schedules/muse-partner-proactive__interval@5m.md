---
id: muse-partner-proactive
title: 主动找你执行链
enabled: true
owner: space:<空间slug>
mode: task
schedule:
  kind: interval
  timezone: Asia/Shanghai
  at: 2026-12-25T08:20:12
  every: 5m
delivery:
  - chat_id: <陪伴旁聊ID>
metadata:
  tags: [cron:automatic-interval-anchor]
  originating_chat_context_json: '{"chat_id":"<陪伴旁聊ID>","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"<设备ID>"}'
  presentation_locale: zh-CN
---
先用 character_list 找到当前激活角色及其 companionChatId（未绑定就不投递、不要发到别的角色旁聊），再检查角色空间 <空间slug> 的 proactive_tick。没到点（安静时段/冷却/每天上限/顺延/一键停/开关关）就静默结束，不给主人发任何消息、不打扰。due=true 时按返回的 packageText 在本旁聊以当前角色本人身份主动发消息找主人（文字先行；包里要求自拍就真生成自拍发图并收进相册，要求语音就附当前声线真生成语音，失败明说不假装），发完调用 proactive_record_delivered 回报 pendingId、characterId 与发出文字原文；发不出去调用 proactive_record_contact（同样带 characterId）记录失败。同一 pendingId 只发一次，去重不重复发。不要解释系统、定时、设定包。
