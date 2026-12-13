# Path of Exile 2 模拟做装器（Crafting Simulator）深度调研与 WebPoB 集成方案

> [!IMPORTANT]
> **背景与定位**：面向 Grinding Gear Games **《流放之路 2》（Path of Exile 2）1.0 正式版**，本报告系统梳理三个核心问题：
> 1. **官方取证边界**：通货效果、装备词缀池、生成权重与概率在 GGG 官方文档 / 官方客户端 / 官方 API 中究竟有哪些可直接取证，哪些属于服务端黑盒？1.0 发布后如何第一时间完成权威同步？
> 2. **竞品拆解与差异化**：参考站点（`poe2ggg.com` 全新做装模拟器）及 `Craft of Exile` 实现了哪些机制？集成到 `WebPoB` 后如何发挥**实时 BD 伤害/生存收益计算（ΔDPS / ΔEHP）**的独家壁垒？
> 3. **工程落地与双游戏域隔离**：`WebPoB` 与外部数据同步管线（external data sync pipeline）如何协作补齐关键字段，并在单仓库双游戏架构下通过物理目录隔离（`poe1/` vs `poe2/`）安全落地且零侵入 PoE 1 主链路？

---

## 一、官方取证可行性核查与 PoE 2 1.0 应对策略

针对**“通货效果、概率、装备词缀在官方文档中是否有，最好通过官方取证”**这一核心诉求，我们对 GGG 官方开发者文档（`developer.pathofexile.com`）、官方客户端数据包（`Content.ggpk` `.datc64`）、官方市集静态 API（国际服 / 腾讯国服 / 热酷台服 `/api/trade2/data/*`）以及上游 `RePoE-poe2` / `PathOfBuilding-PoE2` 进行了逐项实测核查。

### 1.1 官方数据源真实边界矩阵

| 数据维度 | 官方公开 Web 文档 / API | 官方客户端解包 (`Content.ggpk` `.datc64`) | 官方市集静态 API (`/api/trade2/data/*`) | 结论与取证定级 |
| :--- | :--- | :--- | :--- | :--- |
| **1. 通货 / 预兆 / 催化剂 / 溶剂规则效果** | Patch Notes 有文字说明；`developer.pathofexile.com` **无**结构化接口 | **100% 官方内置**：`CurrencyItems` / `BaseItemTypes` 含精确描述与等级阈值（如高阶通货最低词缀等级 `44`/`35`、完美通货 `70`/`50`、远古骸骨 `40`） | `/api/trade2/data/items` 与 `static` 含**官方英/简/繁标准名称与图标** | **100% 官方取证**（客户端表 + 官方市集 API + 1.0 Patch Notes） |
| **2. 精髓与特殊镶嵌物确定性产出** | 无公开接口 | **100% 官方内置**：`Essences.datc64`（PoB2 `Essence.lua`）精确列出每个精髓在每个部位必出的 `ModId`；`ModRunes.lua` 含全部符文/核心/神像效果 | `/api/trade2/data/stats` 含 `rune` 与 `crafted` 官方三语词缀模板 | **100% 官方取证**（零猜测） |
| **3. 装备底材属性、分类与 `Tags`** | 无公开接口（GGG 官方文档明确声明仅直接导出天赋树 JSON） | **100% 官方内置**：`BaseItemTypes` / `ArmourTypes` / `WeaponTypes` 含基础攻防、孔数上限、属性需求及**精确底材标签**（如 `str_armour`、`wand`、`trap_tool`） | `/api/trade2/data/items` 含武器、护甲、配饰、珠宝、药剂官方三语译名 | **100% 官方取证**（1.0 新底材首日即可从客户端解包） |
| **4. 装备词缀池、T 阶、需求 `ilvl`、互斥组 `Group`、数值范围、可否生成 (`0/1`)** | 无公开接口 | **100% 官方内置**：`Mods.datc64` 含前后缀类型、需求等级 `Level`、互斥族 `ModFamily`、数值范围 `(min-max)`、`ModTags`、动态 `AddsTags` 及底材生成资格开关 | `/api/trade2/data/stats` 含 `explicit`、`implicit`、`fractured`、`desecrated` 官方三语模板与哈希 | **100% 官方取证**（词缀结构与可生成边界完全由官方客户端决定） |
| **5. 词缀具体生成整数权重与精确出货概率 (`SpawnWeight`)** | **官方从不公布** | **⚠️ 客户端已被官方脱敏为布尔值 `0` 或 `1`！**（实测 `RePoE-poe2` 与上游 `PoB2` 词缀表，`weightVal` 仅有 `0` 和 `1`） | **无权重字段** | **唯一服务端黑盒**（需采用“游戏内官方合成器成功率反演 + 市集底价大样本校准”） |

