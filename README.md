<div align="center">

<img src="assets/banner.svg" alt="Muse Partner" width="100%">

**多角色大厅 · 此刻状态 · 衣橱商城与试衣间 · 36 套生活场景 · 声音秒听 · 剧情支线 · 跨空间多人出游**

完全可定制的多角色架构：支持从 41 张内置深度角色卡一键创建，也可从零定义专属角色与全局主人身份。

[![版本](https://img.shields.io/badge/版本-v2.0.23-b76e79)](CHANGELOG.md)
[![协议](https://img.shields.io/badge/License-MIT-b76e79)](LICENSE)
[![模块](https://img.shields.io/badge/模块-8%20大主导航%20%2B%20备份%20v4-b76e79)](#核心功能)
[![语音](https://img.shields.io/badge/语音-12%20预置秒听%20·%20五家可选-b76e79)](docs/指南/声音与备份说明.md)
[![出游](https://img.shields.io/badge/出游-跨空间直访%20·%20事件唤醒-b76e79)](docs/指南/跨空间出游玩法.md)

<p align="center">
  <a href="https://discord.gg/XyyVZTNTd"><img height="48" alt="Discord 交流群" src="https://img.shields.io/badge/Discord-加入交流群-5865F2?style=for-the-badge&logo=discord&logoColor=white"></a>
  &nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;&nbsp;
  <a href="https://t.me/jspbjl"><img height="48" alt="Telegram 交流群" src="https://img.shields.io/badge/Telegram-加入交流群-2CA5E0?style=for-the-badge&logo=telegram&logoColor=white"></a>
</p>

[⚡ 一句话安装](#-一句话安装) · [核心功能](#核心功能) · [专题指南](#专题指南) · [免责与法律声明](#免责与法律声明)

</div>

---

## ⚡ 一句话安装

复制下面这一句发给你的 Muse，即可完成拉取、装技能、建空间与定时任务配置：

> [!TIP]
> **复制这一句发给 Muse 👇**

```text
请帮我安装 Muse Partner 角色陪伴系统：仓库 https://github.com/LeoBrooks876/Muse-Companion ，先读 README.md 和 SKILL.md，安装 dist/skill.zip 技能包（含 prompts/），用 space/ 源码为我新建空间，新建空间的默认显示名必须为「角色陪伴系统」（不得自动起名为 Muse Partner 或写死具体角色名，我显式指定时从我）；用一张表单一次问完角色资料（名字、长相参考图、城市、性格、开关），主人身份卡在大厅填一次全局复用；自动创建并绑定专属陪伴旁聊「陪伴-<角色名>」再配四个定时（muse-partner-proactive 每5分钟、muse-partner-story-branch 每1分钟、muse-partner-auto-backup 每30分钟、muse-partner-visit-auto 每2分钟出访全自动，正文模板见 docs/开发/定时任务安装清单.md，主动和自动备份默认关）；首张参考图直接分析穿搭录入日常常服；语音可选默认关，12 条 Edge 预置样音开箱秒播（Fish 只用免费模型 s3-pro-free，API key 走安全输入、绝不写进仓库）；装完逐项自查并把空间发我验收，没接通的如实说明。
```

| 步骤 | Muse 执行内容 | 你只需要 |
| :--- | :--- | :--- |
| 1 | 拉取仓库，读 `README.md` + `SKILL.md`，安装 `dist/skill.zip` | 等待即可 |
| 2 | 发一张表单问完角色资料与偏好开关（主人身份卡全局填一次） | 填表（参考图单独发） |
| 3 | 基于 `space/` 创建空间，导入 41 张内置角色卡、场景、商城与预置样音 | 等待建完 |
| 4 | 自动绑定专属旁聊「陪伴-`<角色名>`」并配置四个定时任务（主动与自动备份默认关） | 想开哪个说一声 |
| 5 | 逐项自查功能、数据与缩略图，未接通项如实回报 | 打开空间验收 |

---

## 核心功能

全站遵循**单一真源**原则：当前穿着只归衣橱、当前声线只归声音、封面只归相册、此刻状态只归档案，改一处处处联动。主界面采用 **8 个高频主导航 + 顶栏齿轮备份**、3 套主题色与全局 Toast 反馈。

<table>
  <thead>
    <tr>
      <th align="left" width="18%">功能模块</th>
      <th align="left" width="66%">核心能力</th>
      <th align="left" width="16%">唯一真源</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td><strong>🏛️&nbsp;角色大厅</strong></td>
      <td>人物库（<strong>41 张真实姓名深度卡</strong>、风格筛选、搜索清除）、我的角色、主人身份（全局唯一身份卡，所有角色共用）</td>
      <td>角色与主人</td>
    </tr>
    <tr>
      <td><strong>👤&nbsp;档案</strong></td>
      <td>四段双栏：<strong>此刻</strong>（时区感知、位置/心情/穿着、出访状态）/ <strong>开关</strong>（含专属旁聊硬闸门）/ <strong>设定</strong> / <strong>记忆与参考</strong></td>
      <td>档案与开关</td>
    </tr>
    <tr>
      <td><strong>👗&nbsp;衣橱</strong></td>
      <td>我的衣橱（首张参考图自动挂日常常服）、<strong>服装商城 51 套常规款</strong>（四维匹配，支持自加商品扩展）、<strong>试衣间先试后留</strong>（草稿不进备份）</td>
      <td>当前穿着</td>
    </tr>
    <tr>
      <td><strong>📷&nbsp;相册</strong></td>
      <td>照片墙（最新在前、480px 缩略图）、视频播放、最爱、封面、全中文回收站与批量操作</td>
      <td>封面与最爱</td>
    </tr>
    <tr>
      <td><strong>🌆&nbsp;场景</strong></td>
      <td><strong>36 套场景库</strong>（地点+氛围/用途筛选：日常明快/暗调夜景/全身试衣镜，480px 略图、单套/一键收进）、收藏、当前地点、场景生图</td>
      <td>当前地点</td>
    </tr>
    <tr>
      <td><strong>📖&nbsp;故事</strong></td>
      <td>支线列表、一句话拟草稿、复制、<strong>双入口开启</strong>（空间内聊 / 专属私密旁聊）与中场带上下文转旁聊</td>
      <td>支线状态</td>
    </tr>
    <tr>
      <td><strong>🔊&nbsp;声音</strong></td>
      <td>全性别通用：<strong>12 条 Edge 预置样音开箱秒播</strong>、五家可选、全声线通用试听与永久共享缓存、中文风格筛选</td>
      <td>当前声线</td>
    </tr>
    <tr>
      <td><strong>🧭&nbsp;出游</strong></td>
      <td><strong>跨空间直访与多人互动</strong>：事件驱动自动唤醒东道主、实时观战台、迎客通行证、常去场所与自由主题同场</td>
      <td>出游通行证</td>
    </tr>
    <tr>
      <td><strong>💾&nbsp;备份</strong></td>
      <td>顶栏齿轮进入：<strong>Backup v4 图数分离增量</strong>（清单 + SHA-256 媒体库 + 引用计数 GC）、快照恢复、核对与 Google Drive</td>
      <td>备份记录</td>
    </tr>
  </tbody>
</table>

---

## 专题指南

| 文档 | 内容说明 |
| :--- | :--- |
| [跨空间出游玩法](docs/指南/跨空间出游玩法.md) | 新用户三步上手、事件驱动自动唤醒、双层安全锁与费用开关 |
| [声音与备份说明](docs/指南/声音与备份说明.md) | 五家语音服务、试听共享缓存、Backup v4 增量与四条定时任务 |
| [演进里程碑与常见问题](docs/指南/演进里程碑与常见问题.md) | 仓库目录结构、版本演进记录、待验证项与高频 FAQ |
| [定时任务安装清单](docs/开发/定时任务安装清单.md) | 四条定时任务 ID、模板与专属旁聊绑定规范 |
| [跨空间开放协议](prompts/visit-protocol.md) | 第三方空间接入与 `guest_*` / `venue_*` 协议说明，含访客房间秒回互动方法 |
| [页面截图 v2.0.14](docs/页面截图-v2.0.14/README.md) | 手机版全部 19 页整页截图（大厅/档案/衣橱/相册/场景/故事/声音/出游/备份/访客输码页） |
| [更新日志](CHANGELOG.md) | `v2.0.0` – `v2.0.23` 版本演进与开源发布记录 |

---

## 免责与法律声明

- **项目定位与合规使用**：本项目为面向个人学习、技术研究与自托管体验的 AI 角色陪伴系统工具框架，所有角色设定、对话交互与生成内容均由使用者自行创建和触发。使用者须严格遵守所在地法律法规及所接入平台的服务条款，**严禁用于任何违法违规、传播违法低俗内容、侵害他人合法权益、诈骗骚扰或涉及未成年人不当内容等用途**；系统内置角色卡与跨空间出游功能仅面向成年人角色设定。
- **素材与肖像版权**：仓库内附带的示例角色卡、空镜场景及演示资源仅用于功能展示与测试参考，禁止直接用于商业用途或冒充真实自然人。使用者自行导入的参考图、音频及人设文本，须由使用者自行确保拥有合法权利，并独立承担由此产生的肖像权、著作权及隐私合规责任。
- **第三方服务与费用**：本项目不提供、不内置、亦不代理任何大模型、生图、语音（Edge / Fish Audio / Speechify / Inworld / Gemini 等）或云存储服务。相关账号授权、API 凭证安全、调用配额与费用均由使用者自行管理与承担；**请勿将个人 API Key、私密记忆或聊天记录上传至任何公开仓库**。
- **按现状提供与免责**：本项目按「现状（AS IS）」提供，不附带任何明示或暗示的担保。作者及贡献者不对本项目的适用性、持续可用性，以及因使用、修改、分享空间权限或第三方接口变更/故障所导致的任何数据丢失、配额消耗、财产损失或其他直接/间接损失承担法律责任。
- **开源许可**：本项目源码基于 [MIT License](LICENSE) 开源；仓库内附带的示例角色卡、空镜场景及演示素材仅作展示参考，二次分发须保留原始版权与许可声明，并自行承担合规责任。如发现任何内容涉嫌侵权或存在合规争议，请通过下方交流群或仓库 Issue 联系维护者，核实后将第一时间处理。

---

<div align="center">

有问题来交流群：[Discord](https://discord.gg/XyyVZTNTd) · [Telegram](https://t.me/jspbjl)

</div>
