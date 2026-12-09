import React, { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Clock, Flame, Send, Target, TrendingUp } from 'lucide-react';
import { api } from '../api';
import type { BoardAnalytics } from '../types';
import { PRIORITY_META } from '../utils';
import { useToast } from './Toast';

interface Props {
  boardId: string;
  syncTick?: number;
  onOpenCard: (cardId: string) => void;
}

export const AnalyticsView: React.FC<Props> = ({ boardId, syncTick = 0, onOpenCard }) => {
  const [data, setData] = useState<BoardAnalytics | null>(null);
  const [sending, setSending] = useState<string | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    api.getAnalytics(boardId).then(setData).catch(() => {});
  }, [boardId, syncTick]);

  if (!data) {
    return <div style={{ color: 'var(--text-muted)' }}>Загрузка аналитики...</div>;
  }

  const sendDigest = async (mode: 'morning' | 'evening') => {
    setSending(mode);
    try {
      await api.sendDigest(boardId, mode);
      toast(mode === 'morning' ? 'Утренний дайджест отправлен в Telegram!' : 'Вечерний итог отправлен в Telegram!', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setSending(null);
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16, maxWidth: 1100 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
        <h2 style={{ margin: 0, fontSize: 16 }}>Аналитика и эффективность смены</h2>
        <div style={{ display: 'flex', gap: 8 }}>
          <button className="btn btn-sm" disabled={sending !== null} onClick={() => sendDigest('morning')}>
            <Send size={13} /> {sending === 'morning' ? 'Отправка...' : 'Утренний дайджест в TG'}
          </button>
          <button className="btn btn-sm" disabled={sending !== null} onClick={() => sendDigest('evening')}>
            <Send size={13} /> {sending === 'evening' ? 'Отправка...' : 'Вечерний итог в TG'}
          </button>
        </div>
      </div>

      {/* KPI cards */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 }}>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <TrendingUp size={13} /> Активных задач
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{data.total_active}</div>
        </div>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--accent)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Target size={13} /> В фокусе дня
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{data.focus_count}</div>
        </div>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--danger)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Clock size={13} /> Просрочено
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4, color: data.overdue_count ? 'var(--danger)' : undefined }}>
            {data.overdue_count}
          </div>
        </div>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--warn)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <Flame size={13} /> Застряло (&gt;{data.stagnation_days} дн.)
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4, color: data.stagnant_count ? 'var(--warn)' : undefined }}>
            {data.stagnant_count}
          </div>
        </div>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--success)', fontSize: 11, display: 'flex', alignItems: 'center', gap: 5 }}>
            <CheckCircle2 size={13} /> Закрыто за 7 дн.
          </div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{data.closed_last_7_days}</div>
        </div>
        <div className="kanban-card" style={{ cursor: 'default' }}>
          <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Среднее время (ч)</div>
          <div style={{ fontSize: 24, fontWeight: 700, marginTop: 4 }}>{data.avg_cycle_hours}</div>
        </div>
      </div>

      {/* By Assignee */}
      <div className="table-wrap">
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', fontWeight: 600 }}>
          Загрузка по команде
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Сотрудник</th>
              <th>Активные</th>
              <th>Готово</th>
              <th>Просрочено</th>
            </tr>
          </thead>
          <tbody>
            {data.by_assignee.map((u) => (
              <tr key={u.user_id}>
                <td>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                    <span className="avatar" style={{ background: u.avatar_color, marginLeft: 0 }}>
                      {u.name[0]?.toUpperCase()}
                    </span>
                    <b>{u.name}</b>
                  </span>
                </td>
                <td>{u.active_count}</td>
                <td style={{ color: 'var(--success)' }}>{u.done_count}</td>
                <td style={{ color: u.overdue_count ? 'var(--danger)' : 'var(--text-dim)' }}>{u.overdue_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Stagnant cards */}
      <div className="table-wrap">
        <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--border)', fontWeight: 600, display: 'flex', alignItems: 'center', gap: 6 }}>
          <AlertTriangle size={14} color="var(--warn)" /> Застрявшие задачи (без движения более {data.stagnation_days} дн.)
        </div>
        {data.stagnant_cards.length === 0 ? (
          <div style={{ padding: 14, color: 'var(--text-muted)' }}>Застрявших задач нет — отличный темп!</div>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Задача</th>
                <th>Колонка</th>
                <th>Дней без движения</th>
                <th>Приоритет</th>
              </tr>
            </thead>
            <tbody>
              {data.stagnant_cards.map((sc) => (
                <tr key={sc.id} style={{ cursor: 'pointer' }} onClick={() => onOpenCard(sc.id)}>
                  <td style={{ fontWeight: 500 }}>{sc.title}</td>
                  <td>{sc.column_name}</td>
                  <td>
                    <span className="due-badge soon">{sc.days_in_column} дн.</span>
                  </td>
                  <td>
                    <span className="prio-dot" style={{ background: PRIORITY_META[sc.priority]?.color }} />{' '}
                    {PRIORITY_META[sc.priority]?.label}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};