> [!WARNING]
> **关键技术发现（PoE 2 与 PoE 1 的重大差异）**：
> 在《流放之路 1》中，客户端 `Mods.dat` 直接明文存储 `1000 / 500 / 250` 权重；但在 **《流放之路 2》** 中，GGG 将真实整数生成权重移至纯服务端，客户端 `.datc64` 仅保留 **`0`（不可生成）和 `1`（可生成）**。
> 若直接使用客户端原始 `1/0` 计算概率，会导致 `+3 所有法术技能等级`（真实权重约 `100`）与 `+力量`（真实权重 `1000`）被当成等概率（相差 10 倍）！

### 1.2 业界如何对“服务端权重”进行半官方取证？

目前 `PoE2DB`、`Craft of Exile` 与 `poe2ggg.com` 均采用社区数理团队（*Prohibited Library / Krakenbul*）建立的两套取证法：
1. **游戏内远征合成器（Recombinator）官方成功率反演法（主力装备部位）**：
   - 将两件已知词缀的装备放入游戏内远征合成器时，**游戏客户端界面显示的合成成功百分比是由 GGG 服务端根据真实词缀权重计算后返回的官方数值**。
   - 通过控制变量测试不同词缀组合并记录官方界面显示的成功率，可数学精确反推出服务端真实权重梯度（如 `1000`、`800`、`500`、`400`、`300`、`250`、`125`、`100`）。
2. **官方市集 API（`/api/trade2/search`）未筛选底价样本统计法（不可合成部位）**：
   - 针对珠宝、护符（Charm）、碑牌、药剂等无法放入合成器的物品，采样官方市集大量底价未加工掉落物，匹配词缀阶级频率并进行跨底材归一化。

### 1.3 面向 PoE 2 1.0 的双轨数据架构

由于 1.0 正式版带来了大量新底材（含剑/斧/匕首/爪/链锤/陷阱等新武器系与超凡义肢）、重做词缀及新通货规则，数据层采用**“官方硬结构 + 独立权重覆盖层”**解耦设计：

```mermaid
flowchart LR
  subgraph Official["100% 官方零延迟数据源 (1.0 自动同步)"]
    GGPK["PoE 2 1.0 客户端 .datc64\n(上游 PoB2 / RePoE-poe2 解包)"]
    TradeAPI["官方市集静态 API\n(国际服 / 国服 CN / 台服 TW)"]
    PatchNotes["GGG 1.0 官方更新公告\n(通货 / 预兆 / 制作机制规则)"]
  end

  subgraph Overlay["独立权重校准层 (热更新)"]
    Weights["overrides/poe2-mod-weights.json\n(合成器官方成功率反演 + PoE2DB 核验)"]
  end

  GGPK --> Pipeline["External Data Sync Pipeline\n编译与哈希签名"]
  TradeAPI --> Pipeline
  PatchNotes --> Rules["packages/craft\n确定性规则引擎"]
  Weights --> Pipeline
  Pipeline --> Contract["apps/web/public/data/\npoe2-bases + poe2-item-mods + poe2-craft-meta"]
```

- **1.0 数据契约同步**：通过外部数据同步管线（external data sync pipeline）解包上游 PoB2 1.0 数据 + 拉取官方市集三语 API，**所有新底材、新词缀池、T 阶、需求等级、通货与精髓映射 100% 官方精确就绪**。
- **权重置信度透明标注**：对于已有实测权重的词缀标记 `recomb_verified`；对于 1.0 全新词缀在实测反演表产出前的窗口期，默认按基准权重计算并在词缀旁透明标注 **`待校准（Baseline）`**，校准表更新后仅需替换静态 JSON 即可无感热升级。

---

## 二、参考站点（`poe2ggg.com`）拆解与 WebPoB 差异化优势

### 2.1 `poe2ggg.com/modules/crafting_simulator/new_craft/` 核心功能全景

通过对参考站点前端结构、国际化字典与运行时规则表的完整拆解，其功能由四大模块组成：

