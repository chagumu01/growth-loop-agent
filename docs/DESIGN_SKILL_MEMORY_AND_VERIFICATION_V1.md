# 实现方案 V1：程序性记忆与技能固化 / 多角色对抗式理解验证

> 状态：**待评审**
> 目标：为两个新功能点给出可落地的实现方案，对齐现有代码结构（Next.js + SQLite + trace + 评测脚本）。
> 范围：数据模型、流程、埋点、降级、实施计划、待决策项。
> 非目标：模型训练、多用户规模化、前端交互改版。

---

## 1. 现状盘点（方案依据）

| 现有能力 | 位置 | 本方案如何复用 |
|---|---|---|
| SQLite 迁移式建表 | `lib/memory/store.ts`（`migrations` 数组 + `user_version`） | 新增表追加一条 migration |
| 事务助手 | `transaction(db, fn)` | 技能写入、执行记录走同一事务语义 |
| 混合检索（关键词 + 向量，RRF `1/(60+rank)`，语义阈值 0.35，候选 20） | `lib/memory/service.ts::searchMemory` | 技能库检索复用同参数，保持行为一致 |
| 结构化输出 + 规则校验 + 默认值兜底 | `lib/learning-program/service.ts`（`text/stringList/asRecord`） | 技能抽取与陷阱题生成复用同一套校验风格 |
| 降级标记 | `provider.ts::replySource: llm\|rules`、`quiz.ts::gradedBy: llm\|rules` | 新增 `skill` / `judge` 取值，保持口径统一 |
| Trace | `lib/observability/trace.ts`（`traceStage/traceSync/modelFetch/recordRetrieval`） | 新增 `recordSkill`；技能路径与模型路径的耗时/调用次数对比 |
| 工具协议（提议→确认→事务执行、Transient/Uncertain 分级） | `lib/tools/*` | 技能入库可作为需确认的写操作（可选，见决策项 1） |
| 越权校验 | 全链路 `owner` 作用域 | 新增表全部带 `user_id` |
| 离线评测 | `scripts/eval/{scenarios.json,baseline.json,engine.mjs,compare.mjs}` | 新增两个评测场景与对比脚本 |

---

## 2. 功能一：程序性记忆与技能固化

### 2.1 目标与非目标

**目标**：把「重复验证有效的行为序列」固化为可参数化复用的技能，生成前优先命中技能走确定性路径，未命中再回退模型生成。
**非目标**：不追求技能覆盖全部任务；不做跨用户共享（V1 按用户隔离）。

### 2.2 概念模型

| 记忆层 | 存什么 | 作用 | 现状 |
|---|---|---|---|
| 情节记忆 | feedback 记忆（教训） | 告诉 Agent **别做错什么** | 已有 |
| 语义记忆 | records / chunks | 用户知识与历史 | 已有 |
| **程序性记忆** | **技能（Skill）** | 告诉 Agent **怎么做** | **新增** |

### 2.3 数据模型（新增一条 migration）

```sql
-- ① 轨迹：每次任务执行的原始记录，用于聚类与抽取
CREATE TABLE skill_runs(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  task_type TEXT NOT NULL,          -- course.generate / record.parse / quiz.grade
  input_digest TEXT NOT NULL,       -- 输入特征指纹，用于聚类同类任务
  steps TEXT NOT NULL,              -- 实际步骤序列 JSON
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failed')),
  duration_ms INTEGER NOT NULL, model_calls INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL);
CREATE INDEX skill_runs_owner_type ON skill_runs(user_id, task_type, created_at);

-- ② 技能库
CREATE TABLE skills(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  task_type TEXT NOT NULL, name TEXT NOT NULL,
  trigger TEXT NOT NULL,            -- 适用条件 JSON（标签 + 阈值）
  params_schema TEXT NOT NULL,      -- 参数定义 JSON
  steps TEXT NOT NULL,              -- 参数化步骤，含 {{param}} 占位
  acceptance TEXT NOT NULL,         -- 验收标准 JSON（判定项列表）
  status TEXT NOT NULL CHECK(status IN ('candidate','active','deprecated','archived')),
  version INTEGER NOT NULL DEFAULT 1, predecessor TEXT REFERENCES skills(id),
  success_count INTEGER NOT NULL DEFAULT 0, fail_count INTEGER NOT NULL DEFAULT 0,
  window_success REAL NOT NULL DEFAULT 0,   -- 滑动窗口成功率
  embedding TEXT, embed_model TEXT,         -- 供混合检索
  last_used_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
  UNIQUE(user_id, task_type, name, version));
CREATE INDEX skills_owner_type ON skills(user_id, task_type, status);

-- ③ 技能执行记录：治理与指标的数据源
CREATE TABLE skill_executions(
  id TEXT PRIMARY KEY, skill_id TEXT NOT NULL REFERENCES skills(id),
  user_id TEXT NOT NULL, params TEXT NOT NULL,
  outcome TEXT NOT NULL CHECK(outcome IN ('success','failed','fallback')),
  duration_ms INTEGER NOT NULL, model_calls INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL);
CREATE INDEX skill_executions_skill ON skill_executions(skill_id, created_at);
```

