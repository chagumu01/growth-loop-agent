'use client';

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, CircleHelp, X } from 'lucide-react';

type TipTarget = '今日' | '记录' | '课程' | '学习记忆' | '行动与计划';
type Tip = { title: string; body: string; tab: TipTarget; selector: string };

const TIPS: Tip[] = [
  {
    title: '随手记一条事实',
    body: '就在当前页面输入「完成了 30 分钟 RAG 混合检索学习，输出：能说出关键词与向量两路召回」。记录会写入本机 SQLite；带上「输出：」后面才会出现测验按钮。',
    tab: '今日',
    selector: '[data-tour="quick-log"]',
  },
  {
    title: '给记录做理解测验',
    body: '已经切到「记录」页。找到刚才那条，点卡片上的「再测一次」，答完提交。评分会标出来源是 LLM 还是规则，分数进入本机结算流水。',
    tab: '记录',
    selector: '[data-tour="records"]',
  },
  {
    title: '把反馈沉淀进学习记忆',
    body: '已经切到「课程」页。生成一节课，打开章节做完课后题，点评分卡下方的「确认保存反馈到学习记忆」。相同反馈按内容 SHA-256 去重。',
    tab: '课程',
    selector: '[data-tour="course"]',
  },
  {
    title: '检索还没掌握的点',
    body: '已经切到「学习记忆」页。在下面的问题框输入「哪些知识点我还没掌握？」，feedback 类记录会优先置顶，答案附原始记录引用。',
    tab: '学习记忆',
    selector: '[data-tour="memory-search"]',
  },
  {
    title: '把薄弱点变成行动',
    body: '已经切到「行动与计划」页。在「我想做什么」选「安排复习」，挑记录和日期，生成待确认操作后点确认，任务会进入今日时间轴。',
    tab: '行动与计划',
    selector: '[data-tour="actions-tool"]',
  },
];

const TOOLTIP_WIDTH = 320;
const TOOLTIP_HEIGHT = 220;

export default function TipsTour({ onNavigate }: { onNavigate: (tab: TipTarget) => void }) {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);
  const [box, setBox] = useState<{ top: number; left: number } | null>(null);
  const tip = TIPS[step];

  // 每次进入下一步都先切到目标页面，再把提示框锚定到该页的具体元素。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    let target: HTMLElement | null = null;
    let retries = 0;
    let retryTimer = 0;

    onNavigate(tip.tab);

    const updateBox = (el: HTMLElement) => {
      if (cancelled) return;
      const rect = el.getBoundingClientRect();
      let top = rect.bottom + 12;
      if (top + TOOLTIP_HEIGHT > window.innerHeight) top = Math.max(12, rect.top - TOOLTIP_HEIGHT - 12);
      const left = Math.max(12, Math.min(window.innerWidth - TOOLTIP_WIDTH - 12, rect.left + rect.width / 2 - TOOLTIP_WIDTH / 2));
      setBox({ top, left });
    };

    const anchor = () => {
      if (cancelled) return;
      const el = document.querySelector<HTMLElement>(tip.selector);
      if (!el) {
        // 面板可能是动态加载的，等它渲染出来再定位。
        if (retries++ < 40) retryTimer = window.setTimeout(anchor, 80);
        else setBox({ top: 120, left: 20 });
        return;
      }
      target = el;
      el.classList.add('tour-target');
      el.scrollIntoView({ block: 'center' });
      requestAnimationFrame(() => requestAnimationFrame(() => updateBox(el)));
    };

    anchor();
    const onViewportChange = () => { if (target) updateBox(target); };
    window.addEventListener('scroll', onViewportChange, true);
    window.addEventListener('resize', onViewportChange);
    return () => {
      cancelled = true;
      window.clearTimeout(retryTimer);
      window.removeEventListener('scroll', onViewportChange, true);
      window.removeEventListener('resize', onViewportChange);
      if (target) target.classList.remove('tour-target');
    };
  }, [open, step, tip.tab, tip.selector, onNavigate]);

  return <>
    <button className="help-link" onClick={() => { setStep(0); setBox(null); setOpen(true); }}><CircleHelp size={16} /> 使用小贴士</button>
    {open && <div className="tour-tooltip" role="dialog" aria-label="使用小贴士" style={{ top: box?.top ?? 120, left: box?.left ?? 20 }}>
      <div className="tips-tour-head">
        <span>{step + 1}/{TIPS.length} · {tip.tab}</span>
        <button className="tips-tour-close" aria-label="关闭使用小贴士" onClick={() => setOpen(false)}><X size={14} /></button>
      </div>
      <div className="tips-tour-progress" aria-hidden="true">{TIPS.map((_, index) => <i key={index} className={index <= step ? 'is-on' : ''} />)}</div>
      <div className="tips-tour-body"><h3>{tip.title}</h3><p>{tip.body}</p></div>
      <div className="tips-tour-actions">
        <button type="button" className="quiet-button" disabled={step === 0} onClick={() => setStep(current => Math.max(0, current - 1))}><ChevronLeft size={13} /> 上一步</button>
        <button type="button" className="quiet-button" onClick={() => setOpen(false)}>跳过</button>
        {step < TIPS.length - 1
          ? <button type="button" className="primary-button" onClick={() => setStep(current => Math.min(TIPS.length - 1, current + 1))}>下一步 <ChevronRight size={14} /></button>
          : <button type="button" className="primary-button" onClick={() => setOpen(false)}>完成</button>}
      </div>
    </div>}
  </>;
}
