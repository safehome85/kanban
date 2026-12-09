import React, { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { CardItem, Column } from '../types';
import { PRIORITY_META, getDueStatus } from '../utils';

interface Props {
  cards: CardItem[];
  columns: Column[];
  onOpenCard: (cardId: string) => void;
}

const WEEKDAYS = ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'];

export const CalendarView: React.FC<Props> = ({ cards, columns, onOpenCard }) => {
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });

  const colMap = new Map(columns.map((c) => [c.id, c]));

  const days = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const first = new Date(year, month, 1);
    const startOffset = (first.getDay() + 6) % 7; // Monday = 0
    const start = new Date(year, month, 1 - startOffset);
    const arr: Date[] = [];
    for (let i = 0; i < 42; i++) {
      arr.push(new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
    }
    return arr;
  }, [cursor]);

  const cardsByDay = useMemo(() => {
    const map = new Map<string, CardItem[]>();
    for (const c of cards) {
      if (!c.due_date) continue;
      const d = new Date(c.due_date);
      if (Number.isNaN(d.getTime())) continue;
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(c);
    }
    return map;
  }, [cards]);

  const todayKey = (() => {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  })();

  const monthLabel = cursor.toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' });
  const unscheduledCount = cards.filter((c) => !c.due_date).length;

  return (
    <div>
      <div className="calendar-header">
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <button
            className="btn btn-sm"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}
          >
            <ChevronLeft size={14} />
          </button>
          <b style={{ textTransform: 'capitalize', minWidth: 140, textAlign: 'center' }}>{monthLabel}</b>
          <button
            className="btn btn-sm"
            onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}
          >
            <ChevronRight size={14} />
          </button>
          <button
            className="btn btn-sm"
            onClick={() => {
              const d = new Date();
              setCursor(new Date(d.getFullYear(), d.getMonth(), 1));
            }}
          >
            Сегодня
          </button>
        </div>
        <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
          Задач без дедлайна: {unscheduledCount}
        </span>
      </div>

      <div className="calendar-grid">
        {WEEKDAYS.map((w) => (
          <div key={w} className="calendar-weekday">{w}</div>
        ))}
        {days.map((d) => {
          const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          const isOther = d.getMonth() !== cursor.getMonth();
          const isToday = key === todayKey;
          const dayCards = cardsByDay.get(key) || [];
          return (
            <div
              key={key}
              className={`calendar-cell ${isOther ? 'other-month' : ''} ${isToday ? 'today' : ''}`}
            >
              <div className="cal-day-num">{d.getDate()}</div>
              {dayCards.map((c) => {
                const col = colMap.get(c.column_id);
                const status = getDueStatus(c.due_date, c.is_due_completed, Boolean(col?.is_done_column));
                const borderColor =
                  status === 'overdue'
                    ? 'var(--danger)'
                    : status === 'done'
                    ? 'var(--success)'
                    : PRIORITY_META[c.priority]?.color || 'var(--accent)';
                return (
                  <div
                    key={c.id}
                    className="cal-task"
                    style={{ borderLeftColor: borderColor }}
                    onClick={() => onOpenCard(c.id)}
                    title={c.title}
                  >
                    {c.title}
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>

      {/* Mobile Day-by-Day List */}
      <div className="calendar-mobile-list">
        {days
          .filter((d) => d.getMonth() === cursor.getMonth())
          .map((d) => {
            const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
            const dayCards = cardsByDay.get(key) || [];
            if (dayCards.length === 0) return null;
            return (
              <div key={key} style={{ border: '1px solid var(--border)', borderRadius: 9, padding: 10, background: 'var(--bg-elevated)' }}>
                <div style={{ fontSize: 12, fontWeight: 700, color: key === todayKey ? 'var(--accent)' : 'var(--text-muted)', marginBottom: 6 }}>
                  {d.toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' })}
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {dayCards.map((c) => {
                    const col = colMap.get(c.column_id);
                    const status = getDueStatus(c.due_date, c.is_due_completed, Boolean(col?.is_done_column));
                    const borderColor =
                      status === 'overdue' ? 'var(--danger)' : status === 'done' ? 'var(--success)' : PRIORITY_META[c.priority]?.color || 'var(--accent)';
                    return (
                      <div key={c.id} className="cal-task" style={{ borderLeftColor: borderColor, whiteSpace: 'normal', padding: '6px 8px' }} onClick={() => onOpenCard(c.id)}>
                        {c.title}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
      </div>
    </div>
  );
};
