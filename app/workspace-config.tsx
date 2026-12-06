'use client';

import { useState } from 'react';
import { DEFAULT_REWARDS, REWARD_LABELS, TASK_KINDS, TASK_KIND_LABELS } from '@/lib/workspace/types';
import type { PlanType, RewardSettings, TaskKind, WorkspacePlan, WorkspaceState, WorkspaceTask } from '@/lib/workspace/types';

type Action = (body: Record<string, unknown>) => Promise<void>;
type TaskValues = {
  id?: string; title: string; subtitle: string; time: string; duration: string;
  kind: TaskKind; xp: number; coin: number;
};
type PlanValues = {
  id?: string; type: PlanType; title: string; description: string;
  progress: number; horizon: string; status: string; position: number;
};

export default function WorkspaceConfig({ state, onAction, onNavigate }: {
  state: WorkspaceState;
  onAction: Action;
  onNavigate: (tab: '行动与计划' | '学习记忆') => void;
}) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [taskDraft, setTaskDraft] = useState<WorkspaceTask | 'new' | null>(null);
  const [goalDraft, setGoalDraft] = useState<WorkspacePlan | 'new' | null>(null);
  const [intentDraft, setIntentDraft] = useState<WorkspacePlan | 'new' | null>(null);

  async function run(body: Record<string, unknown>, success: string) {
    if (busy) return;
    setBusy(true); setMessage('');
    try {
      await onAction(body);
      setMessage(success);
      setTaskDraft(null); setGoalDraft(null); setIntentDraft(null);
    } catch (error) { setMessage(error instanceof Error ? error.message : '保存失败，请重试。'); }
    finally { setBusy(false); }
  }

  async function importLegacy() {
    let records: unknown;
    try { records = JSON.parse(window.localStorage.getItem('growth-loop.logs.v2') || '[]'); }
    catch { setMessage('本机历史记录格式无效。'); return; }
    if (!Array.isArray(records)) { setMessage('本机历史记录格式无效。'); return; }
    await run({ action: 'importLogs', records }, `已提交 ${records.length} 条历史记录，重复项自动跳过。`);
  }

  const goals = state.plans.filter(plan => plan.type === 'goal');
  const intents = state.plans.filter(plan => plan.type === 'intent');

  return <section className="workspace-page cloud-workspace" aria-label="本机数据与配置">
    <section className="panel cloud-card">
      <h2>数据只保存在这台设备</h2>
      <p>工作台里的任务、周目标、随手记录和积分结算都写入本机 SQLite（.data/memory.sqlite），没有演示数据。下面可以直接修改这些内容。</p>
      <p className="config-summary">当前：{state.tasks.length} 个任务 · {state.plans.length} 条计划 · {state.logs.length} 条记录 · {state.ledger.length} 条结算流水</p>
      <p><button type="button" className="quiet-button" onClick={() => onNavigate('行动与计划')}>行动与计划 →</button>{' '}<button type="button" className="quiet-button" onClick={() => onNavigate('学习记忆')}>学习记忆 →</button></p>
    </section>

    <p className="cloud-status" role="status" aria-live="polite">{busy ? '正在保存…' : message}</p>

    <details className="config-section" open>
      <summary>今日任务 <span>{state.tasks.length} 项</span></summary>
      <p className="config-hint">在「行动与计划」里确认创建的任务也会出现在这里和今日时间轴。勾选完成时写入真实结算流水，撤销会冲正。</p>
      <div className="config-list">
        {!state.tasks.length && <p className="config-empty">还没有任务，用下面的表单添加第一条。</p>}
        {state.tasks.map(task => <div className="config-row" key={task.id}>
          <div><strong>{task.title}</strong><span>{task.time || '未排时间'} · {TASK_KIND_LABELS[task.kind]} · +{task.xp} XP / +{task.coin} COIN · {task.status === 'done' ? '已完成' : '待完成'}</span></div>
          <button type="button" className="quiet-button" disabled={busy} onClick={() => setTaskDraft(task)}>编辑</button>
          <button type="button" className="quiet-button" disabled={busy} onClick={() => void run({ action: 'deleteTask', id: task.id }, '任务已删除。')}>删除</button>
        </div>)}
      </div>
      {taskDraft === null ? <button type="button" className="primary-button" onClick={() => setTaskDraft('new')}>+ 添加任务</button>
        : <TaskEditor key={taskDraft === 'new' ? 'task-new' : taskDraft.id} initial={taskDraft === 'new' ? null : taskDraft} busy={busy}
            onCancel={() => setTaskDraft(null)} onSave={values => void run({ action: 'upsertTask', ...values }, '任务已保存到本机 SQLite。')} />}
    </details>

    <details className="config-section">
      <summary>长期目标 <span>{goals.length} 条</span></summary>
      <div className="config-list">
        {!goals.length && <p className="config-empty">还没有长期目标，计划页会显示空状态。</p>}
        {goals.map(plan => <PlanRow key={plan.id} plan={plan} busy={busy}
          onEdit={() => setGoalDraft(plan)} onDelete={() => void run({ action: 'deletePlan', id: plan.id }, '目标已删除。')} />)}
      </div>
      {goalDraft === null ? <button type="button" className="primary-button" onClick={() => setGoalDraft('new')}>+ 添加目标</button>
        : <PlanEditor key={goalDraft === 'new' ? 'goal-new' : goalDraft.id} type="goal" initial={goalDraft === 'new' ? null : goalDraft} busy={busy}
            onCancel={() => setGoalDraft(null)} onSave={values => void run({ action: 'upsertPlan', ...values }, '目标已保存到本机 SQLite。')} />}
    </details>

    <details className="config-section">
      <summary>本周只做三件事 <span>{intents.length} 条</span></summary>
      <div className="config-list">
        {!intents.length && <p className="config-empty">还没有周意图，计划页会显示空状态。</p>}
        {intents.map(plan => <PlanRow key={plan.id} plan={plan} busy={busy}
          onEdit={() => setIntentDraft(plan)} onDelete={() => void run({ action: 'deletePlan', id: plan.id }, '周意图已删除。')} />)}
      </div>
      {intentDraft === null ? <button type="button" className="primary-button" onClick={() => setIntentDraft('new')}>+ 添加周意图</button>
        : <PlanEditor key={intentDraft === 'new' ? 'intent-new' : intentDraft.id} type="intent" initial={intentDraft === 'new' ? null : intentDraft} busy={busy}
            onCancel={() => setIntentDraft(null)} onSave={values => void run({ action: 'upsertPlan', ...values }, '周意图已保存到本机 SQLite。')} />}
    </details>

    <details className="config-section">
      <summary>结算规则 <span>可配置</span></summary>
      <p className="config-hint">保存后已写入的流水保持不变，余额不会变化；等级与本级进度按当前「每级所需 XP」重新换算，新动作的发放额按新规则计算。</p>
      <RewardEditor key={JSON.stringify(state.settings)} settings={state.settings} busy={busy} onSave={values => void run({ action: 'saveSettings', ...values }, '结算规则已保存。')} />
      <p className="config-hint">当前余额：{state.metrics.totalXp} XP · {state.metrics.totalCoin} COIN · Lv.{state.metrics.level}（本级进度 {state.metrics.levelProgress}%）</p>
    </details>

    <details className="config-section">
      <summary>数据管理</summary>
      <p className="config-hint">旧版本把随手记录放在浏览器 localStorage，可在这里导入 SQLite：跳过演示日志、按记录 ID 去重，重跑不会重复发放积分；导入记录的时间统一记为导入时刻。</p>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => void importLegacy()}>导入本机历史记录</button>
      <p className="config-hint">清空会删除工作台任务、计划、记录、结算流水与自定义规则；学习记忆（records 表）不受影响。</p>
      <button type="button" className="quiet-button" disabled={busy} onClick={() => {
        if (window.confirm('确定清空本机工作台数据？此操作无法撤销。')) void run({ action: 'clearWorkspace' }, '工作台数据已清空。');
      }}>清空工作台数据</button>
    </details>
  </section>;
}

