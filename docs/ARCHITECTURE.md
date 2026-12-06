# Growth Loop AI 学习 — 项目架构说明

> 面向新人 / Review / 面试自述：这个项目是什么、代码怎么分层、每个文件夹管什么、一次请求怎么流转。

---

## 1. 项目定位与总体形态

**一句话**：一个自我提升 Agent 原型——用户用自然语言记录学习情况，系统拆解为行动计划、生成 AI 课程、做理解测验、晚间复盘，并把结果反哺记忆与技能，形成「输入 → 学习 → 验证 → 反馈 → 再计划」的闭环。

**技术栈**：

| 层 | 技术 |
|---|---|
| 前端 / 服务端 | Next.js（App Router）+ TypeScript，同一仓库同构 |
| 存储 | SQLite（node:sqlite），迁移式建表，WAL 模式 |
| LLM 接入 | OpenAI 兼容 Chat API（支持 openai / deepseek / glm 配置切换），无重量级框架 |
| 移动端 | Capacitor 打包（android/） |
| 部署 | Vercel（vercel.json），本地默认 `.data/memory.sqlite` |
| 质量设施 | 就近单测（`*.test.ts`）、离线评测集（`scripts/eval`）、请求级 Trace |

**分层原则**（贯穿全部代码的约定）：
- **模型负责生成语义，规则负责保证形状**——能用规则校验/修复的绝不交给模型；
- **所有数据带 owner 作用域**——服务端从会话注入身份，任何查询不信任客户端传入的 user_id；
- **降级不降流程**——模型不可用时给规则兜底结果并标记来源，用户侧链路永不中断。

---

## 2. 一次请求的完整生命周期

```
浏览器 / App
  → app/api/*（Next.js Route Handler，nodejs runtime）
    → traceRequest()                       # 开启请求级 trace（lib/observability）
    → authenticate(db, sessionCookie)      # 会话认证，注入 owner（lib/memory/auth）
    → 业务模块（memory / agent / learning-program / skill / verification / tools）
      → 内部经 modelFetch() 调 LLM         # 自动记录模型、token、耗时（trace）
      → 结构化输出 + 规则校验 + 兜底
    → json()/failure() 统一响应
  → trace 结束输出一条 JSON 请求日志（spans、耗时、错误分类）
```

---

## 3. 目录与文件职责

### 3.1 顶层

| 路径 | 作用 |
|---|---|
| `app/`、`lib/` | 全部业务代码（见下） |
| `scripts/` | 数据库维护、离线评测、冒烟与调试脚本 |
| `android/` | Capacitor 生成的 Android 壳工程（gradle、java、资源），配合根目录 `capacitor.config.ts` |
| `docs/` | 设计文档、产品文档、面试与方案文档 |
| `artifacts/`、`output/` | 脚本产物输出目录（评测报告、导出文件等，不入核心链路） |
| `CLAUDE.md` / `AGENTS.md` | AI 助手的仓库级工作约定 |
| `next.config.mjs`、`tsconfig.json`、`eslint.config.mjs` | 构建 / 类型 / Lint 配置 |
| `vercel.json` | 部署配置 |

### 3.2 `app/` — Next.js 应用层（页面 + API 路由）

| 文件/目录 | 作用 |
|---|---|
| `layout.tsx` / `globals.css` | 全局布局与样式 |
| `page.tsx` | 入口页（登录/引导） |
| `session.tsx` | 前端会话状态（登录态持有与切换） |
| `workspace.tsx` | 主工作台：记录输入、任务列表、复盘视图的组合容器 |
| `learning-studio.tsx` | 学习工作室视图：课程学习 + 测验交互界面 |
| `mobile-shell.tsx` | 移动端壳（Capacitor 环境下的布局适配） |
| `profile-menu.tsx` | 个人菜单（账号、演示数据入口） |
| `account/` | 登录 / 注册页面 |
| `actions/` | Server Actions（表单类提交的轻量通道） |
| `api/` | **全部后端 REST 路由**，每个 Handler 固定套路：`runtime='nodejs'` → `traceRequest` → `authenticate` → 开库 → 业务调用 → `json/failure`，见 3.3 |

### 3.3 `app/api/` — 9 个路由域

| 路由 | 职责 |
|---|---|
| `api/agent/` | 对话式记录入口：意图解析 + 回复生成（含降级） |
| `api/memory/` | 学习记录 CRUD + 混合检索问答（带引用） |
| `api/learning-program/` | 课程生成、课程助教问答、课程测验判卷 |
| `api/quiz/` | 独立测验的生成与评分 |
| `api/skills/` | 技能库可观测（命中率、技能/模型双路径 p50/p95、模型调用对比）+ 技能回滚（POST rollback） |
| `api/verification/` | 三角色验证链路：陷阱题生成/审题/判卷 + 误解库操作 |
| `api/tools/` | 工具操作的提议、确认、执行（协议入口） |
| `api/wechat/` | 微信渠道适配回调 |
| `api/demo/` | 演示数据一键装载（`lib/demo-data.ts` 的 HTTP 包装） |