1. **交互式做装工作台（模拟模式 Process Mode）**：
   - **底材初始化**：按部位/属性系筛选底材，设置物品等级（`ilvl`）、初始稀有度、自定义前后缀上限与孔数上限，或直接 **`Ctrl+V` 粘贴游戏内装备文本**识别；支持免消耗预设“初始分裂（Fractured）词缀”与“初始深渊（Desecrated）词缀”。
   - **通货与预兆联动操作**：左侧选材料 + 激活兼容预兆（自动置灰互斥或不兼容组合并给出原因提示），点击装备执行做装，支持完整上一步/下一步历史回放与**通货消耗统计**。
2. **动态词缀百科与实时概率面板（Modifier Catalog）**：
   - 按 **普通 / 深渊 / 高级精髓 / 完美精髓与合金 / 瓦尔污染** 等分池展示当前底材可用词缀。
   - 根据当前装备已有词缀（互斥 `Family` 过滤）、剩余前后缀空位、当前激活的预兆与催化剂品质，**实时重算每个词缀族（母概率）及各 T 阶（子概率）的命中率**。
3. **智能做装推荐（Smart Craft / MDP Route Solver）**：
   - 用户勾选 1～N 条目标词缀（指定可接受 T 阶，或直接粘贴成品装备反推目标）。
   - 自动比对多类策略并给出单步概率、期望次数与期望造价（P50/P90 分布与采购清单）：**常规路线**、**市集预分裂起手**、**抗性溶剂保阶捷径**、**精髓/深渊无损循环**。
4. **自动做装脚本与批量模拟（Auto Craft / Script Mode）**：
   - 支持将手动做装历史转化为状态机脚本与大样本蒙特卡洛模拟，统计良品率、底材损耗、期望总成本与成品对比。

### 2.2 `WebPoB` 集成后的核心降维优势（竞品完全缺失的能力）

无论是 `poe2ggg.com` 还是 `Craft of Exile`，本质都是**脱离角色 BD 上下文的“孤立词缀模拟器”**——它们只能告诉玩家“出 T1 暴击伤的概率是 1.2%”，却无法回答**“这件做出来的半成品穿在我当前角色身上到底提升多少总 DPS 和一击线？”**

集成进 `WebPoB` 后，可直接复用现成的 `@webpob/calc` Web Worker 引擎：
- **一键提取当前配装做装**：在装备页任意槽位点击 **「送入模拟做装台」** 或稀有工作台 **「通货模拟做装台 →」**，直接克隆当前角色身上的装备（或同部位空白高物等底材）开始洗练。
- **每点一次通货实时显示角色收益差值**：每次使用崇高石/混沌石/精髓/渎灵揭露后，装备卡片旁直接通过后台 Worker 展示相对当前已穿戴装备的 **`ΔFull DPS (%)`、`ΔEHP (%)`、`Δ生命/护盾/精魂`**。
- **灵魂之井“三选一揭露”BD 收益辅助**：当深渊渎灵弹出 3 条候选词缀时，通过 `calculateBatchInWorker` 在每个候选项上并排显示 **`DPS% / ΔEHP`**，彻底解决玩家“三选一不知道选哪条收益最高”的痛点。
- **实时跟练领航 + 一键穿戴**：智能路线求解器可直接将最优策略载入做装工作台开启逐步跟练，满意成品可一键 **「穿戴到当前配装 / 存入装备库 / 复制 PoB2 文本」**。

---

## 三、流放之路 2 核心做装规则与状态机梳理

PoE 2 的做装体系与 PoE 1 截然不同（移除了改造石/重铸石洗蓝装循环，混沌石改为“删一加一”，新增三阶通货等级下限、预兆正交组合、精髓确定性词缀、深渊渎灵三选一揭露、抗性溶剂与特殊神像）。核心引擎需精确实现以下规则：

### 3.1 基础与多阶通货规则（含最低词缀等级截断）