function PlanRow({ plan, busy, onEdit, onDelete }: { plan: WorkspacePlan; busy: boolean; onEdit: () => void; onDelete: () => void }) {
  return <div className="config-row">
    <div><strong>{plan.title}</strong><span>{plan.description || '暂无说明'} · 进度 {plan.progress}% · 排序 {plan.position}</span></div>
    <button type="button" className="quiet-button" disabled={busy} onClick={onEdit}>编辑</button>
    <button type="button" className="quiet-button" disabled={busy} onClick={onDelete}>删除</button>
  </div>;
}

function TaskEditor({ initial, busy, onSave, onCancel }: { initial: WorkspaceTask | null; busy: boolean; onSave: (values: TaskValues) => void; onCancel: () => void }) {
  const [form, setForm] = useState<TaskValues>({
    ...(initial ? { id: initial.id } : {}),
    title: initial?.title ?? '', subtitle: initial?.subtitle ?? '', time: initial?.time ?? '',
    duration: initial?.duration ?? '', kind: initial?.kind ?? 'focus',
    xp: initial?.xp ?? DEFAULT_REWARDS.taskXp, coin: initial?.coin ?? DEFAULT_REWARDS.taskCoin,
  });
  function set<K extends keyof TaskValues>(key: K, value: TaskValues[K]) { setForm(current => ({ ...current, [key]: value })); }
  return <form className="config-form" onSubmit={event => { event.preventDefault(); onSave(form); }}>
    <label>标题<input required maxLength={160} value={form.title} onChange={event => set('title', event.target.value)} /></label>
    <label>说明<input maxLength={300} value={form.subtitle} onChange={event => set('subtitle', event.target.value)} /></label>
    <label>时间<input placeholder="09:30" maxLength={20} value={form.time} onChange={event => set('time', event.target.value)} /></label>
    <label>时长<input placeholder="25 min" maxLength={20} value={form.duration} onChange={event => set('duration', event.target.value)} /></label>
    <label>分类<select value={form.kind} onChange={event => set('kind', event.target.value as TaskKind)}>{TASK_KINDS.map(kind => <option key={kind} value={kind}>{TASK_KIND_LABELS[kind]}</option>)}</select></label>
    <label>XP<input type="number" min={0} max={10000} value={form.xp} onChange={event => set('xp', Number(event.target.value))} /></label>
    <label>COIN<input type="number" min={0} max={10000} value={form.coin} onChange={event => set('coin', Number(event.target.value))} /></label>
    <div className="config-form-actions"><button className="primary-button" disabled={busy}>保存任务</button><button type="button" className="quiet-button" onClick={onCancel}>取消</button></div>
  </form>;
}

