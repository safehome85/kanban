import React, { useState } from 'react';
import { X } from 'lucide-react';
import type { Column, Label, Priority, TaskScale, User } from '../types';
import { PRIORITY_META } from '../utils';

interface TaskModalProps {
  mode: 'task';
  columns: Column[];
  labels: Label[];
  users: User[];
  onClose: () => void;
  onSubmitTask: (data: {
    column_id: string;
    title: string;
    description: string;
    priority: Priority;
    scale: TaskScale;
    due_date: string | null;
    assignee_ids: string[];
    label_ids: string[];
    is_focus: boolean;
  }) => Promise<void>;
}

interface SimpleModalProps {
  mode: 'project' | 'board';
  onClose: () => void;
  onSubmitSimple: (name: string) => Promise<void>;
}

export const CreateModal: React.FC<TaskModalProps | SimpleModalProps> = (props) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [columnId, setColumnId] = useState(props.mode === 'task' ? props.columns[0]?.id || '' : '');
  const [priority, setPriority] = useState<Priority>('medium');
  const [scale, setScale] = useState<TaskScale>('ops');
  const [dueDate, setDueDate] = useState('');
  const [assigneeIds, setAssigneeIds] = useState<string[]>([]);
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const [isFocus, setIsFocus] = useState(false);
  const [saving, setSaving] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setSaving(true);
    try {
      if (props.mode === 'task') {
        await props.onSubmitTask({
          column_id: columnId,
          title: name.trim(),
          description,
          priority,
          scale,
          due_date: dueDate ? new Date(dueDate).toISOString() : null,
          assignee_ids: assigneeIds,
          label_ids: labelIds,
          is_focus: isFocus,
        });
      } else {
        await props.onSubmitSimple(name.trim());
      }
      props.onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={props.onClose}>
      <div className="modal-panel" style={{ maxWidth: props.mode === 'task' ? 560 : 420 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <b>
            {props.mode === 'task'
              ? 'Новая задача'
              : props.mode === 'project'
              ? 'Новый проект'
              : 'Новая доска'}
          </b>
          <button className="btn-icon" onClick={props.onClose}>
            <X size={18} />
          </button>
        </div>

        <form className="modal-body" onSubmit={handleSubmit}>
          <div className="prop-row">
            <label>{props.mode === 'task' ? 'Название задачи' : 'Название'}</label>
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder={props.mode === 'task' ? 'Что нужно сделать?' : 'Введите название...'}
              autoFocus
              required
            />
          </div>

          {props.mode === 'task' && (
            <>
              <div className="prop-row">
                <label>Описание</label>
                <textarea
                  className="textarea"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="Контекст, ссылки, критерии готовности..."
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div className="prop-row">
                  <label>Колонка</label>
                  <select className="select" value={columnId} onChange={(e) => setColumnId(e.target.value)}>
                    {props.columns.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div className="prop-row">
                  <label>Приоритет</label>
                  <select className="select" value={priority} onChange={(e) => setPriority(e.target.value as Priority)}>
                    {(['urgent', 'high', 'medium', 'low', 'none'] as Priority[]).map((p) => (
                      <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                    ))}
                  </select>
                </div>
                <div className="prop-row">
                  <label>Масштаб</label>
                  <select className="select" value={scale} onChange={(e) => setScale(e.target.value as TaskScale)}>
                    <option value="ops">Оперативная</option>
                    <option value="epic">Эпик / Проект</option>
                  </select>
                </div>
                <div className="prop-row">
                  <label>Дедлайн</label>
                  <input className="input" type="datetime-local" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
                </div>
              </div>

              <div className="prop-row">
                <label>Исполнители</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {props.users.map((u) => {
                    const active = assigneeIds.includes(u.id);
                    return (
                      <button
                        type="button"
                        key={u.id}
                        className={`filter-chip ${active ? 'active' : ''}`}
                        onClick={() =>
                          setAssigneeIds((prev) => (active ? prev.filter((x) => x !== u.id) : [...prev, u.id]))
                        }
                      >
                        {u.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              {props.labels.length > 0 && (
                <div className="prop-row">
                  <label>Метки</label>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                    {props.labels.map((lb) => {
                      const active = labelIds.includes(lb.id);
                      return (
                        <button
                          type="button"
                          key={lb.id}
                          className="label-pill"
                          style={{
                            background: active ? lb.color : 'var(--bg-input)',
                            color: active ? '#fff' : 'var(--text-muted)',
                            border: `1px solid ${lb.color}`,
                          }}
                          onClick={() =>
                            setLabelIds((prev) => (active ? prev.filter((x) => x !== lb.id) : [...prev, lb.id]))
                          }
                        >
                          {lb.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, cursor: 'pointer' }}>
                <input type="checkbox" checked={isFocus} onChange={(e) => setIsFocus(e.target.checked)} />
                <span>Добавить в «Фокус дня»</span>
              </label>
            </>
          )}

          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 16 }}>
            <button type="button" className="btn" onClick={props.onClose}>Отмена</button>
            <button type="submit" className="btn btn-primary" disabled={saving || !name.trim()}>
              {saving ? 'Создание...' : 'Создать'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