| 通货系列 | 普通阶 (`minLevel = 0`) | 高阶 Greater | 完美阶 Perfect | 状态机行为与约束 |
| :--- | :--- | :--- | :--- | :--- |
| **蜕变石 (Transmutation)** | 普通蜕变石 (`0`) | 高阶蜕变石 (**`lv >= 44`**) | 完美蜕变石 (**`lv >= 70`**) | 普通物品 → 魔法物品，随机添加 1 条词缀 |
| **增幅石 (Augmentation)** | 普通增幅石 (`0`) | 高阶增幅石 (**`lv >= 44`**) | 完美增幅石 (**`lv >= 70`**) | 魔法物品（且有空余前/后缀位）→ 随机添加 1 条词缀（魔法上限默认 1前1后） |
| **富豪石 (Regal)** | 普通富豪石 (`0`) | 高阶富豪石 (**`lv >= 35`**) | 完美富豪石 (**`lv >= 50`**) | 魔法物品 → 稀有物品，保留原有词缀并随机添加 1 条新词缀 |
| **崇高石 (Exalted)** | 普通崇高石 (`0`) | 高阶崇高石 (**`lv >= 35`**) | 完美崇高石 (**`lv >= 50`**) | 稀有物品（有空余词缀位）→ 随机添加 1 条新词缀（稀有上限默认 3前3后） |
| **混沌石 (Chaos)** | 普通混沌石 (`0`) | 高阶混沌石 (**`lv >= 35`**) | 完美混沌石 (**`lv >= 50`**) | **PoE 2 专属规则**：稀有物品随机**移除 1 条非分裂词缀**，再随机**添加 1 条新词缀** |
| **点金 / 剥离 / 神圣 / 破裂** | 点金石 / 剥离石 / 神圣石 / 破裂石 | — | — | 点金：白装→4词缀黄装；剥离：移除1条非分裂词缀；神圣：同阶内重Roll数值；**破裂石 (Fracturing Orb)**：至少 **4 条词缀**的未分裂稀有物品，随机永久锁定 1 条词缀 |

### 3.2 精髓、深渊渎灵、溶剂、催化剂与特殊镶嵌物

1. **精髓体系（Essences）**：
   - **次级 / 普通 / 高级精髓（Lesser / Normal / Greater）**：作用于**魔法物品**，升级为稀有物品并**必定添加对应部位的指定词缀**（若装备已有同 `Group` 词缀则冲突禁点）。
   - **完美精髓 / 腐化精髓（Perfect / Corrupted Essence）与远征合金（Alloys）**：作用于**稀有物品**，随机**移除 1 条非分裂词缀**（可受左旋/右旋结晶预兆定向控制移除前或后缀），并必定添加对应的专属/工艺词缀（受工艺词缀数量上限约束，默认 1 条）。
2. **深渊渎灵与灵魂之井揭露（Abyssal Desecration & Reveal）**：
   - 部位专属骸骨：颚骨（武器）、肋骨（护甲）、锁骨（饰品；异变锁骨额外解锁裂隙异界池）、颅骨（珠宝）；其中**远古骸骨（Ancient）限制 `minLevel = 40`**，啃噬骸骨限制低阶。
   - **两阶段状态机**：第一步在有空位的装备上打入 `未揭露的深渊前/后缀`（每件装备上限 1 条渎灵词缀）；第二步点击**揭露（Reveal）**，按权重无放回抽取 **3 个不同词缀族选项**供玩家三选一（激活**深渊回响预兆**可重抽一次）。
3. **预兆正交叠加机制（Omens `exclusiveGroup`）**：
   - 预兆按互斥组管理，**不同互斥组的预兆可同时激活叠加**！例如：对戒指打崇高石时，可同时激活 **左旋崇高之兆**（`exalt-side`：只加前缀）+ **强效崇高之兆**（`exalt-count`：一次加 2 条）+ **催化崇高之兆**（`exalt-weighting`：消耗戒指催化剂品质，每 **1% 品质使匹配 Tag 词缀权重提高 10%**）。
   - 其余关键预兆：**削切之兆（Whittling）**（混沌石必删当前最低 `lv` 词缀，可与左/右旋消抹叠加）、**光明之兆（Light）**（剥离石只删渎灵词缀）、**左/右旋死灵术之兆**（渎灵只出前/后缀）、**黑血/主宰/封君之兆**（武器/饰品渎灵必出古加尔/乌拉曼/阿曼娜姆词缀）。*(注：历史移除掉落的“同质化崇高/加冕预兆”作为可选「标准服遗产模式」开关提供。)*
4. **抗性溶剂（Fluxes）与特殊镶嵌物（Runes / Idols）**：
   - **烈焰/冰冷/雷鸣/虚空溶剂**：将装备上非基底的元素抗性词缀**保留原有 T 阶**直接转换为目标元素或混沌抗性并重 Roll 同阶数值。
   - **特殊镶嵌物对做装上限与词缀池的改变**：支持工艺上限与前后缀上限扩展机制及特殊神像池扩展。

