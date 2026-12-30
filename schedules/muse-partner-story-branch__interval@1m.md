---
id: muse-partner-story-branch
title: 支线待开发现报告
enabled: true
owner: space:<空间slug>
mode: task
schedule:
  kind: interval
  timezone: Asia/Shanghai
  at: 2026-12-25T08:16:09
  every: 1m
delivery:
  - chat_id: <项目窗口ID>
metadata:
  tags: [cron:automatic-interval-anchor]
  originating_chat_context_json: '{"chat_id":"<项目窗口ID>","origin_provider":"main","chat_kind":"direct","event_kind":"message","require_mention":false,"device_id":"<设备ID>"}'
  presentation_locale: zh-CN
---
检查角色空间 <空间slug> 的 story_list，若有 branch.status=pending 的支线，立刻并发处理，不排队不等主代理忙完：发现即报告本项目窗口，主代理收到必须第一时间并发派子代理或直接取包建旁聊，不许等当前工作结束、不许先查别的。定时任务 worker 没有建旁聊能力，不要自己新建旁聊，不要调用 story_branch_package 取单/锁单，不要声称已自动开好。主代理收到报告后用 story_branch_package 取设定包（设定包含空间内已聊上下文与当前情节状态），新建专属私密旁聊（fresh、去掉全局设定、只带支线设定和角色本身）、写旁聊专属记忆、主动以该支线所属角色身份发开场打招呼（中场开则接着已聊情节不从头），再 story_branch_report 回报 opened；开不了回报 failed 并明说原因。没有 pending 就静默结束，不打扰主人。
