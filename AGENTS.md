<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# 回答规范（用户自定义）

## 举例要求（强制）

回答本项目相关的任何问题时（项目机制解释、面试 QA、方案讨论、代码讲解等），**每条核心论点必须配一个具体例子**，且例子要按"向面试官当面讲解"的标准写。

具体要求：

1. **例子必须是具体的，不能是抽象复述**：
   - 禁止：「比如某个任务的生成」
   - 应当：「比如用户记录"今天看了 RAG 的检索部分，感觉有点乱"，系统拆解出主题=RAG/检索、难度=入门、形态=首日记录」
2. **例子的格式**：优先用「输入 → 系统实际行为 → 输出/结果」三段式，让面试官能顺着走一遍流程；不适合流程类的论点，给出一个可感知的对比（改造前 vs 改造后、有机制 vs 没机制）。
3. **例子要贴合本项目域**：用学习记录、课程生成、测验判卷、技能命中这类真实场景举例，不要用与项目无关的泛化示例（如"假设有一个电商系统"）。
4. **量化点必须带算例**：凡涉及指标（命中率、识别率、一致率、p95 等），举例时要给一个可代入的具体数字演算，如「20 次生成中命中 18 次、其中 1 次未过验收，命中率 = 17/20 = 85%」。
5. **面试 QA 类回答**：例子写在论点之后，作为"给面试官演示"的部分；每个追问方向也各自配一个短例子。

