<div align="center">

# WebPoB（网页版 PoB）

**开源、免安装、在浏览器中查看、编辑与计算《流放之路 1 & 2》Path of Building 构筑。**

**简体中文** · [English](./README.md) · [在线应用（简体中文）](https://webpob.pages.dev/?lang=zh-CN) · [繁體中文入口](https://webpob.pages.dev/?lang=zh-TW) · [English App](https://webpob.pages.dev/?lang=en) · [Apache-2.0 License](./LICENSE)

</div>

<p align="center">
  <img src="./docs/images/webpob-poe2-diff-zh.jpg" alt="WebPoB PoE 2 中文天赋树与多套方案对比" width="100%" />
</p>

## 查看、导入与分享

WebPoB 在浏览器本地运行完整数值计算并保存构筑库，无需安装桌面客户端即可查看和编辑天赋树、装备、技能、友军/侍从、模拟做装、实战配置与计算来源分解。公开分享链接通过受限制的边缘代理导入，需要网络连接。

支持 PoB 导出码、XML，以及 `pobb.in`、`poe.ninja`、Pastebin、WeGame PoE 2 降临助手公开流派分享链接。可通过 URL 参数直接指定界面语言（`zh-CN`、`zh-TW` 或 `en`）：

```text
https://webpob.pages.dev/?lang=zh-CN&import=https://pobb.in/YOUR_BUILD_ID
https://webpob.pages.dev/?lang=zh-TW&import=https://poe.ninja/poe2/pob/YOUR_ID
https://webpob.pages.dev/?lang=en&import=https://poe.ninja/poe2/pob/YOUR_ID
https://webpob.pages.dev/?lang=zh-CN&import=https://www.wegame.com.cn/helper/poe2/#/share/YOUR_SHARE_CODE
```

PoE 1 国际服公开角色可在接口允许时直接拉取；同角色重新导入时会自动保留非当前「计划装备组」、备用天赋树方案及跨组换手共享装备。腾讯国服 PoE 1 可能需要登录后打开官方 JSON 接口，再通过零代理（Zero-Proxy）模式粘贴导入；代理不会转发浏览器登录凭据。PoE 2 国际服角色接口使用 OAuth；界面提供导出/JSON 导入指引，不会将 PoE 1 旧角色接口当作 PoE 2 API。

WeGame 和公开角色数据不提供每个持续技能在游戏中的开关状态，导入的已镶嵌持续技能默认启用。如果 PoE 2 可用精魂为负，请检查技能列表，关闭游戏中未开启的备用增益。

## 已实现能力

| 模块 | 当前行为 |
| --- | --- |
| 双游戏与简繁英三语 | PoE 1 与 PoE 2 共享静态数据契约并在 `poe1/`、`poe2/` 目录下物理隔离各自游戏机制；全面支持简体中文（`zh-CN`）、繁体中文（`zh-TW`）与英文（`en`）界面、天赋树、技能、底材、暗金、跨简繁英脚本装备复制粘贴归一化及 `?lang=` 参数覆盖。 |
| 天赋树与永恒珠宝查找 | Canvas 平移缩放与触屏手势、路径点选、节点收益热力图、升华树、多套方案与差异对比、PoE 1 星团子图及 PoE 2 武器组 I/II/III 天赋。内置双游戏 **永恒珠宝种子查找工作台**（全量种子扫描、最高秒伤/最高生存/指定词缀与散点图模式、天赋树大画布原生征服预览、PoE 2「不朽之恨」深渊与「英雄的悲歌」卡古兰游戏内视觉还原、实时「贡品」悬浮计数徽章与批量市集检索）。 |
| 版本化数据 | [manifest](./apps/web/public/data/manifest.json) 管理当前与历史天赋树并附带单文件 SHA-256 哈希；导入时按构筑指定版本加载，永久保留历史条目以兼容旧分享链接。 |
| 构筑编辑与特殊珠宝工坊 | 多装备/技能套装、三语装备文本粘贴、智能实战配置项筛选、构筑与装备对比、推荐辅助宝石与暗金升级排行，以及分游戏 **特殊珠宝工坊**（含 PoE 2「苍白王谕」全量 97 条亲和词缀与实时穿戴标签阶梯点亮预览、「不朽之恨」18 条渎灵小点赋予、时迭珠宝、从无到有、妄想症、信仰棱镜、庄严等交互配置）。 |
| PoE 2 做装模拟与智能淘装 | 内置 **PoE 2 模拟做装与稀有装备工作台**（支持常规词缀与双瓦尔腐化同词缀族互斥校验、最优 MDP / 重组器路径规划、蒙特卡洛试做模拟与官方公式宝典）。稀有词缀同部位检索、「智能淘装（加权）」与永恒珠宝市集直查同时支持国际服与腾讯国服（含 PoE 2 四类盾牌细分分类、最低符文结界过滤、Trade2 官方 250 复杂度上限自动分批及同物品弹窗配置记忆）。 |
| 计算引擎与友军面板 | 纯 TypeScript 攻防、资源保留与来源明细分解，通过热备用 Web Worker 异步秒算构筑与候选项；完整支持 PoE 2 `1.0` 第 III 武器组与插旗快照、符文结界有效血池，以及独立 **「友军」** 面板（伙伴、缚灵与骑士 **「召唤侍从」** 6 格专属装备、挂载技能近战/投射物分段切换、三维属性、充能球上限与在场光环联动）。可选词缀扫描覆盖信息描述文本识别情况，不代表每条效果均已参与数值结算。 |
| 本地状态与数据安全 | IndexedDB 本地构筑库、JSON 备份/恢复、URL 哈希分享、撤销/重做、零静默自动刷新（严格手动检测版本更新并先行落盘当前草稿），以及 Service Worker 静态与数据缓存。首次加载及未缓存的导入/资源仍需网络连接。 |

[架构说明](./docs/ARCHITECTURE.md) 介绍传输适配、数据加载、Worker 边界与计算限制。总览展示当前角色、主技能与装备，并提供本地官方宝石图标和统一来源检查器入口。参考对比在本次会话内保留不可变参考构筑，切换装备、技能、天赋和配置后仍可重新比较；参考不会替换当前构筑或撤销历史。桌面原有快捷键保持不变，移动端底部导航与更多菜单提供新增工作区入口。计算页展示 Worker 提供的词缀扫描证据、范围限制和待计算状态。参考与候选装备的数值对比要求双方具有匹配且已验证的游戏、天赋版本与数据上下文，并且指标为有限数值；缺失数据、回退天赋或启用未版本化 R2 永恒珠宝时仅保留结构对比。数值差异不可用时，适用的候选装备仍可编辑和保存。

## 上游差分验证与计算边界

引擎对照上游 [PathOfBuilding](https://github.com/PathOfBuildingCommunity/PathOfBuilding) 和 [PathOfBuilding-PoE2](https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2) 的选定 LuaJIT 黄金快照进行检查，同时配备全装备词缀目录与天赋树简繁英三语解析棘轮基线。快照位于 [fixtures/oracle](./fixtures/oracle)，基准定义位于 [scripts/oracle-diff/src/benchmarks.ts](./scripts/oracle-diff/src/benchmarks.ts)，[oracle.test.ts](./packages/calc/src/oracle.test.ts) 定义实际检查的字段和容差。常规离线测试（`pnpm test`）直接校验已保存快照；实时上游 LuaJIT 导出与重放校验通过 `pnpm test:live-lua` 按需执行。

这些基准和确定性机制测试验证两个游戏的选定场景，不保证所有构筑、补丁、技能交互和输出字段完全一致。解析识别率不是准确率，未识别的文本也不证明没有专用机制路径处理它。特殊交互应与桌面 PoB 对照；报告差异时请提供最小导出。

维护中的 [Ninja E2E 脚本](./scripts/verify-ninja-e2e.mjs) 与 [构筑体验 E2E 脚本](./scripts/verify-build-experience.mjs) 覆盖桌面（`1440×860`）与移动端（`390×844`）真实构筑和功能流程，检查三语本地化、控制台/页面错误和零横向溢出。当前测试规模以实际运行输出为准，不维护容易过时的手写总数。

## 仓库结构

| 路径 | 职责 |
| --- | --- |
| `packages/core` | 共享构筑、装备、技能、天赋、武器组、词缀和计算类型。 |
| `packages/data` | manifest 解析、多版本天赋注册与分阶段数据加载。 |
| `packages/i18n` | 简繁英三语（`en` / `zh-CN` / `zh-TW`）界面词典、语言覆盖层、词缀归一化与本地化。 |
| `packages/codec` | PoB 码/XML、分享链接解析、装备粘贴文本与角色导入（含 `poe2/` 专属模块）。 |
| `packages/calc` | 模块化装配、解析、攻防、召唤物/友军引擎与来源分解；`poe1/`、`poe2/` 物理隔离各自机制。 |
| `packages/craft` | PoE 2 做装词缀池与同族互斥引擎、最优 MDP / 重组器路径规划、蒙特卡洛试做模拟与官方公式宝典。 |
| `apps/web` | React/Vite/Tailwind 前端、Canvas 天赋树渲染、热备用 Web Worker、静态数据契约与 Pages Functions。 |
| `apps/cors-proxy` | 可选的独立导入代理 Worker；Web 应用仍有自己的生产 Pages Function 端点。 |
| `apps/feedback-quota-do` | 玩家反馈附件与诊断构筑上传限流配额 Cloudflare Durable Object Worker。 |
| `scripts` | 数据同步、上游 LuaJIT Oracle 工具、按游戏分流测试脚本、发布 CLI 与浏览器 E2E 验证工具。 |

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

分游戏与专项验证命令：

- `pnpm test:auto`（或 `pnpm test:poe1` / `pnpm test:poe2` / `pnpm test:poe1:full` / `pnpm test:poe2:full`）按改动范围运行对应游戏单测及跨游戏边界、零自动刷新 AST 守卫。
- `pnpm test:e2e:ninja:smoke:poe1` / `pnpm test:e2e:ninja:smoke:poe2` 与 `pnpm test:e2e:experience:poe1` / `pnpm test:e2e:experience:poe2` 运行单游戏浏览器功能冒烟与体验检查。
- `pnpm test:live-lua` 在修改 `scripts/sync-data`、`scripts/oracle-diff` 或生成新金标时运行实时上游 LuaJIT 子进程校验。上游数据与 Oracle 维护命令包括 `pnpm sync:data`、`pnpm sync:lua`、`pnpm oracle:generate`、`pnpm oracle:diff`。

## 发布与自托管

前端采用静态优先架构，受限制的导入及其他边缘服务使用 Cloudflare Pages Functions。仅部署静态文件的站点需要配置等效端点才能使用依赖网络的功能；应保留 Functions 目录、Service Worker 数据缓存策略和响应头。

遵循 [AGENTS.md](./AGENTS.md) 与维护者发布流程：通过类型检查、测试、构建和适用 E2E，完成公开 Git 身份与隐私检查，先部署 Staging，取得 **READY TO RELEASE**（`overallReady: true`）并记录结果，让维护者同时验证 Staging 与玩家向更新日志文案，之后才能提议或执行生产发布。

生产部署必须使用发布 CLI。它从 `apps/web` 执行部署，以包含 Pages Functions：

```bash
pnpm release:deploy -- --bump patch --notes "Concise public release notes" --auto-rollback
```

检查 smoke 结果和 [docs/DEPLOY_LOG.md](./docs/DEPLOY_LOG.md) 中的自动记录。使用 `pnpm release:status`、`pnpm release:smoke` 及文档规定的 `pnpm release:rollback` 流程验证与恢复。

## 贡献与协议

欢迎提交带最小 PoB 码或分享链接的问题、翻译改进和 PR，详见 [CONTRIBUTING.md](./CONTRIBUTING.md)。公开导出前请检查其中的个人账号与角色信息。

本项目采用 [Apache License 2.0](./LICENSE) 协议开源（衍生品保留署名要求、商标边界、上游 MIT 归属与 GGG 游戏素材版权声明详见 [NOTICE](./NOTICE)）。

感谢上游 Path of Building、游戏数据与本地化社区。