### 2.4 流程一：轨迹采集（只记录，不改变行为）

任务执行结束后写一条 `skill_runs`（`task_type` + `input_digest` + `steps` + `outcome` + `duration_ms` + `model_calls`）。
`input_digest` 生成规则：取 `task_type` + 输入的关键特征（主题类目、难度档、是否有历史上下文）做归一化后哈希，保证"同类任务"落到一个桶里。

### 2.5 流程二：技能抽取与抽象

**触发条件**（两者同时满足）：
1. 同一 `input_digest` 桶内成功轨迹 ≥ 3 条；
2. 该桶最近 5 条轨迹成功率 ≥ 0.8。

**抽取动作**：把这批轨迹交给模型，要求输出结构化技能（`trigger` / `params_schema` / `steps` / `acceptance`），走现有的**结构化输出 + 规则校验 + 默认值兜底**三段处理。

**抽象质量的两道闸**：
- **参数化检查**：`steps` 中必须出现 ≥1 个 `{{param}}`，且与 `params_schema` 一一对应，否则判定为"未泛化"，丢弃。
- **影子验证**：新技能以 `status='candidate'` 入库，**命中时仍走模型生成**，同时并行执行技能路径并比对结果；连续 5 次比对一致后转 `active`。

### 2.6 流程三：检索与命中执行

```
生成请求
  → searchSkills(owner, query, task_type)      // 关键词 + 向量，RRF k=60，阈值 0.35，与 searchMemory 同参
  → 命中 active 技能？
      ├─ 是：参数抽取 → params_schema 校验 → 渲染 steps（确定性执行）
      │        → acceptance 自检（规则项优先，可选一次模型判定）
      │        ├─ 通过：返回结果；写 skill_executions(success)
      │        └─ 不通过：回退模型生成；写 skill_executions(fallback)；fail_count+1
      └─ 否：走现有模型生成链路
```

要点：**命中不等于跳过校验**。技能路径只是省去"从零推理"，验收标准仍要过一遍，避免模板化输出错得整齐。

### 2.7 流程四：生命周期治理

- `window_success`：最近 20 次执行的指数加权成功率，每次执行后重算。
- 连续失败 3 次 → `deprecated`（停止命中）；`deprecated` 后 7 天无恢复 → `archived`。
- 版本升级：新技能以 `version+1` 插入并置 `predecessor`，新旧并行各承接部分流量，窗口成功率胜者转 `active`，败者转 `deprecated`；旧版本保留，可回滚。

### 2.8 与 feedback 记忆的协同

- **feedback**（教训）决定"注意什么"，**skill**（技能）决定"怎么做"，两者在**同一次上下文装配**中合并注入：先取技能（正面能力），再取教训（负面约束），条数各自受限，避免互相挤占。
- 技能执行失败时产生的教训，回写进现有 feedback 记忆，形成闭环。

### 2.9 埋点与指标

Trace 扩展：`lib/observability/trace.ts` 新增可选字段 `skill?: { id, version, outcome }` 与导出 `recordSkill()`（对齐现有 `recordRetrieval` 写法）。

| 指标 | 口径 |
|---|---|
| **技能命中率** | 命中并成功执行的次数 ÷（命中成功 + 命中失败 + 未命中回退） |
| 技能路径 vs 模型路径 | `model_calls`、`duration_ms` 的中位数与 p95 对比（来自 trace spans） |
| 技能一次通过率 | 命中路径中 acceptance 一次通过的比例 |
| 技能存活 | 活跃技能数、归档比例、平均版本数 |

