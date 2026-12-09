import React, { useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  ChevronRight,
  Clock,
  Flame,
  GitBranch,
  MessageSquare,
  Paperclip,
  Plus,
  Target,
} from 'lucide-react';
import type {
  CardItem,
  Column,
  CustomField,
  Label,
  Priority,
  SwimlaneMode,
  User,
} from '../types';
import {
  PRIORITY_META,
  TASK_TYPE_META,
  formatDueShort,
  getDueStatus,
  getInitials,
  isUrgentAttention,
} from '../utils';

interface Props {
  columns: Column[];
  cards: CardItem[];
  labels: Label[];
  customFields: CustomField[];
  users: User[];
  swimlane: SwimlaneMode;
  stagnationDays: number;
  onOpenCard: (cardId: string) => void;
  onMoveCard: (cardId: string, toColumnId: string, patch?: Record<string, any>) => void;
  onQuickCreate: (columnId: string, title: string, extra?: Record<string, any>) => Promise<void>;
  onToggleCollapse: (col: Column) => void;
  onToggleFocus: (card: CardItem) => void;
}

export const KanbanView: React.FC<Props> = ({
  columns,
  cards,
  labels,
  customFields,
  users,
  swimlane,
  stagnationDays,
  onOpenCard,
  onMoveCard,
  onQuickCreate,
  onToggleCollapse,
  onToggleFocus,
}) => {
  const [dragCardId, setDragCardId] = useState<string | null>(null);
  const [dragOverKey, setDragOverKey] = useState<string | null>(null);
  const [addingColKey, setAddingColKey] = useState<string | null>(null);
  const [newTitle, setNewTitle] = useState('');
  const [newDesc, setNewDesc] = useState('');
  const [newPriority, setNewPriority] = useState<Priority>('medium');
  const [newAssignee, setNewAssignee] = useState('');
  const [newDue, setNewDue] = useState('');

  const userMap = new Map(users.map((u) => [u.id, u]));
  const labelMap = new Map(labels.map((l) => [l.id, l]));
  const visibleCustomFields = customFields.filter((f) => f.show_on_card);

  const lanes: Array<{ key: string; title: string; color?: string; filter: (c: CardItem) => boolean; createExtra?: Record<string, any> }> =
    (() => {
      if (swimlane === 'priority') {
        return (['urgent', 'high', 'medium', 'low', 'none'] as Priority[]).map((p) => ({
          key: `prio:${p}`,
          title: PRIORITY_META[p].label,
          color: PRIORITY_META[p].color,
          filter: (c: CardItem) => c.priority === p,
          createExtra: { priority: p },
        }));
      }
      if (swimlane === 'assignee') {
        const res = users.map((u) => ({
          key: `user:${u.id}`,
          title: u.name,
          color: u.avatar_color,
          filter: (c: CardItem) => c.assignee_ids.includes(u.id),
          createExtra: { assignee_ids: [u.id] },
        }));
        res.push({
          key: 'user:none',
          title: 'Не назначено',
          color: '#64748b',
          filter: (c: CardItem) => c.assignee_ids.length === 0,
          createExtra: { assignee_ids: [] },
        });
        return res;
      }
      if (swimlane === 'label') {
        const res = labels.map((l) => ({
          key: `label:${l.id}`,
          title: l.name,
          color: l.color,
          filter: (c: CardItem) => c.label_ids.includes(l.id),
          createExtra: { label_ids: [l.id] },
        }));
        res.push({
          key: 'label:none',
          title: 'Без метки',
          color: '#64748b',
          filter: (c: CardItem) => c.label_ids.length === 0,
          createExtra: { label_ids: [] },
        });
        return res;
      }
      return [{ key: 'all', title: '', filter: () => true }];
    })();

  const handleDrop = (colId: string, laneExtra?: Record<string, any>) => {
    if (!dragCardId) return;
    onMoveCard(dragCardId, colId, laneExtra);
    setDragCardId(null);
    setDragOverKey(null);
  };

  const submitQuickAdd = async (colId: string, laneExtra?: Record<string, any>) => {
    const t = newTitle.trim();
    if (!t) return;
    await onQuickCreate(colId, t, {
      description: newDesc.trim(),
      priority: newPriority,
      assignee_ids: newAssignee ? [newAssignee] : [],
      due_date: newDue ? new Date(newDue).toISOString() : null,
      ...(laneExtra || {}),
    });
    setNewTitle('');
    setNewDesc('');
    setNewPriority('medium');
    setNewAssignee('');
    setNewDue('');
    setAddingColKey(null);
  };

  return (
    <div>
      {lanes.map((lane) => {
        const laneCards = cards.filter(lane.filter);
        return (
          <div key={lane.key} className={swimlane !== 'none' ? 'swimlane-section' : ''}>
            {swimlane !== 'none' && (
              <div className="swimlane-header">
                <span className="col-dot" style={{ background: lane.color || '#64748b' }} />
                <span>{lane.title}</span>
                <span className="col-count">{laneCards.length}</span>
              </div>
            )}
            <div className="kanban-board">
              {columns.map((col) => {
                const colCards = laneCards.filter((c) => c.column_id === col.id);
                const dropKey = `${lane.key}|${col.id}`;
                const wipExceeded = col.wip_limit !== null && colCards.length > col.wip_limit;

                if (col.is_collapsed && swimlane === 'none') {
                  return (
                    <div
                      key={col.id}
                      className="kanban-column collapsed"
                      onClick={() => onToggleCollapse(col)}
                      title={`Развернуть «${col.name}» (${colCards.length})`}
                    >
                      <span className="col-dot" style={{ background: col.color }} />
                      <span className="col-count" style={{ marginTop: 6 }}>{colCards.length}</span>
                      <span className="col-title-vertical">{col.name}</span>
                    </div>
                  );
                }

                return (
                  <div
                    key={col.id}
                    className={`kanban-column ${dragOverKey === dropKey ? 'drag-over' : ''}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverKey(dropKey);
                    }}
                    onDragLeave={() => {
                      if (dragOverKey === dropKey) setDragOverKey(null);
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      handleDrop(col.id, lane.createExtra);
                    }}
                  >
                    <div className="col-header">
                      <div className="col-title-wrap">
                        <span className="col-dot" style={{ background: col.color }} />
                        <span className="col-title" title={col.name}>{col.name}</span>
                        <span className={`col-count ${wipExceeded ? 'wip-exceeded' : ''}`}>
                          {colCards.length}
                          {col.wip_limit !== null ? `/${col.wip_limit}` : ''}
                        </span>
                      </div>
                      <div style={{ display: 'flex', gap: 2 }}>
                        <button
                          className="btn-icon"
                          title="Добавить задачу"
                          onClick={() => {
                            setAddingColKey(dropKey);
                            setNewTitle('');
                          }}
                        >
                          <Plus size={14} />
                        </button>
                        {swimlane === 'none' && (
                          <button
                            className="btn-icon"
                            title="Свернуть колонку"
                            onClick={() => onToggleCollapse(col)}
                          >
                            <ChevronRight size={14} />
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="col-cards">
                      {colCards.map((card) => {
                        const dueStatus = getDueStatus(card.due_date, card.is_due_completed, Boolean(col.is_done_column));
                        const isBacklog = col.name.toLowerCase().includes('бэклог') || col.name.toLowerCase().includes('backlog');
                        const daysInCol = card.column_changed_at
                          ? Math.floor((Date.now() - new Date(card.column_changed_at).getTime()) / 86400000)
                          : 0;
                        const isStagnant = !col.is_done_column && !isBacklog && daysInCol >= stagnationDays;
                        const isPulse = isUrgentAttention(
                          card.due_date,
                          card.is_due_completed,
                          Boolean(col.is_done_column),
                          isBacklog,
                          card.column_changed_at
                        );
                        const cardClass = isPulse
                          ? 'kanban-card pulse-urgent'
                          : dueStatus === 'overdue'
                          ? 'kanban-card overdue-card'
                          : dueStatus === 'soon' || isStagnant
                          ? 'kanban-card soon-card'
                          : 'kanban-card';

                        return (
                          <div
                            key={card.id}
                            className={cardClass}
                            draggable
                            onDragStart={() => setDragCardId(card.id)}
                            onDragEnd={() => {
                              setDragCardId(null);
                              setDragOverKey(null);
                            }}
                            onClick={() => onOpenCard(card.id)}
                          >
                            <div className="card-top-row">
                              <span className="card-id-code">#{card.id.slice(0, 6)}</span>
                              <div className="card-hover-actions" onClick={(e) => e.stopPropagation()}>
                                <button
                                  className="btn-icon"
                                  style={{ padding: 3, color: card.is_focus ? 'var(--accent)' : undefined }}
                                  title={card.is_focus ? 'Убрать из фокуса' : 'В фокус дня'}
                                  onClick={() => onToggleFocus(card)}
                                >
                                  <Target size={12} />
                                </button>
                                {(() => {
                                  const colIdx = columns.findIndex((x) => x.id === col.id);
                                  const nextCol = columns[colIdx + 1];
                                  if (!nextCol) return null;
                                  return (
                                    <button
                                      className="btn-icon"
                                      style={{ padding: 3 }}
                                      title={`Перенести в «${nextCol.name}»`}
                                      onClick={() => onMoveCard(card.id, nextCol.id)}
                                    >
                                      <ArrowRight size={12} />
                                    </button>
                                  );
                                })()}
                              </div>
                            </div>
                            {(card.label_ids.length > 0 || card.task_type !== 'task' || card.scale === 'epic' || isStagnant) && (
                              <div className="card-labels">
                                {card.scale === 'epic' && (
                                  <span className="label-pill" style={{ background: '#8b5cf6' }}>
                                    Эпик
                                  </span>
                                )}
                                {isStagnant && (
                                  <span className="due-badge soon" title="Долго без движения">
                                    <Flame size={10} /> Застой {daysInCol}д
                                  </span>
                                )}
                                {card.task_type !== 'task' && (
                                  <span
                                    className="label-pill"
                                    style={{ background: TASK_TYPE_META[card.task_type]?.color || '#64748b' }}
                                  >
                                    {TASK_TYPE_META[card.task_type]?.label || card.task_type}
                                  </span>
                                )}
                                {card.label_ids.map((lid) => {
                                  const lb = labelMap.get(lid);
                                  if (!lb) return null;
                                  return (
                                    <span key={lid} className="label-pill" style={{ background: lb.color }}>
                                      {lb.name}
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            <div className="card-title">{card.title}</div>

                            {visibleCustomFields.length > 0 && (
                              <div className="card-custom-preview">
                                {visibleCustomFields.map((cf) => {
                                  const val = card.custom_values?.[cf.id];
                                  if (!val) return null;
                                  return (
                                    <span key={cf.id} className="custom-chip">
                                      {cf.name}: <b>{cf.field_type === 'checkbox' ? (val === 'true' ? 'Да' : 'Нет') : val}</b>
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            <div className="card-footer">
                              <div className="card-meta">
                                {card.priority !== 'none' && (
                                  <span
                                    className="prio-dot"
                                    style={{ background: PRIORITY_META[card.priority]?.color }}
                                    title={`Приоритет: ${PRIORITY_META[card.priority]?.label}`}
                                  />
                                )}
                                {card.due_date && (
                                  <span className={`due-badge ${dueStatus}`}>
                                    <Clock size={11} />
                                    {formatDueShort(card.due_date)}
                                  </span>
                                )}
                                {card.subtasks_total > 0 && (
                                  <span className="meta-item" title="Подзадачи">
                                    <GitBranch size={11} />
                                    {card.subtasks_done}/{card.subtasks_total}
                                  </span>
                                )}
                                {card.checklist_total > 0 && (
                                  <span className="meta-item" title="Чеклист">
                                    <CheckSquare size={11} />
                                    {card.checklist_done}/{card.checklist_total}
                                  </span>
                                )}
                                {card.comments_count > 0 && (
                                  <span className="meta-item">
                                    <MessageSquare size={11} />
                                    {card.comments_count}
                                  </span>
                                )}
                                {card.attachments_count > 0 && (
                                  <span className="meta-item">
                                    <Paperclip size={11} />
                                    {card.attachments_count}
                                  </span>
                                )}
                                <button
                                  className="btn-icon"
                                  style={{ padding: 2, color: card.is_focus ? 'var(--accent)' : 'var(--text-dim)' }}
                                  title={card.is_focus ? 'Убрать из фокуса дня' : 'В фокус дня'}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onToggleFocus(card);
                                  }}
                                >
                                  <Target size={12} />
                                </button>
                              </div>

                              {card.assignee_ids.length > 0 && (
                                <div className="avatar-stack">
                                  {card.assignee_ids.slice(0, 3).map((uid) => {
                                    const u = userMap.get(uid);
                                    if (!u) return null;
                                    return (
                                      <span
                                        key={uid}
                                        className="avatar"
                                        style={{ background: u.avatar_color }}
                                        title={u.name}
                                      >
                                        {getInitials(u.name)}
                                      </span>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="col-add-wrap">
                      {addingColKey === dropKey ? (
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                          <input
                            className="input"
                            placeholder="Название задачи..."
                            value={newTitle}
                            onChange={(e) => setNewTitle(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') submitQuickAdd(col.id, lane.createExtra);
                              if (e.key === 'Escape') setAddingColKey(null);
                            }}
                            autoFocus
                          />
                          <textarea
                            className="textarea"
                            style={{ minHeight: 52, fontSize: 12 }}
                            placeholder="Описание (необязательно)..."
                            value={newDesc}
                            onChange={(e) => setNewDesc(e.target.value)}
                          />
                          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 5 }}>
                            <select
                              className="select filter-select"
                              style={{ width: '100%' }}
                              value={newPriority}
                              onChange={(e) => setNewPriority(e.target.value as Priority)}
                            >
                              {(['urgent', 'high', 'medium', 'low', 'none'] as Priority[]).map((p) => (
                                <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                              ))}
                            </select>
                            <select
                              className="select filter-select"
                              style={{ width: '100%' }}
                              value={newAssignee}
                              onChange={(e) => setNewAssignee(e.target.value)}
                            >
                              <option value="">Исполнитель...</option>
                              {users.map((u) => (
                                <option key={u.id} value={u.id}>{u.name}</option>
                              ))}
                            </select>
                          </div>
                          <input
                            className="input"
                            style={{ height: 29, fontSize: 12 }}
                            type="datetime-local"
                            value={newDue}
                            onChange={(e) => setNewDue(e.target.value)}
                            title="Дедлайн"
                          />
                          <div style={{ display: 'flex', gap: 6 }}>
                            <button
                              className="btn btn-primary btn-sm"
                              onClick={() => submitQuickAdd(col.id, lane.createExtra)}
                            >
                              Добавить
                            </button>
                            <button className="btn btn-sm" onClick={() => setAddingColKey(null)}>
                              Отмена
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          className="btn btn-sm"
                          style={{ width: '100%', justifyContent: 'center', borderStyle: 'dashed' }}
                          onClick={() => {
                            setAddingColKey(dropKey);
                            setNewTitle('');
                          }}
                        >
                          <Plus size={13} /> Новая задача
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
};
