import type { Priority, TaskType } from './types';

export const PRIORITY_META: Record<Priority, { label: string; color: string; order: number }> = {
  urgent: { label: 'Срочно', color: '#ef4444', order: 0 },
  high: { label: 'Высокий', color: '#f97316', order: 1 },
  medium: { label: 'Средний', color: '#eab308', order: 2 },
  low: { label: 'Низкий', color: '#64748b', order: 3 },
  none: { label: 'Без приоритета', color: '#475569', order: 4 },
};

export const TASK_TYPE_META: Record<TaskType, { label: string; color: string }> = {
  task: { label: 'Задача', color: '#3b82f6' },
  bug: { label: 'Баг', color: '#ef4444' },
  feature: { label: 'Фича', color: '#10b981' },
  idea: { label: 'Идея', color: '#a855f7' },
  incident: { label: 'Инцидент', color: '#f97316' },
};

export function getDueStatus(dueDate: string | null, isCompleted: number, isDoneColumn = false): 'none' | 'done' | 'overdue' | 'soon' | 'normal' {
  if (!dueDate) return 'none';
  if (isCompleted || isDoneColumn) return 'done';
  const now = Date.now();
  const due = new Date(dueDate).getTime();
  if (Number.isNaN(due)) return 'none';
  if (due < now) return 'overdue';
  if (due - now < 1000 * 60 * 60 * 48) return 'soon';
  return 'normal';
}

export function isUrgentAttention(
  dueDate: string | null,
  isDueCompleted: number,
  isDoneColumn: boolean,
  isBacklog: boolean,
  columnChangedAt: string | null | undefined
): boolean {
  if (isDoneColumn) return false;
  if (dueDate && !isDueCompleted) {
    const due = new Date(dueDate).getTime();
    if (!Number.isNaN(due) && due - Date.now() <= 1000 * 60 * 60 * 48) {
      return true;
    }
  }
  if (!isBacklog && columnChangedAt) {
    const changed = new Date(columnChangedAt).getTime();
    if (!Number.isNaN(changed) && (Date.now() - changed) / 86400000 > 5) {
      return true;
    }
  }
  return false;
}

export function formatDueShort(dueDate: string | null): string {
  if (!dueDate) return '';
  const d = new Date(dueDate);
  if (Number.isNaN(d.getTime())) return dueDate.slice(0, 10);
  return d.toLocaleDateString('ru-RU', { day: '2-digit', month: 'short' });
}

export function formatDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function getInitials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || '?';
}
