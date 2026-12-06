// 纯类型与默认配置：客户端组件可直接导入，不含任何 Node 运行时依赖。
export type TaskKind = 'focus' | 'learn' | 'exercise' | 'life' | 'rest';
export type TaskStatus = 'done' | 'current' | 'upcoming';
export type PlanType = 'goal' | 'intent';

export type WorkspaceTask = {
  id: string;
  title: string;
  subtitle: string;
  time: string;
  duration: string;
  kind: TaskKind;
  xp: number;
  coin: number;
  status: TaskStatus;
  date: string;
};

export type WorkspacePlan = {
  id: string;
  type: PlanType;
  title: string;
  description: string;
  progress: number;
  horizon: string;
  status: string;
  position: number;
};

export type LearningLog = {
  id: string;
  text: string;
  topic: string;
  kind?: TaskKind;
  minutes?: number;
  output?: string;
  intent: 'quick_log' | 'plan_today' | 'review';
  xp: number;
  coin: number;
  createdAt: string;
  mode: 'llm' | 'demo' | 'pending';
  quizId?: string;
  quizScore?: number;
  quizRewarded?: boolean;
};

export type LedgerEntry = {
  id: string;
  account: 'XP' | 'COIN';
  amount: number;
  reason: string;
  occurredAt: string;
};

export type RewardSettings = {
  quickLogXp: number;
  quickLogCoin: number;
  taskXp: number;
  taskCoin: number;
  goalXp: number;
  goalCoin: number;
  courseXp: number;
  courseCoin: number;
  quizHighXp: number;
  quizMidXp: number;
  quizLowXp: number;
  quizHighScore: number;
  quizMidScore: number;
  quizCoinDivisor: number;
  xpPerLevel: number;
};

export const DEFAULT_REWARDS: RewardSettings = {
  quickLogXp: 3,
  quickLogCoin: 1,
  taskXp: 5,
  taskCoin: 2,
  goalXp: 20,
  goalCoin: 8,
  courseXp: 18,
  courseCoin: 6,
  quizHighXp: 10,
  quizMidXp: 6,
  quizLowXp: 3,
  quizHighScore: 85,
  quizMidScore: 60,
  quizCoinDivisor: 3,
  xpPerLevel: 100,
};

export const REWARD_LABELS: Record<keyof RewardSettings, string> = {
  quickLogXp: '随手记录 XP',
  quickLogCoin: '随手记录 COIN',
  taskXp: '新增任务 XP',
  taskCoin: '新增任务 COIN',
  goalXp: '拆目标 XP',
  goalCoin: '拆目标 COIN',
  courseXp: '课程任务 XP',
  courseCoin: '课程任务 COIN',
  quizHighXp: '测验高分 XP',
  quizMidXp: '测验中分 XP',
  quizLowXp: '测验低分 XP',
  quizHighScore: '高分线',
  quizMidScore: '中分线',
  quizCoinDivisor: '测验 COIN 除数',
  xpPerLevel: '每级所需 XP',
};

export type WorkspaceMetrics = {
  totalXp: number;
  totalCoin: number;
  level: number;
  levelProgress: number;
  streak: number;
  weekMinutes: number;
  evidenceCount: number;
  weekBars: Array<{ day: string; value: number; label: string }>;
};

export type WorkspaceState = {
  tasks: WorkspaceTask[];
  plans: WorkspacePlan[];
  logs: LearningLog[];
  ledger: LedgerEntry[];
  settings: RewardSettings;
  metrics: WorkspaceMetrics;
};

export const EMPTY_METRICS: WorkspaceMetrics = {
  totalXp: 0,
  totalCoin: 0,
  level: 1,
  levelProgress: 0,
  streak: 0,
  weekMinutes: 0,
  evidenceCount: 0,
  weekBars: ['一', '二', '三', '四', '五', '六', '日'].map(day => ({ day, value: 0, label: '0m' })),
};

export const TASK_KINDS: TaskKind[] = ['focus', 'learn', 'exercise', 'life', 'rest'];
export const TASK_KIND_LABELS: Record<TaskKind, string> = {
  focus: '专注', learn: '学习', exercise: '运动', life: '生活', rest: '休息',
};
export const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
