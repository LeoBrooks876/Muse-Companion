# 空间源码

角色陪伴系统 `v2.0.22` 全栈源码：8 大主导航（角色大厅 / 档案 / 衣橱 / 相册 / 场景 / 故事 / 声音 / 出游）+ 顶栏齿轮备份 + 纯访客门户 `GuestPortal`，涵盖多角色隔离、服装商城与试衣间、36 套统一空镜、12 条预置静态样音、支线双入口、跨空间多人直访、主动找你与 Backup v4 图数分离增量。

- `client/`：前端（`App.tsx` 首屏 `AppGate` 分流、`GuestPortal.tsx` 访客页、`tabs/` 各页签组件、主题色与静态资源）
- `server/src/`：服务端按域拆模块（含 `visit-auth.ts` / `visit-guest.ts` / `visit-owner.ts`、`image-prompt.ts`、`privileged.ts`、`spacepath.ts` 与 12 条预置样音 `assets/voice-samples/`）
- `drizzle/`：数据库迁移 `0001`–`0016`（见 [drizzle/README.md](drizzle/README.md)，已执行的迁移不改）
- 不含：数据库、运行态图片/音频本体、构建产物 `dist/`、`node_modules`
- **API key 不入仓**：密钥只存保险库连接器，源码与文档只留占位符；私有实例数据只存数据库。

## 构建环境（宿主提供 SDK，仓库外不可独立构建）

`@hatch/space-sdk` 由 Muse 宿主提供，`package.json` 指向宿主路径 `file:/opt/hatch/skills/spaces/ts-runtime/dist/space-sdk.tgz`，无公开 registry 来源。因此：

- 完整 `bun run typecheck && bun run build` 须在 Muse 宿主环境执行；
- 仓库**不提交 `bun.lock`**，避免宿主生成的绝对路径锁文件影响复现与泄露本机路径；
- 依赖版本在 `package.json` 中固定，宿主安装时按此解析。
