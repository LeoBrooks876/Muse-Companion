# 语音服务配置（五家可选）

> **API key 永不上传、永不入仓、永不入记忆、永不进日志与界面。** 只存保险库连接器，文档与代码只留占位符。
> Fish 只用免费模型 `s3-pro-free`；遇绑卡 / 付费 / 充值要求立即停止该步，保留文字回复。

## 1. 先检查再配置

1. 默认 12 条 **Edge 预置中文音色**自带静态 `.mp3` 样音，开箱免配置、0 后台任务秒播。
2. 如需接入 Fish Audio：先查连接器与保险库是否已有有效凭据，已有直接沿用。
3. 缺凭据才在开发者后台新建 Key（名称可用 `role-companion`），立即存入保险库并验证可读，再离开页面。
4. 缺邮箱、须本人验证或额外授权时，只提示这一项并保留进度。

## 2. Fish 免费模型核对

每次请求前核对请求头 `model` 必须完全等于 `s3-pro-free`：

- `POST https://api.fish.audio/v1/tts`
- 请求头：`Authorization: Bearer <Key>`、`Content-Type: application/json`、`model: s3-pro-free`
- 请求体：`{"text": "你好呀，今天过得怎么样？", "reference_id": "<当前声线ID>", "format": "mp3"}`

首次连通真调用一次并验证 HTTP 200 与音频可播；同 `(service, refId)` 已有缓存样音直接全空间复用，不二次消耗。

## 3. 五家服务与对话语音

- **edge-tts**（12 条预置静态样音）/ **Fish Audio**（免费模型 `s3-pro-free`，支持在线搜公开库）/ **Speechify** / **Inworld** / **Gemini**（默认 `gemini-2.5-flash-preview-tts`），各自使用对应密钥与分服务参数，互不串服务。
- 对话语音开关默认关，用户开启后先文字后附语音条；失败如实报错可重试，绝不假装已发。