---

## 四、`WebPoB` 现有资产盘点与关键数据缺口治理

### 4.1 可直接复用的核心资产

- **词缀与精髓静态库**：[poe2-item-mods.json](../apps/web/public/data/poe2-item-mods.json) 及懒加载器 [itemMods.ts](../packages/data/src/itemMods.ts)（涵盖 `item`/`corrupted`/`desecrated`/`jewel`/`flask`/`charm`/`essence`/`alloy`/`limb` 池、`lv`、`g` 互斥族、`wk` 有序权重表、`at` 动态标签及三语模板）。
- **底材、镶嵌物与做装规则元数据**：[poe2-bases.json](../apps/web/public/data/poe2-bases.json)、[poe2-runes.json](../apps/web/public/data/poe2-runes.json) 与 [poe2-craft-meta.json](../apps/web/public/data/poe2-craft-meta.json)。
- **物品编解码与动态本地属性计算**：[itemParser.ts](../packages/codec/src/itemParser.ts)（支持游戏内 `Ctrl+C` 三语粘贴、保留 `{fractured}` / `{desecrated}` / `Item Level` 与 PoB2 XML 导出）及 [localItem.ts](../packages/calc/src/localItem.ts)。
- **后台 Worker 实时 BD 差值预览与既有工作台**：[RareWorkbenchPanel.tsx](../apps/web/src/components/RareWorkbenchPanel.tsx)、[ItemCompareModal.tsx](../apps/web/src/components/ItemCompareModal.tsx) 与 [rareWorkbench.ts](../apps/web/src/utils/rareWorkbench.ts) 已跑通 `calculateBuildInWorker` 实时 `ΔDPS / ΔEHP` 链路。

### 4.2 补齐的 5 项核心数据与解析契约

> [!CAUTION]
> **第 2 项（有序 `0` 权重排除标签）是关键正确性防线**：上游 `ModItem.lua` 中大量词缀使用“先匹配 `0` 权重排除标签、再匹配 `1` 权重通配标签”的顺序逻辑。必须严格保留前置 `0` 权重排除项并按**首个命中标签生效（First-Match-Wins）**判定生成资格，否则会导致纯力量胸甲洗出百分比能量护盾、手套鞋子洗出胸甲专属词缀或属性系词缀串池。

1. **契约 1 — `poe2-bases.json` 完整富化**：补齐底材 `tags`/`tg`、`itemClass`/`c`、`subType`/`st`、`req`/`rq`、`socketLimit`/`sk` 及可做装药剂/陷阱/超凡义肢底材。
2. **契约 2 — `poe2-item-mods.json` 保留有序 `wk: [tag, weight][]`**：在首个正权重之前完整保留 `0` 权重排除标签，供 `@webpob/craft` 执行精确 First-Match-Wins 匹配。
3. **契约 3 — 动态附加标签 `at`（`addsTags`）与远征合金 `alloy` / 超凡义肢 `limb` 词缀**：支持词缀落地后动态注入互斥标签（如 `no_cold_spell_mods`），阻止后续崇高石掷出互斥词缀。
4. **契约 4 — 服务端权重覆盖层与通货/预兆三语元数据（`poe2-craft-meta.json`）**：集成社区合成器反演权重（带 `recomb_verified` / `unverified_1_0` 置信度标记）与完整三语通货、预兆、骸骨、催化剂、溶剂规则表。
5. **契约 5 — `parseItemText` 无损保留 `{fractured}` / `{desecrated}` / `Item Level`**：配合 [normalizer.ts](../packages/i18n/src/normalizer.ts) 实现游戏内 `Ctrl+C` 半成品无缝还原。

---

## 五、`WebPoB` 集成架构与分期演进路线

### 5.1 模块边界与零首屏负担设计

