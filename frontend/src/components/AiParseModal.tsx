import React, { useState } from 'react';
import { Sparkles, X } from 'lucide-react';
import { api } from '../api';
import type { Column, User } from '../types';
import { PRIORITY_META, TASK_TYPE_META } from '../utils';
import { useToast } from './Toast';

interface Props {
  boardId: string;
  columns: Column[];
  users: User[];
  onClose: () => void;
  onCreated: () => void;
}

export const AiParseModal: React.FC<Props> = ({ boardId, columns, users, onClose, onCreated }) => {
  const [text, setText] = useState('');
  const [columnId, setColumnId] = useState(columns[0]?.id || '');
  const [loading, setLoading] = useState(false);
  const [preview, setPreview] = useState<any>(null);
  const { toast } = useToast();

  const handleAnalyze = async () => {
    if (!text.trim()) return;
    setLoading(true);
    try {
      const res = await api.aiParseTask({ text, board_id: boardId, column_id: columnId, create: false });
      setPreview(res);
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const handleCreate = async () => {
    if (!preview) return;
    setLoading(true);
    try {
      await api.aiParseTask({ text, board_id: boardId, column_id: columnId, create: true });
      onCreated();
      onClose();
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 640 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600 }}>
            <Sparkles size={16} color="var(--accent)" /> AI-разбор сообщения в задачу
          </span>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div className="modal-body">
          <div className="prop-row">
            <label>Вставьте сообщение из Telegram, переписку или описание задачи</label>
            <textarea
              className="textarea"
              style={{ minHeight: 110 }}
              placeholder="Например: Срочно до завтра проверить кассы в 12 магазине, Шернияз пусть посмотрит:&#10;- проверить пинг&#10;- перезагрузить роутер"
              value={text}
              onChange={(e) => setText(e.target.value)}
              autoFocus
            />
          </div>

          <div style={{ display: 'flex', gap: 8, alignItems: 'center', marginBottom: 14 }}>
            <select className="select" style={{ width: 200 }} value={columnId} onChange={(e) => setColumnId(e.target.value)}>
              {columns.map((c) => (
                <option key={c.id} value={c.id}>Колонка: {c.name}</option>
              ))}
            </select>
            <button className="btn btn-primary" disabled={loading || !text.trim()} onClick={handleAnalyze}>
              <Sparkles size={14} /> {loading ? 'Анализ...' : 'Разобрать с AI'}
            </button>
          </div>

          {preview && (
            <div className="kanban-card" style={{ cursor: 'default', padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <b style={{ fontSize: 15 }}>{preview.title}</b>
                <span style={{ fontSize: 11, color: 'var(--text-dim)' }}>{preview.model_used}</span>
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                <span className="label-pill" style={{ background: PRIORITY_META[preview.priority as keyof typeof PRIORITY_META]?.color || '#64748b' }}>
                  {PRIORITY_META[preview.priority as keyof typeof PRIORITY_META]?.label || preview.priority}
                </span>
                <span className="label-pill" style={{ background: TASK_TYPE_META[preview.task_type as keyof typeof TASK_TYPE_META]?.color || '#3b82f6' }}>
                  {TASK_TYPE_META[preview.task_type as keyof typeof TASK_TYPE_META]?.label || preview.task_type}
                </span>
                <span className="custom-chip">Масштаб: {preview.scale === 'epic' ? 'Эпик' : 'Оперативная'}</span>
                {preview.due_date && <span className="due-badge normal">Срок: {preview.due_date.slice(0, 10)}</span>}
              </div>
              {preview.assignee_ids?.length > 0 && (
                <div style={{ fontSize: 12, marginBottom: 6 }}>
                  Исполнители: {preview.assignee_ids.map((id: string) => users.find((u) => u.id === id)?.name).filter(Boolean).join(', ')}
                </div>
              )}
              {preview.checklist_items?.length > 0 && (
                <div style={{ fontSize: 12, marginBottom: 8 }}>
                  <b>Чеклист:</b>
                  <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                    {preview.checklist_items.map((it: string, idx: number) => (
                      <li key={idx}>{it}</li>
                    ))}
                  </ul>
                </div>
              )}
              <button className="btn btn-primary" disabled={loading} onClick={handleCreate}>
                Создать задачу на доске
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