### 2.10 失败模式与降级

| 失败 | 处理 |
|---|---|
| 检索服务不可用 | 退化为关键词检索（现有 `searchMemory` 已有此降级） |
| 参数抽取失败 / schema 校验不过 | 直接回退模型生成，记为 `fallback`，不惩罚技能 |
| 技能执行结果不合格 | 回退模型生成，`fail_count+1` |
| 技能库为空 | 无变化，走原链路（冷启动安全） |

---

## 3. 功能二：Generator / Verifier / Judge 三角色验证

### 3.1 目标与非目标

**目标**：用角色分离 + 上下文隔离，结构性降低「模型自己出题自己判卷」的偏松问题，并识别假性掌握（自以为懂、实则未掌握）。
**非目标**：不替代全部测验；不追求陷阱题占比过高（建议 ≤ 30%，见决策项 3）。

### 3.2 角色与职责边界

| 角色 | 输入（严格限定） | 输出 | 失败处理 |
|---|---|---|---|
| **Generator** | 知识点、相关概念、该用户未解决误解、难度档 | 陷阱题（见 3.3 schema） | 失败/超时 → 回退现有 `quiz.ts` 出题 |
| **Verifier** | 仅 `{prompt, correct_version}`（**不得看到 injected_error**） | `{is_wrong, error_location, evidence}` | 判定不一致或服务不可用 → **丢弃该陷阱题**（保守） |
| **Judge** | 仅 `{prompt, user_answer, error_location}`（**不得看到 correct_version**） | `{verdict, user_belief}` | 失败 → 回退规则判卷（`gradedBy: 'rules'`） |

**隔离是核心**：Verifier 看不到注入的错误（否则是自证），Judge 看不到正确答案（否则会"知道答案就放水"）。这是三角色比单角色可靠的根本原因。

### 3.3 数据契约

```jsonc
// Generator 输出
{ "id": "", "concept": "", "prompt": "",
  "injected_error": "",      // 注入的错误点
  "error_type": "术语替换|因果颠倒|条件放宽|边界外推|概念混淆",
  "why_plausible": "",       // 为什么这个错误看起来像对的
  "correct_version": "" }

// Verifier 输出
{ "is_wrong": true, "error_location": "", "evidence": "" }

// Judge 输出
{ "verdict": "caught|missed|misidentified", "user_belief": "" }
```

**Verifier 通过条件**：`is_wrong === true` 且 `error_location` 非空且与 `injected_error` 语义匹配（向量相似度 ≥ 0.35，复用现成阈值）。不满足即丢弃。

### 3.4 流程

```
选题（知识点 + 该用户误解库条目）
  → Generator 生成陷阱题（结构化输出 + 规则校验）
  → Verifier 独立审题 ──不通过──→ 丢弃，改用普通题
       │通过
  → 用户作答
  → Judge 判卷（上下文隔离）
       ├─ caught        正确识破 → 标记掌握
       ├─ missed        未识破   → 假性掌握，触发重学该知识点
       └─ misidentified 指错方向 → 写入误解库（暴露未知误解）
```

### 3.5 误解库

```sql
CREATE TABLE misconceptions(
  id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id),
  concept TEXT NOT NULL, description TEXT NOT NULL,
  source TEXT NOT NULL CHECK(source IN ('quiz','judge','manual')),
  occurrences INTEGER NOT NULL DEFAULT 1, resolved INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL,
  UNIQUE(user_id, concept, description));
CREATE INDEX misconceptions_owner ON misconceptions(user_id, resolved, last_seen);
```

**消费方式**：`generateLearningProgram` 时检索该用户 `resolved=0` 的误解（按 `occurrences` 与 `last_seen` 排序，取少量），注入提示词要求"讲该概念时主动澄清这个误解"。
**消费纪律**：只取少量、只取未解决项，避免噪声淹没主任务（对应既有"限制取回条数"的做法）。

### 3.6 降级与口径

- `QuizGrade.gradedBy` 扩展为 `'llm' | 'rules' | 'judge'`，保持现有字段语义。
- 三角色链路整体失败时，退化为现有 `quiz.ts` 出题 + 规则/模型判卷，**用户侧无感断链**（对齐现有"降级不降流程"原则）。

### 3.7 评测与指标