function PlanEditor({ type, initial, busy, onSave, onCancel }: { type: PlanType; initial: WorkspacePlan | null; busy: boolean; onSave: (values: PlanValues) => void; onCancel: () => void }) {
  const [form, setForm] = useState<PlanValues>({
    ...(initial ? { id: initial.id } : {}), type,
    title: initial?.title ?? '', description: initial?.description ?? '',
    progress: initial?.progress ?? 0, horizon: initial?.horizon ?? '',
    status: initial?.status ?? '进行中', position: initial?.position ?? 0,
  });
  function set<K extends keyof PlanValues>(key: K, value: PlanValues[K]) { setForm(current => ({ ...current, [key]: value })); }
  return <form className="config-form" onSubmit={event => { event.preventDefault(); onSave(form); }}>
    <label>标题<input required maxLength={160} value={form.title} onChange={event => set('title', event.target.value)} /></label>
    <label>说明<input maxLength={300} value={form.description} onChange={event => set('description', event.target.value)} /></label>
    <label>{type === 'goal' ? '周期' : '序号说明'}<input placeholder={type === 'goal' ? '4 周目标' : '本周重点'} maxLength={40} value={form.horizon} onChange={event => set('horizon', event.target.value)} /></label>
    <label>状态<input maxLength={40} value={form.status} onChange={event => set('status', event.target.value)} /></label>
    {type === 'goal' && <label>进度 %<input type="number" min={0} max={100} value={form.progress} onChange={event => set('progress', Number(event.target.value))} /></label>}
    <label>排序<input type="number" min={0} max={99} value={form.position} onChange={event => set('position', Number(event.target.value))} /></label>
    <div className="config-form-actions"><button className="primary-button" disabled={busy}>保存</button><button type="button" className="quiet-button" onClick={onCancel}>取消</button></div>
  </form>;
}

function RewardEditor({ settings, busy, onSave }: { settings: RewardSettings; busy: boolean; onSave: (values: RewardSettings) => void }) {
  const [values, setValues] = useState<RewardSettings>(settings);
  return <form className="config-form config-rewards" onSubmit={event => { event.preventDefault(); onSave(values); }}>
    {(Object.keys(REWARD_LABELS) as Array<keyof RewardSettings>).map(key => <label key={key}>{REWARD_LABELS[key]}
      <input type="number" min={0} max={10000} value={values[key]}
        onChange={event => setValues(current => ({ ...current, [key]: Math.max(0, Number(event.target.value) || 0) }))} />
    </label>)}
    <div className="config-form-actions"><button className="primary-button" disabled={busy}>保存规则</button></div>
  </form>;
}
