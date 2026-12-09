import React, { useMemo, useState } from 'react';
import { ArrowUpDown, Clock } from 'lucide-react';
import type { CardItem, Column, Label, Priority, User } from '../types';
import { PRIORITY_META, TASK_TYPE_META, formatDueShort, getDueStatus, getInitials } from '../utils';

interface Props {
  columns: Column[];
  cards: CardItem[];
  labels: Label[];
  users: User[];
  onOpenCard: (cardId: string) => void;
  onBulkAction: (payload: any) => Promise<void>;
}

type SortField = 'title' | 'column' | 'priority' | 'due_date' | 'updated_at';

export const TableView: React.FC<Props> = ({
  columns,
  cards,
  labels,
  users,
  onOpenCard,
  onBulkAction,
}) => {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [sortField, setSortField] = useState<SortField>('updated_at');
  const [sortAsc, setSortAsc] = useState(false);

  const colMap = new Map(columns.map((c) => [c.id, c]));
  const labelMap = new Map(labels.map((l) => [l.id, l]));
  const userMap = new Map(users.map((u) => [u.id, u]));

  const sorted = useMemo(() => {
    const arr = [...cards];
    arr.sort((a, b) => {
      let cmp = 0;
      if (sortField === 'title') cmp = a.title.localeCompare(b.title);
      else if (sortField === 'column') {
        cmp = (colMap.get(a.column_id)?.position || 0) - (colMap.get(b.column_id)?.position || 0);
      } else if (sortField === 'priority') {
        cmp = (PRIORITY_META[a.priority]?.order ?? 9) - (PRIORITY_META[b.priority]?.order ?? 9);
      } else if (sortField === 'due_date') {
        cmp = (a.due_date || '9999').localeCompare(b.due_date || '9999');
      } else {
        cmp = (a.updated_at || '').localeCompare(b.updated_at || '');
      }
      return sortAsc ? cmp : -cmp;
    });
    return arr;
  }, [cards, sortField, sortAsc]);

  const toggleSort = (f: SortField) => {
    if (sortField === f) setSortAsc(!sortAsc);
    else {
      setSortField(f);
      setSortAsc(true);
    }
  };

  const toggleAll = () => {
    if (selectedIds.length === sorted.length) setSelectedIds([]);
    else setSelectedIds(sorted.map((c) => c.id));
  };

  const toggleOne = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const runBulk = async (patch: any) => {
    await onBulkAction({ card_ids: selectedIds, ...patch });
    setSelectedIds([]);
  };

  return (
    <div className="table-wrap">
      {selectedIds.length > 0 && (
        <div className="bulk-bar">
          <b>Выбрано: {selectedIds.length}</b>
          <select
            className="select filter-select"
            defaultValue=""
            onChange={(e) => e.target.value && runBulk({ column_id: e.target.value })}
          >
            <option value="">Переместить в колонку...</option>
            {columns.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
          <select
            className="select filter-select"
            defaultValue=""
            onChange={(e) => e.target.value && runBulk({ priority: e.target.value as Priority })}
          >
            <option value="">Приоритет...</option>
            {(['urgent', 'high', 'medium', 'low', 'none'] as Priority[]).map((p) => (
              <option key={p} value={p}>{PRIORITY_META[p].label}</option>
            ))}
          </select>
          <select
            className="select filter-select"
            defaultValue=""
            onChange={(e) => e.target.value && runBulk({ assign_user_id: e.target.value })}
          >
            <option value="">Назначить...</option>
            {users.map((u) => (
              <option key={u.id} value={u.id}>{u.name}</option>
            ))}
          </select>
          <button className="btn btn-sm btn-danger" onClick={() => runBulk({ is_archived: true })}>
            Архивировать
          </button>
          <button className="btn btn-sm" onClick={() => setSelectedIds([])}>
            Снять выделение
          </button>
        </div>
      )}

      <table className="data-table">
        <thead>
          <tr>
            <th style={{ width: 32 }}>
              <input
                type="checkbox"
                checked={sorted.length > 0 && selectedIds.length === sorted.length}
                onChange={toggleAll}
              />
            </th>
            <th onClick={() => toggleSort('title')}>
              Задача <ArrowUpDown size={11} />
            </th>
            <th onClick={() => toggleSort('column')}>
              Колонка <ArrowUpDown size={11} />
            </th>
            <th onClick={() => toggleSort('priority')}>
              Приоритет <ArrowUpDown size={11} />
            </th>
            <th>Тип / Метки</th>
            <th>Исполнители</th>
            <th onClick={() => toggleSort('due_date')}>
              Дедлайн <ArrowUpDown size={11} />
            </th>
          </tr>
        </thead>
        <tbody>
          {sorted.map((card) => {
            const col = colMap.get(card.column_id);
            const dueStatus = getDueStatus(card.due_date, card.is_due_completed, Boolean(col?.is_done_column));
            return (
              <tr key={card.id}>
                <td>
                  <input
                    type="checkbox"
                    checked={selectedIds.includes(card.id)}
                    onChange={() => toggleOne(card.id)}
                  />
                </td>
                <td style={{ cursor: 'pointer', fontWeight: 500 }} onClick={() => onOpenCard(card.id)}>
                  {card.title}
                </td>
                <td>
                  {col && (
                    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                      <span className="col-dot" style={{ background: col.color }} />
                      {col.name}
                    </span>
                  )}
                </td>
                <td>
                  <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                    <span className="prio-dot" style={{ background: PRIORITY_META[card.priority]?.color }} />
                    {PRIORITY_META[card.priority]?.label}
                  </span>
                </td>
                <td>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {card.task_type !== 'task' && (
                      <span className="label-pill" style={{ background: TASK_TYPE_META[card.task_type]?.color }}>
                        {TASK_TYPE_META[card.task_type]?.label}
                      </span>
                    )}
                    {card.label_ids.map((lid) => {
                      const lb = labelMap.get(lid);
                      return lb ? (
                        <span key={lid} className="label-pill" style={{ background: lb.color }}>
                          {lb.name}
                        </span>
                      ) : null;
                    })}
                  </div>
                </td>
                <td>
                  <div className="avatar-stack">
                    {card.assignee_ids.map((uid) => {
                      const u = userMap.get(uid);
                      return u ? (
                        <span key={uid} className="avatar" style={{ background: u.avatar_color }} title={u.name}>
                          {getInitials(u.name)}
                        </span>
                      ) : null;
                    })}
                  </div>
                </td>
                <td>
                  {card.due_date ? (
                    <span className={`due-badge ${dueStatus}`}>
                      <Clock size={11} />
                      {formatDueShort(card.due_date)}
                    </span>
                  ) : (
                    <span style={{ color: 'var(--text-dim)' }}>—</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
};