### 3.4 `lib/memory/` — 认证、存储与检索（地基）

| 文件 | 作用 |
|---|---|
| `store.ts` | SQLite 打开与**迁移式建表**：`migrations` 数组 + `PRAGMA user_version` 递增升级；核心表：`users/sessions/records/tasks/operations/chunks/index_jobs`，以及技能与验证相关表（`skills/skill_runs/skill_executions/misconceptions` 等）；提供 `transaction()` 助手（BEGIN IMMEDIATE + 回滚） |
| `auth.ts` | 会话认证：cookie → session → 用户，服务端注入身份的唯一入口 |
| `service.ts` | 记录 CRUD + 分块 + 向量索引 + **混合检索**：关键词（二元分词）+ 向量（余弦，阈值 0.35）两路，RRF `1/(60+rank)` 融合，防越权复查后返回带引用结果 |
| `learning-context.ts` | 学习上下文装配：生成前聚合历史进度、偏好信号、误解条目 |
| `http.ts` | `json()/failure()/readBody()` 统一响应与错误映射（DomainError → HTTP 状态码） |
| `entities.test.ts` 等 `*.test.ts` | 就近单元测试（与实现同目录） |

### 3.5 `lib/agent/` — 对话记录链路

| 文件 | 作用 |
|---|---|
| `understanding.ts` | **规则解析**：从自然语言记录抽取 kind（五类）/主题/目标/时长/成果证据，含纠正场景与置信度、缺失字段推断 |
| `provider.ts` | `runAgent()`：规则解析为事实底稿 → LLM 改写回复（温度 0.15、12s 超时）→ `isUsefulReply` 质量门 → 失败回退规则回复；`replySource` 标记 `llm|rules` |
| `session.ts` | 对话会话状态（上一动作，用于纠正场景） |
| `quiz.ts` | 独立测验的生成与判卷（rubric 字段、分级、`gradedBy` 标记） |

### 3.6 `lib/learning-program/` — 课程链路

| 文件 | 作用 |
|---|---|
| `types.ts` | 课程领域类型：`LearningProgram/CourseLesson/CourseQuestion/CourseLessonGrade` 等 |
| `service.ts` | `generateLearningProgram()`（课程生成：结构化输出 → 字段归一化 → 规则校验 → 误解注入）、`askCourseInstructor()`（助教问答）、`gradeCourseLesson()`（判卷）、状态查询；生成前会查技能库命中，命中走技能路径 |

### 3.7 `lib/skill/` — 程序性记忆与技能固化

| 文件 | 作用 |
|---|---|
| `store.ts` | 技能库数据访问：`skills / skill_runs / skill_executions` 的读写、窗口成功率更新 |
| `extract.ts` | 轨迹聚类与抽取：`input_digest` 分桶 → 达到阈值（成功 ≥3 且近期成功率 ≥0.8）→ LLM 抽象为 `{trigger, params_schema, steps, acceptance}` → 参数化硬校验 |
| `service.ts` | 命中执行主流程：技能检索 → 抽参校验 → 渲染步骤 → 验收自检 → 成功/回退；影子验证转正、`rollbackSkill()` 回滚 |
| `seeds.ts` | 种子技能（手写初始技能，冷启动用） |
| `course.ts` | 课程生成任务的技能化封装（与 learning-program 对接的适配层） |

### 3.8 `lib/verification/` — 多角色对抗式理解验证

| 文件 | 作用 |
|---|---|
| `generator.ts` | Generator：基于误解库做最小编辑式错误注入，产出陷阱题（schema：`injected_error/error_type/correct_version`） |
| `verifier.ts` | Verifier：**输入被裁剪**（拿不到注入点），独立审题；指不出错误或位置不匹配 → 丢弃 |
| `judge.ts` | Judge：**拿不到正确版本**，按识破/未识破/指错方向三分类判卷 |
| `misconception.ts` | 误解库：写入（三分类回写）、去重、未解决条目检索，供课程生成消费 |
| `model.ts` | 验证链路的 LLM 调用封装（独立提示词与超时配置） |
| `service.ts` | 三角色编排：固定顺序、每步失败有降级分支（Generator 失败回普通题 / Verifier 不过丢题 / Judge 失败回规则判卷） |

### 3.9 `lib/tools/` — 工具调用协议（提议 → 确认 → 事务执行）

