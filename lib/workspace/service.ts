import { randomUUID } from 'node:crypto';
import type { Database } from '../memory/store';
import { DomainError } from '../data/errors';
import { DEFAULT_REWARDS, TASK_KINDS as KINDS, WEEKDAYS } from './types';
import type {
  LearningLog, LedgerEntry, RewardSettings, TaskKind, TaskStatus, PlanType,
  WorkspaceMetrics, WorkspacePlan, WorkspaceState, WorkspaceTask,
} from './types';

type Row = Record<string, unknown>;

function required(value: unknown, label: string, max = 500) {
  if (typeof value !== 'string' || !value.trim()) throw new DomainError(`${label}不能为空。`);
  const text = value.trim();
  if (text.length > max) throw new DomainError(`${label}不能超过 ${max} 字。`);
  return text;
}
function optional(value: unknown, fallback = '', max = 500) {
  return typeof value === 'string' ? value.trim().slice(0, max) : fallback;
}
function amount(value: unknown, fallback: number, min = 0, max = 10_000) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}
function kindOf(value: unknown): TaskKind {
  return KINDS.includes(value as TaskKind) ? (value as TaskKind) : 'focus';
}
function dayKey(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

export async function loadSettings(db: Database, owner: string): Promise<RewardSettings> {
  const row = await db.prepare("SELECT value FROM workspace_settings WHERE user_id=? AND key='rewards'").get(owner) as Row | undefined;
  if (!row) return { ...DEFAULT_REWARDS };
  try {
    const raw = JSON.parse(String(row.value)) as Row;
    const next = { ...DEFAULT_REWARDS };
    for (const key of Object.keys(DEFAULT_REWARDS) as Array<keyof RewardSettings>) {
      next[key] = amount(raw[key], DEFAULT_REWARDS[key], 0, /score/i.test(key) ? 100 : 10_000);
    }
    next.xpPerLevel = Math.max(1, next.xpPerLevel);
    next.quizCoinDivisor = Math.max(1, next.quizCoinDivisor);
    return next;
  } catch { return { ...DEFAULT_REWARDS }; }
}

async function addLedger(db: Database, owner: string, account: 'XP' | 'COIN', value: number, reason: string, sourceId: string, at: string) {
  if (!value) return;
  await db.prepare('INSERT INTO ledger_entries(id,user_id,account,amount,reason,source_id,occurred_at) VALUES(?,?,?,?,?,?,?)')
    .run(randomUUID(), owner, account, value, reason, sourceId, at);
}

function computeMetrics(logs: LearningLog[], ledger: LedgerEntry[], settings: RewardSettings): WorkspaceMetrics {
  const totalXp = ledger.filter(entry => entry.account === 'XP').reduce((sum, entry) => sum + entry.amount, 0);
  const totalCoin = ledger.filter(entry => entry.account === 'COIN').reduce((sum, entry) => sum + entry.amount, 0);
  const perLevel = Math.max(1, settings.xpPerLevel);
  const level = Math.floor(Math.max(0, totalXp) / perLevel) + 1;
  const levelProgress = Math.round((Math.max(0, totalXp) % perLevel) / perLevel * 100);

  const minutesByDay = new Map<string, number>();
  const activeDays = new Set<string>();
  for (const log of logs) {
    const date = new Date(log.createdAt);
    if (Number.isNaN(date.getTime())) continue;
    const key = dayKey(date);
    activeDays.add(key);
    minutesByDay.set(key, (minutesByDay.get(key) ?? 0) + (log.minutes ?? 0));
  }

  const today = new Date();
  const weekBars: WorkspaceMetrics['weekBars'] = [];
  let weekMinutes = 0;
  for (let offset = 6; offset >= 0; offset--) {
    const date = new Date(today);
    date.setDate(today.getDate() - offset);
    const minutes = minutesByDay.get(dayKey(date)) ?? 0;
    weekMinutes += minutes;
    weekBars.push({ day: WEEKDAYS[date.getDay()], value: minutes, label: `${minutes}m` });
  }
  const peak = Math.max(1, ...weekBars.map(bar => bar.value));
  for (const bar of weekBars) bar.value = Math.round(bar.value / peak * 100);

  const cursor = new Date(today);
  if (!activeDays.has(dayKey(cursor))) cursor.setDate(cursor.getDate() - 1);
  let streak = 0;
  while (activeDays.has(dayKey(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  const evidenceCount = logs.filter(log => Boolean(log.output) || typeof log.quizScore === 'number').length;
  return { totalXp, totalCoin, level, levelProgress, streak, weekMinutes, evidenceCount, weekBars };
}

export async function loadWorkspace(db: Database, owner: string): Promise<WorkspaceState> {
  const taskRows = await db.prepare("SELECT id,title,subtitle,scheduled_time,duration,category,xp,coin,status,date FROM tasks WHERE user_id=? ORDER BY CASE WHEN scheduled_time='' THEN 1 ELSE 0 END,scheduled_time,created_at").all(owner) as Row[];
  let hasCurrent = false;
  const tasks: WorkspaceTask[] = taskRows.map(row => {
    let status: TaskStatus = row.status === 'done' ? 'done' : 'upcoming';
    if (status === 'upcoming' && !hasCurrent) { status = 'current'; hasCurrent = true; }
    return {
      id: String(row.id), title: String(row.title), subtitle: String(row.subtitle ?? ''),
      time: String(row.scheduled_time ?? ''), duration: String(row.duration ?? ''),
      kind: kindOf(row.category), xp: Number(row.xp ?? 0), coin: Number(row.coin ?? 0),
      status, date: String(row.date ?? ''),
    };
  });

  const planRows = await db.prepare('SELECT id,plan_type,title,description,progress,horizon,status,position FROM workspace_plans WHERE user_id=? ORDER BY plan_type,position,id').all(owner) as Row[];
  const plans: WorkspacePlan[] = planRows.map(row => ({
    id: String(row.id), type: row.plan_type === 'intent' ? 'intent' : 'goal',
    title: String(row.title), description: String(row.description ?? ''),
    progress: Number(row.progress ?? 0), horizon: String(row.horizon ?? ''),
    status: String(row.status ?? ''), position: Number(row.position ?? 0),
  }));

  const logRows = await db.prepare('SELECT * FROM learning_logs WHERE user_id=? ORDER BY occurred_at DESC LIMIT 300').all(owner) as Row[];
  const logs: LearningLog[] = logRows.map(row => ({
    id: String(row.id), text: String(row.text), topic: String(row.topic ?? ''),
    kind: row.kind ? kindOf(row.kind) : undefined,
    minutes: row.minutes == null ? undefined : Number(row.minutes),
    output: row.output ? String(row.output) : undefined,
    intent: (['quick_log', 'plan_today', 'review'].includes(String(row.intent)) ? String(row.intent) : 'quick_log') as LearningLog['intent'],
    xp: Number(row.xp ?? 0), coin: Number(row.coin ?? 0),
    createdAt: String(row.occurred_at),
    mode: (['llm', 'demo', 'pending'].includes(String(row.mode)) ? String(row.mode) : 'demo') as LearningLog['mode'],
    quizId: row.quiz_id ? String(row.quiz_id) : undefined,
    quizScore: row.quiz_score == null ? undefined : Number(row.quiz_score),
    quizRewarded: Number(row.quiz_rewarded ?? 0) === 1,
  }));

  const ledgerRows = await db.prepare('SELECT id,account,amount,reason,occurred_at FROM ledger_entries WHERE user_id=? ORDER BY occurred_at DESC,rowid DESC LIMIT 60').all(owner) as Row[];
  const ledger: LedgerEntry[] = ledgerRows.map(row => ({
    id: String(row.id), account: row.account === 'COIN' ? 'COIN' : 'XP',
    amount: Number(row.amount ?? 0), reason: String(row.reason), occurredAt: String(row.occurred_at),
  }));

  const settings = await loadSettings(db, owner);
  // 余额必须用全部流水聚合；展示用的 ledger 只保留最近 60 条。
  return { tasks, plans, logs, ledger, settings, metrics: computeMetrics(logs, await allLedger(db, owner), settings) };
}

// 余额按全部流水聚合，展示用的 ledger 只取最近 60 条。
async function allLedger(db: Database, owner: string): Promise<LedgerEntry[]> {
  const rows = await db.prepare('SELECT id,account,amount,reason,occurred_at FROM ledger_entries WHERE user_id=?').all(owner) as Row[];
  return rows.map(row => ({
    id: String(row.id), account: row.account === 'COIN' ? 'COIN' : 'XP',
    amount: Number(row.amount ?? 0), reason: String(row.reason), occurredAt: String(row.occurred_at),
  }));
}

export async function applyWorkspaceAction(db: Database, owner: string, body: Record<string, unknown>) {
  const action = String(body.action ?? '');
  const settings = await loadSettings(db, owner);
  const now = new Date().toISOString();
  const today = dayKey(new Date());

  if (action === 'upsertTask') {
    const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
    const title = required(body.title, '任务标题', 160);
    const subtitle = optional(body.subtitle, '', 300);
    const time = optional(body.time, '', 20);
    const duration = optional(body.duration, '', 20);
    const kind = kindOf(body.kind);
    const xp = amount(body.xp, settings.taskXp);
    const coin = amount(body.coin, settings.taskCoin);
    const date = optional(body.date, today, 10);
    const existing = await db.prepare('SELECT id FROM tasks WHERE id=? AND user_id=?').get(id, owner);
    if (existing) {
      await db.prepare('UPDATE tasks SET title=?,subtitle=?,scheduled_time=?,duration=?,category=?,xp=?,coin=?,date=?,updated_at=? WHERE id=? AND user_id=?')
        .run(title, subtitle, time, duration, kind, xp, coin, date, now, id, owner);
    } else {
      await db.prepare('INSERT INTO tasks(id,user_id,title,subtitle,scheduled_time,duration,category,xp,coin,status,date,external_id,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, owner, title, subtitle, time, duration, kind, xp, coin, 'upcoming', date, null, now, now);
    }
    return;
  }

  if (action === 'setTaskStatus') {
    const id = required(body.id, '任务标识', 100);
    const row = await db.prepare('SELECT id,title,xp,coin,status FROM tasks WHERE id=? AND user_id=?').get(id, owner) as Row | undefined;
    if (!row) throw new DomainError('任务不存在。', 404);
    const next = body.status === 'done' ? 'done' : 'upcoming';
    if (next === row.status) return;
    await db.prepare('UPDATE tasks SET status=?,updated_at=? WHERE id=? AND user_id=?').run(next, now, id, owner);
    const sign = next === 'done' ? 1 : -1;
    const reason = `${next === 'done' ? '完成' : '撤销'} · ${String(row.title)}`;
    await addLedger(db, owner, 'XP', sign * Number(row.xp ?? 0), reason, `task:${id}`, now);
    await addLedger(db, owner, 'COIN', sign * Number(row.coin ?? 0), reason, `task:${id}`, now);
    return;
  }

  if (action === 'deleteTask') {
    const id = required(body.id, '任务标识', 100);
    await db.prepare('DELETE FROM ledger_entries WHERE user_id=? AND source_id=?').run(owner, `task:${id}`);
    await db.prepare('DELETE FROM tasks WHERE id=? AND user_id=?').run(id, owner);
    return;
  }

  if (action === 'upsertPlan') {
    const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
    const type: PlanType = body.type === 'intent' ? 'intent' : 'goal';
    const title = required(body.title, '标题', 160);
    const description = optional(body.description, '', 300);
    const progress = amount(body.progress, 0, 0, 100);
    const horizon = optional(body.horizon, '', 40);
    const status = optional(body.status, '进行中', 40);
    const position = amount(body.position, 0, 0, 99);
    await db.prepare('INSERT INTO workspace_plans(id,user_id,plan_type,title,description,progress,horizon,status,position) VALUES(?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET plan_type=excluded.plan_type,title=excluded.title,description=excluded.description,progress=excluded.progress,horizon=excluded.horizon,status=excluded.status,position=excluded.position')
      .run(id, owner, type, title, description, progress, horizon, status, position);
    return;
  }

  if (action === 'deletePlan') {
    await db.prepare('DELETE FROM workspace_plans WHERE id=? AND user_id=?').run(required(body.id, '计划标识', 100), owner);
    return;
  }

  if (action === 'addLog') {
    const id = typeof body.id === 'string' && body.id ? body.id : randomUUID();
    const text = required(body.text, '记录内容', 2000);
    const reason = `随手记录 · ${text.slice(0, 16)}`;
    await db.prepare('INSERT INTO learning_logs(id,user_id,text,topic,intent,xp,coin,mode,occurred_at) VALUES(?,?,?,?,?,?,?,?,?)')
      .run(id, owner, text, text.slice(0, 40), 'quick_log', settings.quickLogXp, settings.quickLogCoin, 'pending', now);
    await addLedger(db, owner, 'XP', settings.quickLogXp, reason, `log:${id}`, now);
    await addLedger(db, owner, 'COIN', settings.quickLogCoin, reason, `log:${id}`, now);
    return;
  }

  if (action === 'updateLog') {
    const id = required(body.id, '记录标识', 100);
    const row = await db.prepare('SELECT id FROM learning_logs WHERE id=? AND user_id=?').get(id, owner);
    if (!row) throw new DomainError('记录不存在。', 404);
    const intent = ['quick_log', 'plan_today', 'review'].includes(String(body.intent)) ? String(body.intent) : 'quick_log';
    const mode = ['llm', 'demo', 'pending'].includes(String(body.mode)) ? String(body.mode) : 'demo';
    await db.prepare('UPDATE learning_logs SET topic=?,kind=?,minutes=?,output=?,intent=?,mode=? WHERE id=? AND user_id=?')
      .run(optional(body.topic, '', 120), body.kind ? kindOf(body.kind) : null,
        typeof body.minutes === 'number' ? amount(body.minutes, 0, 0, 1440) : null,
        body.output ? optional(body.output, '', 2000) : null, intent, mode, id, owner);
    return;
  }

  if (action === 'rewardQuiz') {
    const id = required(body.id, '记录标识', 100);
    const score = amount(body.score, 0, 0, 100);
    const row = await db.prepare('SELECT id,quiz_rewarded FROM learning_logs WHERE id=? AND user_id=?').get(id, owner) as Row | undefined;
    if (!row) throw new DomainError('记录不存在。', 404);
    await db.prepare('UPDATE learning_logs SET quiz_score=?,quiz_rewarded=1 WHERE id=? AND user_id=?').run(score, id, owner);
    if (Number(row.quiz_rewarded ?? 0) === 1) return;
    const bonus = score >= settings.quizHighScore ? settings.quizHighXp : score >= settings.quizMidScore ? settings.quizMidXp : settings.quizLowXp;
    const coin = Math.max(1, Math.round(bonus / Math.max(1, settings.quizCoinDivisor)));
    const reason = `理解测验 · ${score} 分`;
    await addLedger(db, owner, 'XP', bonus, reason, `log:${id}`, now);
    await addLedger(db, owner, 'COIN', coin, reason, `log:${id}`, now);
    return;
  }

  if (action === 'deleteLog') {
    const id = required(body.id, '记录标识', 100);
    await db.prepare('DELETE FROM ledger_entries WHERE user_id=? AND source_id=?').run(owner, `log:${id}`);
    await db.prepare('DELETE FROM learning_logs WHERE id=? AND user_id=?').run(id, owner);
    return;
  }

  if (action === 'saveSettings') {
    const next = { ...DEFAULT_REWARDS };
    for (const key of Object.keys(DEFAULT_REWARDS) as Array<keyof RewardSettings>) {
      next[key] = amount(body[key], DEFAULT_REWARDS[key], 0, /score/i.test(key) ? 100 : 10_000);
    }
    next.xpPerLevel = Math.max(1, next.xpPerLevel);
    next.quizCoinDivisor = Math.max(1, next.quizCoinDivisor);
    await db.prepare('INSERT INTO workspace_settings(user_id,key,value) VALUES(?,?,?) ON CONFLICT(user_id,key) DO UPDATE SET value=excluded.value')
      .run(owner, 'rewards', JSON.stringify(next));
    return;
  }

  if (action === 'clearWorkspace') {
    for (const table of ['ledger_entries', 'learning_logs', 'workspace_plans', 'workspace_settings', 'tasks']) {
      await db.prepare(`DELETE FROM ${table} WHERE user_id=?`).run(owner);
    }
    return;
  }

  if (action === 'importLogs') {
    const records = Array.isArray(body.records) ? body.records as Record<string, unknown>[] : [];
    for (const record of records) {
      if (!record || typeof record.text !== 'string' || !record.text.trim()) continue;
      // 旧版本内置的演示日志不迁移，避免把虚构内容写进真实数据。
      if (typeof record.id === 'string' && /^log-080[89]|^demo/i.test(record.id)) continue;
      const id = typeof record.id === 'string' && record.id ? record.id : randomUUID();
      const existing = await db.prepare('SELECT id FROM learning_logs WHERE id=? AND user_id=?').get(id, owner);
      if (existing) continue;
      const text = String(record.text).slice(0, 2000);
      const xp = amount(record.xp, settings.quickLogXp);
      const coin = amount(record.coin, settings.quickLogCoin);
      await db.prepare('INSERT INTO learning_logs(id,user_id,text,topic,kind,minutes,output,intent,xp,coin,mode,occurred_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, owner, text, optional(record.topic, text.slice(0, 40), 120),
          record.kind ? kindOf(record.kind) : null,
          typeof record.minutes === 'number' ? amount(record.minutes, 0, 0, 1440) : null,
          record.output ? optional(record.output, '', 2000) : null, 'quick_log', xp, coin, 'demo', now);
      await addLedger(db, owner, 'XP', xp, `导入历史记录 · ${text.slice(0, 16)}`, `log:${id}`, now);
      await addLedger(db, owner, 'COIN', coin, `导入历史记录 · ${text.slice(0, 16)}`, `log:${id}`, now);
    }
    return;
  }

  throw new DomainError('不支持的操作。');
}
