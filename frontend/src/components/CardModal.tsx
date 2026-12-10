import React, { useEffect, useRef, useState } from 'react';
import {
  Archive,
  CheckSquare,
  Download,
  Eye,
  GitBranch,
  Link2,
  Maximize2,
  Minimize2,
  Paperclip,
  Plus,
  Send,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../api';
import type {
  CardDetail,
  CardItem,
  Column,
  CustomField,
  Label,
  Priority,
  TaskType,
  User,
} from '../types';
import { PRIORITY_META, TASK_TYPE_META, formatDateTime, getDueStatus } from '../utils';
import { useToast } from './Toast';

interface Props {
  cardId: string;
  columns: Column[];
  labels: Label[];
  customFields: CustomField[];
  users: User[];
  allCards: CardItem[];
  syncTick?: number;
  onClose: () => void;
  onChanged: () => void;
  onOpenCard: (cardId: string) => void;
}

export const CardModal: React.FC<Props> = ({
  cardId,
  columns,
  labels,
  customFields,
  users,
  allCards,
  syncTick = 0,
  onClose,
  onChanged,
  onOpenCard,
}) => {
  const [card, setCard] = useState<CardDetail | null>(null);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const titleRef = useRef<HTMLInputElement>(null);
  const descRef = useRef<HTMLTextAreaElement>(null);
  const [previewAtt, setPreviewAtt] = useState<{ id: string; filename: string } | null>(null);
  const [commentText, setCommentText] = useState('');
  const [newSubtask, setNewSubtask] = useState('');
  const [newChecklistTitle, setNewChecklistTitle] = useState('');
  const [itemDrafts, setItemDrafts] = useState<Record<string, { title: string; due_date: string; assignee_id: string }>>({});
  const [depCardId, setDepCardId] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiReview, setAiReview] = useState<Awaited<ReturnType<typeof api.aiDecomposeCard>> | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { toast } = useToast();

  const load = async () => {
    const data = await api.getCard(cardId);
    setCard(data);
    if (document.activeElement !== titleRef.current) setTitle(data.title);
    if (document.activeElement !== descRef.current) setDescription(data.description || '');
  };

  useEffect(() => {
    setPreviewAtt(null);
  }, [cardId]);

  useEffect(() => {
    load();
  }, [cardId, syncTick]);

  if (!card) {
    return (
      <div className="modal-backdrop" onClick={onClose}>
        <div className="modal-panel" style={{ maxWidth: 420, padding: 24 }} onClick={(e) => e.stopPropagation()}>
          Загрузка задачи...
        </div>
      </div>
    );
  }

  const patch = async (data: Record<string, any>) => {
    await api.patchCard(card.id, data);
    await load();
    onChanged();
  };

  const toggleAssignee = (uid: string) => {
    const next = card.assignee_ids.includes(uid)
      ? card.assignee_ids.filter((x) => x !== uid)
      : [...card.assignee_ids, uid];
    patch({ assignee_ids: next });
  };

  const toggleLabel = (lid: string) => {
    const next = card.label_ids.includes(lid)
      ? card.label_ids.filter((x) => x !== lid)
      : [...card.label_ids, lid];
    patch({ label_ids: next });
  };

  const updateCustomValue = (fid: string, val: string) => {
    patch({ custom_values: { ...card.custom_values, [fid]: val } });
  };

  const handleAddSubtask = async () => {
    if (!newSubtask.trim()) return;
    await api.createCard({
      board_id: card.board_id,
      column_id: card.column_id,
      parent_card_id: card.id,
      title: newSubtask.trim(),
    });
    setNewSubtask('');
    await load();
    onChanged();
  };

  const handleAddChecklist = async () => {
    const t = newChecklistTitle.trim() || 'Чеклист';
    await api.createChecklist(card.id, t);
    setNewChecklistTitle('');
    await load();
    onChanged();
  };

  const handleAddItem = async (clId: string) => {
    const draft = itemDrafts[clId] || { title: '', due_date: '', assignee_id: '' };
    if (!draft.title.trim()) return;
    await api.createChecklistItem(clId, {
      title: draft.title.trim(),
      due_date: draft.due_date || null,
      assignee_id: draft.assignee_id || null,
    });
    setItemDrafts({ ...itemDrafts, [clId]: { title: '', due_date: '', assignee_id: '' } });
    await load();
    onChanged();
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await api.uploadAttachment(card.id, file);
    await load();
    onChanged();
  };

  const handleAddComment = async () => {
    if (!commentText.trim()) return;
    await api.createComment(card.id, commentText.trim());
    setCommentText('');
    await load();
    onChanged();
  };

  const handleArchive = async () => {
    await api.patchCard(card.id, { is_archived: !card.is_archived });
    onChanged();
    onClose();
  };

  const handleDelete = async () => {
    await api.deleteCard(card.id);
    toast('Задача удалена', 'info');
    onChanged();
    onClose();
  };

  const dueLocalValue = card.due_date ? card.due_date.slice(0, 16) : '';
  const dueStatus = getDueStatus(card.due_date, card.is_due_completed);

  return (
    <div className="slideover-backdrop" onClick={onClose}>
      {previewAtt && (
        <div
          className="card-preview-pane"
          style={{
            flex: 1,
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'center',
            justifyContent: 'center',
            padding: 24,
            minWidth: 0,
          }}
          onClick={(e) => {
            e.stopPropagation();
            setPreviewAtt(null);
          }}
        >
          <div
            style={{
              maxWidth: '100%',
              maxHeight: '100%',
              display: 'flex',
              flexDirection: 'column',
              gap: 10,
              background: 'var(--bg-elevated)',
              border: '1px solid var(--border-strong)',
              borderRadius: 12,
              padding: 12,
              boxShadow: 'var(--shadow)',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
              <b style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {previewAtt.filename}
              </b>
              <div style={{ display: 'flex', gap: 6 }}>
                <a className="btn btn-sm" href={`/api/attachments/${previewAtt.id}/file`} download={previewAtt.filename}>
                  <Download size={13} /> Скачать
                </a>
                <button className="btn-icon" onClick={() => setPreviewAtt(null)} title="Закрыть просмотр">
                  <X size={16} />
                </button>
              </div>
            </div>
            <img
              src={`/api/attachments/${previewAtt.id}/file?inline=true`}
              alt={previewAtt.filename}
              style={{ maxWidth: '100%', maxHeight: '78vh', objectFit: 'contain', borderRadius: 8 }}
            />
          </div>
        </div>
      )}
      <div className={`slideover-panel ${expanded ? 'expanded' : ''}`} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 1, minWidth: 0 }}>
            {card.parent_card && (
              <button
                className="btn btn-sm"
                onClick={() => onOpenCard(card.parent_card!.id)}
                title="Открыть родительскую задачу"
              >
                <GitBranch size={12} /> {card.parent_card.title}
              </button>
            )}
            <span style={{ color: 'var(--text-dim)', fontSize: 12 }}>#{card.id.slice(0, 6)}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="btn btn-sm"
              disabled={aiLoading}
              onClick={async () => {
                setAiLoading(true);
                try {
                  setAiReview(await api.aiDecomposeCard(card.id));
                } catch (e: any) {
                  toast(e.message, 'error');
                } finally {
                  setAiLoading(false);
                }
              }}
              title="AI-декомпозиция, оценка и поиск пробелов"
            >
              <Sparkles size={13} color="var(--accent)" /> {aiLoading ? 'AI думает...' : 'AI-разбор'}
            </button>
            <button className="btn btn-sm" onClick={handleArchive} title="Архивировать / восстановить">
              <Archive size={13} /> {card.is_archived ? 'Восстановить' : 'В архив'}
            </button>
            {confirmDelete ? (
              <div style={{ display: 'inline-flex', gap: 4 }}>
                <button className="btn btn-sm btn-danger" onClick={handleDelete}>Подтвердить</button>
                <button className="btn btn-sm" onClick={() => setConfirmDelete(false)}>Отмена</button>
              </div>
            ) : (
              <button className="btn btn-sm btn-danger" onClick={() => setConfirmDelete(true)} title="Удалить">
                <Trash2 size={13} />
              </button>
            )}
            <button className="btn-icon hide-mobile" onClick={() => setExpanded(!expanded)} title={expanded ? 'Сжать панель' : 'Развернуть'}>
              {expanded ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
            </button>
            <button className="btn-icon" onClick={onClose}>
              <X size={18} />
            </button>
          </div>
        </div>

        <div className="modal-body">
          {aiReview && (
            <div className="kanban-card" style={{ cursor: 'default', marginBottom: 14, borderColor: 'var(--accent)', padding: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}>
                <b><Sparkles size={13} color="var(--accent)" /> AI-ревью и декомпозиция</b>
                <button className="btn-icon" onClick={() => setAiReview(null)}><X size={13} /></button>
              </div>
              <div style={{ fontSize: 12, marginBottom: 6 }}>{aiReview.summary}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                Приоритет: <b>{PRIORITY_META[aiReview.suggested_priority as Priority]?.label || aiReview.suggested_priority}</b> • Оценка: <b>{aiReview.estimate_hours} ч</b> • <span style={{ color: 'var(--text-dim)' }}>{aiReview.model_used}</span>
              </div>
              {aiReview.gaps_and_risks.length > 0 && (
                <div style={{ fontSize: 12, color: 'var(--warn)', marginBottom: 6 }}>
                  <b>Пробелы и риски:</b> {aiReview.gaps_and_risks.join('; ')}
                </div>
              )}
              <div style={{ fontSize: 12, marginBottom: 8 }}>
                <b>Предлагаемые шаги:</b>
                <ul style={{ margin: '4px 0', paddingLeft: 18 }}>
                  {aiReview.steps.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    await api.aiApplyCard(card.id, {
                      mode: 'checklist',
                      steps: aiReview.steps,
                      priority: aiReview.suggested_priority,
                      estimate_hours: aiReview.estimate_hours,
                    });
                    setAiReview(null);
                    await load();
                    onChanged();
                  }}
                >
                  Применить как чеклист + оценку
                </button>
                {(card.scale === 'epic' || aiReview.steps.length >= 3) && (
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      await api.aiApplyCard(card.id, {
                        mode: 'subtasks',
                        steps: aiReview.steps,
                        priority: aiReview.suggested_priority,
                        estimate_hours: aiReview.estimate_hours,
                      });
                      setAiReview(null);
                      await load();
                      onChanged();
                    }}
                  >
                    Создать как подзадачи
                  </button>
                )}
              </div>
            </div>
          )}

          <div className="card-modal-grid">
            {/* Left main content */}
            <div>
              <input
                ref={titleRef}
                className="input"
                style={{ fontSize: 17, fontWeight: 600, marginBottom: 12 }}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                onBlur={() => {
                  if (title.trim() && title.trim() !== card.title) patch({ title: title.trim() });
                }}
              />

              <div className="section-block">
                <div className="section-label">Описание</div>
                <textarea
                  ref={descRef}
                  className="textarea"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  onBlur={() => {
                    if (description !== (card.description || '')) patch({ description });
                  }}
                  placeholder="Добавьте описание задачи, детали, ссылки..."
                />
              </div>

              {/* Custom Fields */}
              {customFields.length > 0 && (
                <div className="section-block">
                  <div className="section-label">Кастомные поля</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 10 }}>
                    {customFields.map((cf) => {
                      const val = card.custom_values?.[cf.id] || '';
                      return (
                        <div key={cf.id}>
                          <label style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>
                            {cf.name}
                          </label>
                          {cf.field_type === 'select' ? (
                            <select
                              className="select"
                              value={val}
                              onChange={(e) => updateCustomValue(cf.id, e.target.value)}
                            >
                              <option value="">—</option>
                              {cf.options.map((opt) => (
                                <option key={opt} value={opt}>{opt}</option>
                              ))}
                            </select>
                          ) : cf.field_type === 'checkbox' ? (
                            <label style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 0' }}>
                              <input
                                type="checkbox"
                                checked={val === 'true'}
                                onChange={(e) => updateCustomValue(cf.id, e.target.checked ? 'true' : 'false')}
                              />
                              <span>{val === 'true' ? 'Да' : 'Нет'}</span>
                            </label>
                          ) : (
                            <input
                              className="input"
                              type={cf.field_type === 'number' ? 'number' : cf.field_type === 'date' ? 'date' : 'text'}
                              defaultValue={val}
                              onBlur={(e) => {
                                if (e.target.value !== val) updateCustomValue(cf.id, e.target.value);
                              }}
                            />
                          )}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Subtasks */}
              <div className="section-block">
                <div className="section-label">
                  <span><GitBranch size={12} style={{ verticalAlign: 'middle' }} /> Подзадачи ({card.subtasks.length})</span>
                </div>
                {card.subtasks.map((st) => (
                  <div
                    key={st.id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '6px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--border)',
                      marginBottom: 5,
                      background: 'var(--bg-input)',
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(st.is_due_completed)}
                        onChange={async (e) => {
                          await api.patchCard(st.id, { is_due_completed: e.target.checked });
                          await load();
                          onChanged();
                        }}
                      />
                      <span
                        style={{
                          cursor: 'pointer',
                          textDecoration: st.is_due_completed ? 'line-through' : 'none',
                        }}
                        onClick={() => onOpenCard(st.id)}
                      >
                        {st.title}
                      </span>
                    </div>
                    <span className="prio-dot" style={{ background: PRIORITY_META[st.priority]?.color }} />
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder="Добавить подзадачу..."
                    value={newSubtask}
                    onChange={(e) => setNewSubtask(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddSubtask()}
                  />
                  <button className="btn btn-sm" onClick={handleAddSubtask}>
                    <Plus size={13} />
                  </button>
                </div>
              </div>

              {/* Dependencies */}
              <div className="section-block">
                <div className="section-label">
                  <span><Link2 size={12} style={{ verticalAlign: 'middle' }} /> Зависимости ({card.dependencies.length})</span>
                </div>
                {card.dependencies.map((d) => (
                  <div
                    key={d.depends_on_card_id}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      padding: '5px 8px',
                      borderRadius: 6,
                      border: '1px solid var(--border)',
                      marginBottom: 4,
                    }}
                  >
                    <span style={{ cursor: 'pointer' }} onClick={() => onOpenCard(d.depends_on_card_id)}>
                      Зависит от: <b>{d.title}</b> {d.is_due_completed ? '✓' : ''}
                    </span>
                    <button
                      className="btn-icon"
                      onClick={async () => {
                        await api.removeDependency(card.id, d.depends_on_card_id);
                        await load();
                      }}
                    >
                      <X size={13} />
                    </button>
                  </div>
                ))}
                <div style={{ display: 'flex', gap: 6 }}>
                  <select className="select" value={depCardId} onChange={(e) => setDepCardId(e.target.value)}>
                    <option value="">Связать с задачей...</option>
                    {allCards
                      .filter((c) => c.id !== card.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.title}</option>
                      ))}
                  </select>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      if (!depCardId) return;
                      await api.addDependency(card.id, depCardId);
                      setDepCardId('');
                      await load();
                    }}
                  >
                    Связать
                  </button>
                </div>
              </div>

              {/* Checklists */}
              <div className="section-block">
                <div className="section-label">
                  <span><CheckSquare size={12} style={{ verticalAlign: 'middle' }} /> Чеклисты</span>
                </div>
                {card.checklists.map((cl) => {
                  const draft = itemDrafts[cl.id] || { title: '', due_date: '', assignee_id: '' };
                  return (
                    <div
                      key={cl.id}
                      style={{
                        border: '1px solid var(--border)',
                        borderRadius: 8,
                        padding: 10,
                        marginBottom: 10,
                        background: 'var(--bg-input)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 8 }}>
                        <b>{cl.title}</b>
                        <button
                          className="btn-icon"
                          onClick={async () => {
                            await api.deleteChecklist(cl.id);
                            await load();
                            onChanged();
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      </div>
                      {cl.items.map((it) => (
                        <div key={it.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 5 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(it.is_completed)}
                            onChange={async (e) => {
                              await api.patchChecklistItem(it.id, { is_completed: e.target.checked });
                              await load();
                              onChanged();
                            }}
                          />
                          <span style={{ flex: 1, textDecoration: it.is_completed ? 'line-through' : 'none' }}>
                            {it.title}
                          </span>
                          {it.due_date && (
                            <span className="due-badge normal">{it.due_date.slice(0, 10)}</span>
                          )}
                          {it.assignee_id && (
                            <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {users.find((u) => u.id === it.assignee_id)?.name}
                            </span>
                          )}
                          <button
                            className="btn-icon"
                            onClick={async () => {
                              await api.deleteChecklistItem(it.id);
                              await load();
                              onChanged();
                            }}
                          >
                            <X size={12} />
                          </button>
                        </div>
                      ))}
                      <div style={{ display: 'flex', gap: 6, marginTop: 6, flexWrap: 'wrap' }}>
                        <input
                          className="input"
                          style={{ flex: 2, minWidth: 140 }}
                          placeholder="Пункт чеклиста..."
                          value={draft.title}
                          onChange={(e) =>
                            setItemDrafts({ ...itemDrafts, [cl.id]: { ...draft, title: e.target.value } })
                          }
                          onKeyDown={(e) => e.key === 'Enter' && handleAddItem(cl.id)}
                        />
                        <input
                          className="input"
                          style={{ width: 130 }}
                          type="date"
                          value={draft.due_date}
                          onChange={(e) =>
                            setItemDrafts({ ...itemDrafts, [cl.id]: { ...draft, due_date: e.target.value } })
                          }
                        />
                        <select
                          className="select"
                          style={{ width: 120 }}
                          value={draft.assignee_id}
                          onChange={(e) =>
                            setItemDrafts({ ...itemDrafts, [cl.id]: { ...draft, assignee_id: e.target.value } })
                          }
                        >
                          <option value="">Отв.</option>
                          {users.map((u) => (
                            <option key={u.id} value={u.id}>{u.name}</option>
                          ))}
                        </select>
                        <button className="btn btn-sm" onClick={() => handleAddItem(cl.id)}>
                          <Plus size={13} />
                        </button>
                      </div>
                    </div>
                  );
                })}
                <div style={{ display: 'flex', gap: 6 }}>
                  <input
                    className="input"
                    placeholder="Новый чеклист..."
                    value={newChecklistTitle}
                    onChange={(e) => setNewChecklistTitle(e.target.value)}
                    onKeyDown={(e) => e.key === 'Enter' && handleAddChecklist()}
                  />
                  <button className="btn btn-sm" onClick={handleAddChecklist}>
                    Добавить чеклист
                  </button>
                </div>
              </div>

              {/* Attachments */}
              <div className="section-block">
                <div className="section-label">
                  <span><Paperclip size={12} style={{ verticalAlign: 'middle' }} /> Вложения ({card.attachments.length})</span>
                  <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                    <Plus size={12} /> Файл
                    <input type="file" style={{ display: 'none' }} onChange={handleUpload} />
                  </label>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                  {card.attachments.map((att) => {
                    const isImg = (att.mime_type || '').startsWith('image/') || /\.(png|jpe?g|gif|webp)$/i.test(att.filename);
                    return (
                      <div
                        key={att.id}
                        style={{
                          display: 'flex',
                          alignItems: 'center',
                          justifyContent: 'space-between',
                          gap: 8,
                          padding: '6px 8px',
                          borderRadius: 6,
                          border: '1px solid var(--border)',
                          background: previewAtt?.id === att.id ? 'var(--accent-soft)' : 'var(--bg-input)',
                        }}
                      >
                        <div
                          style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1, cursor: isImg ? 'pointer' : 'default' }}
                          onClick={() => isImg && setPreviewAtt({ id: att.id, filename: att.filename })}
                        >
                          {isImg && (
                            <img
                              src={`/api/attachments/${att.id}/file?inline=true`}
                              alt={att.filename}
                              style={{ width: 38, height: 28, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--border)' }}
                            />
                          )}
                          <span style={{ color: 'var(--accent)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {att.filename} ({Math.round(att.size / 1024)} KB)
                          </span>
                        </div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                          {isImg && (
                            <button
                              className="btn-icon"
                              title="Просмотреть слева"
                              onClick={() => setPreviewAtt({ id: att.id, filename: att.filename })}
                            >
                              <Eye size={13} />
                            </button>
                          )}
                          <a className="btn-icon" href={`/api/attachments/${att.id}/file`} download={att.filename} title="Скачать">
                            <Download size={13} />
                          </a>
                          <button
                            className="btn-icon"
                            onClick={async () => {
                              await api.deleteAttachment(att.id);
                              if (previewAtt?.id === att.id) setPreviewAtt(null);
                              await load();
                              onChanged();
                            }}
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Comments */}
              <div className="section-block">
                <div className="section-label">Комментарии ({card.comments.length})</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginBottom: 10 }}>
                  {card.comments.map((cm) => (
                    <div
                      key={cm.id}
                      style={{
                        padding: 8,
                        borderRadius: 8,
                        border: '1px solid var(--border)',
                        background: 'var(--bg-input)',
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-muted)', marginBottom: 4 }}>
                        <b>{cm.user_name || 'Пользователь'}</b>
                        <span>{formatDateTime(cm.created_at)}</span>
                      </div>
                      <div style={{ whiteSpace: 'pre-wrap' }}>{cm.text}</div>
                    </div>
                  ))}
                </div>
                <div style={{ display: 'flex', gap: 6, alignItems: 'flex-end' }}>
                  <textarea
                    className="textarea"
                    style={{ minHeight: 68, flex: 1 }}
                    placeholder="Написать комментарий... (Ctrl+Enter для отправки)"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    onKeyDown={(e) => {
                      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
                        e.preventDefault();
                        handleAddComment();
                      }
                    }}
                  />
                  <button className="btn btn-primary btn-sm" style={{ height: 34 }} onClick={handleAddComment} title="Отправить комментарий">
                    <Send size={13} />
                  </button>
                </div>
              </div>
            </div>

            {/* Right sidebar properties */}
            <div>
              <div className="prop-row">
                <label>Колонка</label>
                <select
                  className="select"
                  value={card.column_id}
                  onChange={(e) => patch({ column_id: e.target.value })}
                >
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>

              <div className="prop-row">
                <label>Приоритет</label>
                <select
                  className="select"
                  value={card.priority}
                  onChange={(e) => patch({ priority: e.target.value as Priority })}
                >
                  {(['urgent', 'high', 'medium', 'low', 'none'] as Priority[]).map((p) => (
                    <option key={p} value={p}>{PRIORITY_META[p].label}</option>
                  ))}
                </select>
              </div>

              <div className="prop-row">
                <label>Тип задачи</label>
                <select
                  className="select"
                  value={card.task_type}
                  onChange={(e) => patch({ task_type: e.target.value as TaskType })}
                >
                  {(['task', 'bug', 'feature', 'idea', 'incident'] as TaskType[]).map((t) => (
                    <option key={t} value={t}>{TASK_TYPE_META[t].label}</option>
                  ))}
                </select>
              </div>

              <div className="prop-row">
                <label>Масштаб</label>
                <select
                  className="select"
                  value={card.scale || 'ops'}
                  onChange={(e) => patch({ scale: e.target.value })}
                >
                  <option value="ops">Оперативная задача</option>
                  <option value="epic">Эпик / Проект</option>
                </select>
              </div>

              <div className="prop-row">
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, cursor: 'pointer', color: 'var(--text)' }}>
                  <input
                    type="checkbox"
                    checked={Boolean(card.is_focus)}
                    onChange={(e) => patch({ is_focus: e.target.checked })}
                  />
                  <span>🎯 В фокусе дня</span>
                </label>
              </div>

              <div className="prop-row">
                <label>Дедлайн {dueStatus === 'overdue' && <span style={{ color: 'var(--danger)' }}>(просрочено)</span>}</label>
                <input
                  className="input"
                  type="datetime-local"
                  value={dueLocalValue}
                  onChange={(e) => patch({ due_date: e.target.value ? new Date(e.target.value).toISOString() : null })}
                />
                {card.due_date && (
                  <label style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6, cursor: 'pointer' }}>
                    <input
                      type="checkbox"
                      checked={Boolean(card.is_due_completed)}
                      onChange={(e) => patch({ is_due_completed: e.target.checked })}
                    />
                    <span>Дедлайн выполнен</span>
                  </label>
                )}
              </div>

              <div className="prop-row">
                <label>Оценка (часы)</label>
                <input
                  className="input"
                  type="number"
                  step="0.5"
                  defaultValue={card.estimate_hours ?? ''}
                  onBlur={(e) => {
                    const v = e.target.value ? parseFloat(e.target.value) : null;
                    if (v !== card.estimate_hours) patch({ estimate_hours: v });
                  }}
                />
              </div>

              <div className="prop-row">
                <label>Исполнители</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {users.map((u) => {
                    const active = card.assignee_ids.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        className={`filter-chip ${active ? 'active' : ''}`}
                        onClick={() => toggleAssignee(u.id)}
                      >
                        {u.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="prop-row">
                <label>Метки</label>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                  {labels.map((lb) => {
                    const active = card.label_ids.includes(lb.id);
                    return (
                      <button
                        key={lb.id}
                        className="label-pill"
                        style={{
                          background: active ? lb.color : 'var(--bg-input)',
                          color: active ? '#fff' : 'var(--text-muted)',
                          border: `1px solid ${lb.color}`,
                        }}
                        onClick={() => toggleLabel(lb.id)}
                      >
                        {lb.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ fontSize: 11, color: 'var(--text-dim)', marginTop: 14 }}>
                Создана: {formatDateTime(card.created_at)}
                <br />
                Обновлена: {formatDateTime(card.updated_at)}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