| 文件 | 作用 |
|---|---|
| `protocol.ts` | 协议类型与校验：操作种类、参数 schema、幂等键规范 |
| `planner.ts` | 意图 → 操作提议（LLM 输出经规则校验） |
| `confirmation.ts` | 确认态管理：pending 操作的确认/取消 |
| `operations.ts` | 操作持久化与状态机：`pending/running/succeeded/failed/uncertain/cancelled/expired` + 版本乐观锁 + 幂等键唯一 |
| `executor.ts` | 事务执行：owner 校验 → 版本比对 → 执行；Transient 错误重试、Uncertain 不盲目重试 |
| `recovery.ts` | 恢复：过期回收（15 分钟）、uncertain 查证引导、失败分类 |

### 3.10 其余 `lib/`

| 目录/文件 | 作用 |
|---|---|
| `observability/trace.ts` | 请求级 Trace：`traceRequest/traceStage/modelFetch/recordRetrieval`；每请求输出一条 JSON（spans、模型 token、耗时、错误分类、检索模式） |
| `data/` | `errors.ts`（DomainError 体系）、`import.ts`（外部数据导入 + external_id 幂等去重） |
| `wechat/adapter.ts` | 微信消息渠道适配（渠道文本 ↔ 内部消息结构） |
| `demo-data.ts` | 演示用户与演示记录数据 |

### 3.11 `scripts/`

| 目录/文件 | 作用 |
|---|---|
| `eval/` | **离线评测体系**：`engine.mjs`（场景回放）、`scenarios.json`（场景定义）、`baseline.json`（基线指标）、`compare.mjs`（回归对比）、`verification-*`（三角色基准/重放/指标汇总）、`mock-vectors.mjs`（向量 mock）、`export-verification.ts` |
| `db/` | 数据库维护脚本（迁移/清理） |
| `learning-program-smoke.mjs` | 课程链路端到端冒烟 |
| `android-emulator.ps1` / `debug-apk*` | Android 模拟器与 APK 调试辅助 |

---

## 4. 数据模型概览（SQLite 核心表）

| 表 | 作用 | 关键约束 |
|---|---|---|
| `users / sessions` | 账号与会话 | name 唯一；session 带过期 |
| `records / chunks / index_jobs` | 学习记录 + 向量分块 + 索引任务 | `UNIQUE(user_id, external_id)` 幂等导入；chunks 随版本失效 |
| `tasks` | 行动计划任务 | 类别枚举；`UNIQUE(user_id, external_id)` |
| `operations` | 工具操作状态机 | 状态枚举 + 幂等键唯一 + 版本乐观锁 + expires_at |
| `skills / skill_runs / skill_executions` | 技能库 + 轨迹 + 执行记录 | 技能带版本与影子字段（shadow_streak）；按 owner 隔离 |
| `misconceptions` | 误解库 | `UNIQUE(user_id, concept, description)` 去重 |

迁移纪律：**只追加**——新表/新列以新 migration 追加到 `store.ts` 的 `migrations` 数组，`user_version` 保证幂等升级；禁止修改已发布的历史 migration。

---

## 5. 关键设计决策（为什么长这样）

1. **不引 LangChain/LangGraph 等重框架**：链路固定、场景收敛，框架的编排抽象收益低于其黑盒成本；编排全部是显式 TypeScript。
2. **规则底稿 + LLM 润色**：`understanding.ts` 的规则解析是事实底稿，LLM 只在其上生成回复，且过 `isUsefulReply` 质量门——模型永远不改变事实。
3. **双路径统计口径**：`api/skills` 同时报告技能路径与模型路径的 p50/p95 与模型调用数——这是「技能固化降低延迟」这一结论的数据来源。
4. **验证环节的隔离是协议级的**：Verifier/Judge 的输入由编排代码裁剪（删字段），不依赖提示词自觉；三角色各自失败都有独立降级分支。
5. **评测先行**：机制改动必须过 `scripts/eval` 回归，与 `baseline.json` 对比后再合入——保证"越用越准"类结论有对照。

---

## 6. 本地运行速览

```bash
npm install
npm run dev            # Next.js 开发服务，默认 .data/memory.sqlite 自动迁移建表
npm test               # 就近单元测试（*.test.ts / *.test.mjs）
node scripts/learning-program-smoke.mjs          # 课程链路冒烟
node scripts/eval/run.mjs                        # 离线评测 + 对比基线
# LLM 配置通过环境变量：LLM_PROVIDER / LLM_BASE_URL / LLM_API_KEY / LLM_MODEL
# 未配置时系统自动进入 demo 模式（规则回复），全链路仍可走通
```

---

## 7. 新人上手顺序建议

1. 读 `lib/memory/store.ts`（表结构即领域模型）→ 2. 读 `app/api/` 任一 Handler（套路统一）→ 3. 读 `lib/learning-program/service.ts`（主链路最完整）→ 4. 读 `lib/skill/service.ts` 与 `lib/verification/service.ts`（两大特色机制）→ 5. 跑一遍 `scripts/eval/run.mjs` 看指标口径。