```mermaid
flowchart TB
  subgraph Data["apps/web/public/data/ (按需懒加载 + SW Hash 缓存)"]
    Bases["poe2-bases.json\n(+tags, itemClass, subType, req, sockets)"]
    ItemMods["poe2-item-mods.json\n(+ordered weights, addsTags, alloys, limbs)"]
    CraftMeta["poe2-craft-meta.json\n(通货/预兆/骸骨/溶剂规则 + 权重覆盖层)"]
  end

  subgraph Packages["Monorepo 纯 TypeScript 核心包"]
    CraftPkg["packages/craft (纯逻辑做装引擎)\n• 确定性 RNG 与词缀池过滤器\n• 通货/预兆/精髓/渎灵/溶剂状态机\n• 实时概率计算器 & MDP 路线求解器\n• CraftingItem <-> Core Item 双向转换"]
    CalcPkg["packages/calc (现有 Worker)\n• resolveItemEffectiveStats 本地攻防\n• calculateBuildInWorker 实时 ΔDPS/ΔEHP\n• calculateBatchInWorker 三选一批量收益"]
    CodecPkg["packages/codec & i18n\n• Ctrl+C 半成品分裂/渎灵识别\n• en / zh-CN / zh-TW 三语零英文残留渲染"]
  end

  subgraph WebUI["apps/web/src/components/poe2/ (PoE 2 域隔离 UI)"]
    NavEntry["PoE 2 专属顶栏『模拟做装 (Craft)』标签页\n• CraftingSimulatorTab.tsx\n• CraftingReferenceModal.tsx\n• CraftingRoutePlannerModal.tsx"]
    ItemsBridge["装备页 PoE 2 条件联动入口\n• ItemsTab 一键『送入模拟做装台』\n• RareWorkbenchPanel『通货模拟做装台 →』\n• 成品一键『穿戴 / 存入装备库 / 复制文本』"]
  end

  Data --> CraftPkg
  CraftPkg <--> CalcPkg
  CraftPkg <--> CodecPkg
  CraftPkg --> WebUI
  CalcPkg --> WebUI
  WebUI <--> ItemsBridge
```

- **首屏零体积膨胀**：`CraftingSimulatorTab` 通过 `lazyWithRetry` 按需分包加载，`poe2-item-mods.json` 与 `poe2-craft-meta.json` 仅在用户进入做装台时经 `fetchVersionedDataJson` 懒加载，自动接入 `manifest.json` 哈希与 Service Worker 缓存策略。
- **纯函数可测试引擎（`packages/craft`）**：将所有通货状态机、权重计算、预兆互斥、精髓键位归一化与 MDP 路线求解封装在零 DOM 依赖的 `@webpob/craft` 包中，配合注入式伪随机数种子（Seeded PRNG）实现 100% 确定性单元测试。

### 5.2 独立特性分支开发规范

遵循仓库工程与隐私规范（`AGENTS.md`）：
1. **特性分支隔离开发**：在独立特性分支（如 `feat/poe2-crafting-simulator`）完成数据契约、引擎包与前端 UI 集成验证后再发起评审合入。
2. **双游戏零回归**：所有 PoE 2 做装组件与辅助工具严格落入 `poe2/` 隔离目录，并在 PoE 1 模式下完全隐藏 `Craft` 标签页与做装台跳转按钮，保证 PoE 1 现有交互、快捷键顺序与测试套件零影响。

### 5.3 分阶段演进路线

| 阶段 | 核心交付范围 | 预期价值 |
| :--- | :--- | :--- |
| **Phase 1（核心闭环 + 1.0 就绪底座）** | 1. 补齐 5 大数据契约与双轨权重覆盖层（全面适配 PoE 2 `1.0`）<br>2. `@webpob/craft` 引擎：支持普通/高阶/完美通货、混沌/剥离/破裂/点金/神圣、全阶精髓、现行与遗产预兆、深渊渎灵+灵魂之井三选一揭露、催化剂品质、抗性溶剂及 MDP 智能路线求解<br>3. 域隔离交互式做装工作台 UI（[CraftingSimulatorTab.tsx](../apps/web/src/components/poe2/CraftingSimulatorTab.tsx)、[CraftingReferenceModal.tsx](../apps/web/src/components/poe2/CraftingReferenceModal.tsx)、[CraftingRoutePlannerModal.tsx](../apps/web/src/components/poe2/CraftingRoutePlannerModal.tsx)、[craftingGuide.ts](../apps/web/src/utils/poe2/craftingGuide.ts)）<br>4. **WebPoB 独家联动**：槽位一键送入做装台、实时 `ΔFull DPS / ΔEHP`、灵魂之井三选一批量收益对比、实时跟练领航与一键穿戴 | 形成 PoE 2 `1.0` 完整做装模拟闭环，并建立与角色 BD 计算深度融合的核心差异化体验 |
| **Phase 2（进阶工艺扩展）** | 1. 远征合金（Alloys）工作流深化、特殊镶嵌物动态词缀池解锁、瓦尔宝珠/神庙腐化分支模拟<br>2. 候选词缀池按当前 BD 满 Roll ΔDPS 排序 | 进一步强化终局构筑与做装决策闭环 |
| **Phase 3（自动做装状态机与行情）** | 1. 自动做装状态机编辑器 + Web Worker 万次蒙特卡洛批量模拟（良品率、P50/P90 成本分布、成品画廊）<br>2. 可选接入赛季实时通货汇率自动折算神圣石/崇高石期望造价 | 覆盖高阶玩家批量成本测算与做装策略复盘场景 |

