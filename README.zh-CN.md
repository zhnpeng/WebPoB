<div align="center">

# WebPoB（网页版 PoB）

**开源、免安装、在浏览器中查看和编辑《流放之路 1 & 2》Path of Building 构筑。**

**简体中文** · [English](./README.md) · [在线应用](https://webpob.pages.dev/?lang=zh-CN) · [Apache-2.0 License](./LICENSE)

</div>

<p align="center">
  <img src="./docs/images/webpob-poe2-diff-zh.jpg" alt="WebPoB PoE 2 中文天赋树与多套方案对比" width="100%" />
</p>

## 查看、导入与分享

WebPoB 在浏览器中计算并保存本地构筑库，可查看天赋、装备、技能、配置和计算来源。公开分享链接通过受限制的边缘代理导入，需要网络连接。

支持 PoB 导出码、XML，以及 `pobb.in`、`poe.ninja`、Pastebin、WeGame PoE 2 降临助手公开流派分享链接。可以通过 URL 指定界面语言：

```text
https://webpob.pages.dev/?lang=zh-CN&import=https://pobb.in/YOUR_BUILD_ID
https://webpob.pages.dev/?lang=en&import=https://poe.ninja/poe2/pob/YOUR_ID
https://webpob.pages.dev/?lang=zh-CN&import=https://www.wegame.com.cn/helper/poe2/#/share/YOUR_SHARE_CODE
```

PoE 1 国际服公开角色可在接口允许时直接获取。腾讯国服 PoE 1 可能需要登录后打开官方 JSON 接口，再通过零代理（Zero-Proxy）模式粘贴导入；代理不会转发浏览器登录凭据。PoE 2 国际服角色接口使用 OAuth；界面提供导出/JSON 导入指引，不会将 PoE 1 旧角色接口当作 PoE 2 API。

WeGame 和公开角色数据不提供每个持续技能在游戏中的开关状态，导入的已镶嵌持续技能默认启用。如果 PoE 2 可用精魂为负，请检查技能列表，关闭游戏中未开启的备用增益。

## 已实现能力

| 模块 | 当前行为 |
| --- | --- |
| 双游戏与语言 | PoE 1、PoE 2 共享数据契约并隔离各自机制，支持英文和简体中文界面与数据本地化，提供可用的繁体中文覆盖层及 `?lang=` 参数。 |
| 天赋树 | Canvas 平移缩放、触摸操作、路径点选、升华树、多套方案与差异对比、珠宝工具、PoE 1 星团子图、PoE 2 武器组天赋。 |
| 版本化数据 | [manifest](./apps/web/public/data/manifest.json) 管理当前和历史天赋树，导入时请求构筑指定的版本；历史条目必须保留，保证旧分享可继续使用。 |
| 构筑编辑 | 装备/技能套装、中英文装备粘贴、配置、装备对比、稀有词缀与加权交易搜索、分游戏珠宝工坊。交易工具支持国际服与腾讯国服，包括腾讯 PoE 2。 |
| 计算 | 纯 TypeScript 攻防与来源分解，通过 Web Worker 异步计算构筑和候选项；可选词缀扫描覆盖信息描述识别情况，不证明每条效果都已参与数值计算。 |
| 本地状态 | IndexedDB 构筑库、JSON 备份/恢复、URL 哈希分享、撤销/重做、Service Worker 缓存已获取的应用与数据。首次加载、未缓存的导入和资源仍需要网络。 |

[架构说明](./docs/ARCHITECTURE.md) 介绍传输适配、数据加载、Worker 边界与计算限制。总览展示当前角色、主技能与装备，并提供本地官方宝石图标和统一来源检查器入口。参考对比在本次会话内保留不可变参考构筑，切换装备、技能、天赋和配置后仍可重新比较；参考不会替换当前构筑或撤销历史。桌面原有快捷键保持不变，移动端底部导航与更多菜单提供新增工作区入口。计算页展示 Worker 提供的词缀扫描证据、范围限制和待计算状态。参考与候选装备的数值对比要求双方具有匹配且已验证的游戏、天赋版本与数据上下文，并且指标为有限数值；缺失数据、回退天赋或启用未版本化 R2 永恒珠宝时仅保留结构对比。数值差异不可用时，适用的候选装备仍可编辑和保存。

## 上游差分验证与计算边界

引擎对照上游 [PathOfBuilding](https://github.com/PathOfBuildingCommunity/PathOfBuilding) 和 [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) 的选定 LuaJIT 黄金快照进行检查。快照位于 [fixtures/oracle](./fixtures/oracle)，基准定义位于 [scripts/oracle-diff/src/benchmarks.ts](./scripts/oracle-diff/src/benchmarks.ts)，[oracle.test.ts](./packages/calc/src/oracle.test.ts) 定义实际检查的字段和容差。普通测试读取已保存快照，重新生成上游真值是独立维护步骤。

这些基准和确定性机制测试验证两个游戏的选定场景，不保证所有构筑、补丁、技能交互和输出字段完全一致。解析识别率不是准确率，未识别的文本也不证明没有专用机制路径处理它。特殊交互应与桌面 PoB 对照；报告差异时请提供最小导出。

维护中的 [Ninja E2E 脚本](./scripts/verify-ninja-e2e.mjs) 覆盖桌面与移动端真实构筑和功能流程，检查本地化、控制台/页面错误和横向溢出。当前测试规模以实际运行输出为准，不维护容易过时的手写总数。

## 仓库结构

| 路径 | 职责 |
| --- | --- |
| `packages/core` | 共享构筑、装备、技能、天赋、词缀和计算类型。 |
| `packages/data` | manifest 解析、版本化天赋注册与分阶段数据加载。 |
| `packages/i18n` | 界面词典、语言覆盖层、词缀归一化与本地化。 |
| `packages/codec` | PoB 码/XML、分享解析、装备文本与角色导入。 |
| `packages/calc` | 模块化装配、解析、攻防和来源分解；`poe1/`、`poe2/` 隔离各自机制。 |
| `apps/web` | React/Vite 应用、异步 Worker、静态资源与 Pages Functions。 |
| `apps/cors-proxy` | 可选的独立导入代理 Worker；Web 应用仍有自己的生产 Pages Function 端点。 |
| `scripts` | 数据同步、上游 Oracle、发布 CLI 与验证工具。 |

## 本地开发

使用 Node.js 22+（浏览器 E2E 需要内置 WebSocket/fetch）以及 `package.json` 指定的 pnpm 版本。

```bash
pnpm install --frozen-lockfile
pnpm dev
pnpm typecheck
pnpm test
pnpm build
pnpm --filter @webpob/web preview --host 127.0.0.1 --port 4173
# 在另一终端运行，保持 preview 开启：
BASE_URL=http://127.0.0.1:4173 pnpm test:e2e:ninja
BASE_URL=http://127.0.0.1:4173 pnpm test:e2e:experience
```

Vite 开发与 preview 均在 SPA 回退前注册 `/api/proxy`，把 Node 请求/响应转换后委托给生产 [Pages Function](./apps/web/functions/api/proxy.ts)。缺少目标或目标不被允许时返回 JSON 错误；本地适配层不维护第二套代理白名单。两种模式还提供版本元数据和可选本地 Timeless LUT 路由。

永恒珠宝浏览器检查遇到本机回环预览的 R2 路由返回 404 时，会使用仓库内的固定 LUT 样例，并明确记录该模式。普通浏览不受影响。将 `WEBPOB_TIMELESS_R2_DIR` 指向完整分片目录后，检查会直接使用本地 R2 数据。远程环境始终要求真实 R2 响应，不会替换为样例。

可使用 `pnpm test:poe1`、`pnpm test:poe2` 和 `pnpm test:e2e:ninja -- --game poe1` / `--game poe2` 进行单游戏验证，集成验收必须运行完整未过滤套件。上游数据和 Oracle 维护命令包括 `pnpm sync:data`、`pnpm sync:lua`、`pnpm oracle:diff`；重新生成资源前请阅读相应工具。

## 发布与自托管

前端采用静态优先架构，受限制的导入及其他边缘服务使用 Cloudflare Pages Functions。仅部署静态文件的站点需要配置等效端点才能使用依赖网络的功能；应保留 Functions 目录、Service Worker 数据缓存策略和响应头。

遵循 [AGENTS.md](./AGENTS.md) 与维护者发布流程：通过类型检查、测试、构建和适用 E2E，完成公开 Git 身份与隐私检查，先部署 Staging，取得 **READY TO RELEASE**（`overallReady: true`）并记录结果，让维护者验证 Staging，之后才能提议或执行生产发布。

生产部署必须使用发布 CLI。它从 `apps/web` 执行部署，以包含 Pages Functions：

```bash
pnpm release:deploy -- --bump patch --notes "Concise public release notes" --auto-rollback
```

检查 smoke 结果和 [docs/DEPLOY_LOG.md](./docs/DEPLOY_LOG.md) 中的自动记录。使用 `pnpm release:status`、`pnpm release:smoke` 及文档规定的 `pnpm release:rollback` 流程验证与恢复。

## 贡献与协议

欢迎提交带最小 PoB 码或分享链接的问题、翻译改进和 PR，详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。公开导出前请检查其中的个人账号与角色信息。

本项目采用 [Apache License 2.0](./LICENSE) 协议开源（衍生品保留署名要求、商标边界、上游 MIT 归属与 GGG 游戏素材版权声明详见 [NOTICE](./NOTICE)）。

感谢上游 Path of Building、游戏数据与本地化社区。
