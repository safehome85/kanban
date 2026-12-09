import React, { useState } from 'react';
import { Clock, Plus, Sparkles } from 'lucide-react';
import type { CardItem, Column, User } from '../types';
import { PRIORITY_META, formatDueShort, getDueStatus } from '../utils';

interface Props {
  columns: Column[];
  cards: CardItem[];
  users: User[];
  currentUser: User;
  onOpenCard: (cardId: string) => void;
  onQuickCreate: (columnId: string, title: string, extra?: Record<string, any>) => Promise<void>;
  onOpenAiModal: () => void;
}

export const SupervisorView: React.FC<Props> = ({
  columns,
  cards,
  users,
  currentUser,
  onOpenCard,
  onQuickCreate,
  onOpenAiModal,
}) => {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('high');
  const [assigneeId, setAssigneeId] = useState('');
  const [dueDate, setDueDate] = useState('');

  const colMap = new Map(columns.map((c) => [c.id, c]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const visibleCards = cards.filter((c) => {
    if (scope === 'mine') {
      return c.creator_id === currentUser.id || c.assignee_ids.includes(currentUser.id);
    }
    return true;
  });

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !columns[0]) return;
    await onQuickCreate(columns[0].id, title.trim(), {
      description: description.trim(),
      priority,
      assignee_ids: assigneeId ? [assigneeId] : [],
      due_date: dueDate ? new Date(dueDate).toISOString() : null,
      scale: 'ops',
    });
    setTitle('');
    setDescription('');
    setAssigneeId('');
    setDueDate('');
  };

  return (
    <div style={{ maxWidth: 960, display: 'flex', flexDirection: 'column', gap: 14 }}>
      <div className="kanban-card" style={{ cursor: 'default', padding: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10, flexWrap: 'wrap', gap: 8 }}>
          <div>
            <b style={{ fontSize: 15 }}>Портал супервайзера</b>
            <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
              Быстрая постановка задачи команде 1-й линии и контроль статусов без лишних деталей
            </div>
          </div>
          <button className="btn btn-primary btn-sm" onClick={onOpenAiModal}>
            <Sparkles size={14} /> Поставить из текста (AI)
          </button>
        </div>

        <form onSubmit={handleCreate} style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <input
              className="input"
              style={{ flex: 1, minWidth: 220 }}
              placeholder="Суть задачи или поручения..."
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
            />
            <select className="select" style={{ width: 150 }} value={priority} onChange={(e) => setPriority(e.target.value)}>
              <option value="urgent">Срочно</option>
              <option value="high">Высокий</option>
              <option value="medium">Средний</option>
              <option value="low">Низкий</option>
            </select>
            <select className="select" style={{ width: 170 }} value={assigneeId} onChange={(e) => setAssigneeId(e.target.value)}>
              <option value="">Исполнитель...</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            <input
              className="input"
              style={{ width: 190 }}
              type="datetime-local"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              title="Дедлайн"
            />
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
            <textarea
              className="textarea"
              style={{ flex: 1, minWidth: 220, minHeight: 54 }}
              placeholder="Описание, детали, ссылки..."
              value={description}
              onChange={(e) => setDescription(e.target.value)}
            />
            <button className="btn btn-primary" type="submit" style={{ height: 36 }}>
              <Plus size={14} /> Поставить заявку
            </button>
          </div>
        </form>
      </div>

      <div style={{ display: 'flex', gap: 8 }}>
        <button className={`btn btn-sm ${scope === 'mine' ? 'btn-primary' : ''}`} onClick={() => setScope('mine')}>
          Мои задачи ({cards.filter((c) => c.creator_id === currentUser.id || c.assignee_ids.includes(currentUser.id)).length})
        </button>
        <button className={`btn btn-sm ${scope === 'all' ? 'btn-primary' : ''}`} onClick={() => setScope('all')}>
          Вся доска ({cards.length})
        </button>
      </div>

      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th>Задача</th>
              <th>Статус</th>
              <th>Приоритет</th>
              <th>Исполнитель</th>
              <th>Дедлайн</th>
            </tr>
          </thead>
          <tbody>
            {visibleCards.map((c) => {
              const col = colMap.get(c.column_id);
              const dueStatus = getDueStatus(c.due_date, c.is_due_completed, Boolean(col?.is_done_column));
              return (
                <tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => onOpenCard(c.id)}>
                  <td style={{ fontWeight: 500 }}>{c.title}</td>
                  <td>
                    {col && (
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className="col-dot" style={{ background: col.color }} />
                        {col.name}
                      </span>
                    )}
                  </td>
                  <td>
                    <span className="prio-dot" style={{ background: PRIORITY_META[c.priority]?.color }} />{' '}
                    {PRIORITY_META[c.priority]?.label}
                  </td>
                  <td>
                    {c.assignee_ids.length
                      ? c.assignee_ids.map((uid) => userMap.get(uid)?.name).filter(Boolean).join(', ')
                      : 'Не назначен'}
                  </td>
                  <td>
                    {c.due_date ? (
                      <span className={`due-badge ${dueStatus}`}>
                        <Clock size={11} /> {formatDueShort(c.due_date)}
                      </span>
                    ) : (
                      '—'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};