| 指标 | 怎么测（无需大量人工标注） |
|---|---|
| **假性掌握识别率** | 用历史标签构造真值：**当次答对但 N 天后复习失败**的样本 = 假性掌握。看新机制在这批样本上的识别率，改造前后对比 |
| **判卷一致率** | 抽 30-50 条人工判定，与 Judge 结果比对；注明样本量 |
| 陷阱题可用率 | Verifier 通过率（反映 Generator 质量） |
| 误解库有效性 | 写入误解后，同一知识点后续 `missed` 是否下降 |

**评测脚本**：在 `scripts/eval/scenarios.json` 增加两类场景（陷阱题生成质量、Judge 判定一致性），复用 `engine.mjs` + `compare.mjs` 做回归对比，基线写入 `baseline.json`。

---

## 4. 实施计划

| 阶段 | 内容 | 产出 | 估算 |
|---|---|---|---|
| P0 | 埋点先行：新增 migration、`skill_runs` 采集、trace 扩展 | 只记录不改行为，拿到基线数据 | 0.5-1 天 |
| P1 | 技能库 MVP：种子技能（手写 5-8 个）+ 检索命中 + 执行 + 回退 | 命中率可统计，链路可跑 | 1.5-2 天 |
| P2 | 自动抽取：聚类触发 + 模型抽象 + 参数化校验 + 影子验证 | candidate→active 自动流转 | 2 天 |
| P3 | 治理：窗口成功率、降级/归档、版本并行与回滚 | 技能不会僵化 | 1 天 |
| P4 | 三角色验证：Generator/Verifier/Judge + 误解库 + 课程消费 | 陷阱题链路打通 | 2-3 天 |
| P5 | 评测：两类新场景 + 对比脚本 + 指标回填 | 拿到可写进简历的数字 | 1 天 |

**每阶段验收**：P1 结束必须能看到"技能命中率"数字；P4 结束必须能看到"Verifier 通过率"；P5 结束数字可回填简历占位符。

---

## 5. 风险与缓解

| 风险 | 缓解 |
|---|---|
| 技能抽象错误（把不可泛化的东西泛化） | 参数化硬校验 + 影子验证 + 执行失败自动降级 |
| 技能僵化、压制新场景 | 只覆盖高频稳定模式；新场景仍走模型生成；失败即淘汰 |
| 陷阱题本身是错的（教错用户） | Verifier 强制校验 + 判定不一致即丢弃（宁可不出题） |
| 三角色带来 2-3 次额外模型调用，延迟上升 | Verifier 优先规则/轻量模型；可异步预生成陷阱题；设总时长上限（对齐现有超时治理） |
| 数据稀疏导致指标不可信 | 阈值保守；指标注明样本量与口径；先出趋势再出结论 |

---

## 6. 待你决策（review 重点）

1. **技能入库是否需要人工确认**：走 `lib/tools` 的提议-确认协议（更稳、有 HITL 故事）还是影子模式自动转正（更自动化）？我倾向后者 + 保留确认入口。
2. **Verifier 用独立模型还是轻量模型/规则**：影响成本与延迟，也影响"多 Agent"叙事的纯度。
3. **陷阱题占比**：建议单套题目中 ≤ 30%，过多会伤害体验，需你从产品角度定。
4. **技能是否跨用户共享**：V1 建议按 `user_id` 隔离；是否后续支持"全局技能库 + 用户私有技能"两层。
5. **命中率分母口径**：是否把"命中但执行失败"计入分母（我建议计入，更诚实）。
6. **误解库是否每条都进课程上下文**：建议只取未解决且高频的少量条目，避免噪声。
7. **是否先做 P0-P1 验证效果再决定投入 P2-P5**：如果 P1 的种子技能命中率不高，整条路线的收益需要重新评估——这是最重要的止损点。

---

## 7. 涉及文件

**新增**：`lib/skill/{store.ts,extract.ts,service.ts}`、`lib/verification/{generator.ts,verifier.ts,judge.ts,misconception.ts}`、`scripts/eval/scenarios/*.json`（或扩展现有 scenarios）
**修改**：`lib/memory/store.ts`（migrations）、`lib/observability/trace.ts`（新增 `recordSkill` 与 `skill` 字段）、`lib/learning-program/service.ts`（生成前查技能、注入误解）、`lib/agent/quiz.ts`（`gradedBy` 扩展、接入三角色）、`lib/agent/types`（如需要）
