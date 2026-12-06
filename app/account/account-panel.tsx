'use client';

import WorkspaceConfig from '../workspace-config';
import type { WorkspaceState } from '@/lib/workspace/types';

export default function AccountPanel({ state, onAction, onNavigate }: {
  state: WorkspaceState;
  onAction: (body: Record<string, unknown>) => Promise<void>;
  onNavigate: (tab: '行动与计划' | '学习记忆') => void;
}) {
  return <WorkspaceConfig state={state} onAction={onAction} onNavigate={onNavigate} />;
}