---

## 8. PoE 2 `1.0` 迁移与双游戏架构适配说明

在将做装模拟器正式移植并升级到 `WebPoB` 单仓库双游戏（PoE 1 + PoE 2 `1.0`）架构时，完成了以下四项关键适配：

1. **单仓库双游戏物理域隔离（`poe1/` vs `poe2/`）**：
   - 纯做装逻辑引擎独立落入 `packages/craft/`，前端做装工作台、百科弹窗、路线规划弹窗及文案/检验工具全部迁移至 `apps/web/src/components/poe2/` 与 `apps/web/src/utils/poe2/`。
   - 由 TypeScript AST 边界守卫测试（[domainBoundary.test.ts](../packages/calc/src/domainBoundary.test.ts)）自动递归校验，保证 `poe1/` 与 `poe2/` 之间 **零跨游戏导入**。
   - 顶栏与移动端导航 `nav.craft`、命令面板跳转命令、以及 `ItemsTab` / `RareWorkbenchPanel` 的做装台一键跳转入口均严格按 `build.game === 'poe2'` 条件渲染；切换回 `poe1` 时自动重置 `activeTab`（若停留在 `craft` 则回退至 `items`）并清空 `craftHandoff`，确保 PoE 1 体验与快捷键序（`1–7`）100% 保持原样。

2. **PoE 2 `1.0` 上游 PoB2 数据管线与契约升级**：
   - 适配上游 PoB2 `1.0` 的 `Bases/*.lua` 元数据键格式（以 `entry.name` 解析底材主名），完整保留 `poe2-bases.json` 全部 **1,831 个装备底材** 的国服/台服官方译名与既有 `g` 标签契约（通过新增 `tg`/`st`/`rq`/`sk` 字段富化全部 `1.0` 做装标签），并将 **18 个可做装药剂底材** 独立存入 `poe2-craft-meta.json` 的 `extraBases`（合并计 1,849 个可模拟做装底材）。
   - 词缀静态库升级至 **3,752 条 PoE 2 `1.0` 词缀**（含 **2,621 条装备外延词缀** + **51 条远征合金 Alloy 词缀** + Corrupted / Veiled / Desecrated / Jewel / Flask / Charm / IncursionLimb 词缀池），配套 **82 个三语精髓**，并完整保留 **1,320 条 Prohibited Library 实测反演权重**。

3. **PoE 2 `1.0` 物品分类与精髓键位归一化**：
   - 引擎与前端统一通过 `@webpob/craft` 导出的 `resolveEssenceModIdForItem(essence, itemClass, subType, tags)` 解析精髓必出词缀，全面兼容 PoE 2 `1.0` 物品分类与精髓表键名差异：
     - `Trap` → `TrapTool`
     - `Quarterstaff` ↔ `Warstaff`
     - `Shield` 子类按 `subType` / 底材标签映射至 `TowerShield` / `CrestShield` / `Targe` / `Buckler`
     - 完整纳入 PoE 2 `1.0` 新武器与特殊底材分类（Swords / Axes / Daggers / Claws / Flails / Talismans / `Trap` / `Quarterstaff` / `Flask` / `Transcendent Limb`），同时在底材筛选处兼容 `entry.itemClass ?? entry.itemType`。

4. **面向 `1.0+` 的后续做装扩展预留**：
   - 上游 PoE 2 `1.0` 数据表中已出现的新一代工艺机制（如 `VerisiumCrafts.lua` 对应的 **Runeforged / Runemastered** 基底改造、以及 **Refined Catalysts** 进阶催化剂体系）已记录在架构演进路线中，依托当前双轨元数据与域隔离结构，后续可直接作为增量模块平滑接入而不破坏既有数据契约。
