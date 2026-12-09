import React, { useState } from 'react';
import { Bot, FileText, MessageSquare, Send, Sparkles, Target, X } from 'lucide-react';
import { api } from '../api';
import { useToast } from './Toast';

interface Props {
  boardId: string;
  onClose: () => void;
  onOpenCard: (cardId: string) => void;
  onChanged: () => void;
}

type AiTab = 'shift' | 'chat' | 'report';

export const AiAssistantModal: React.FC<Props> = ({ boardId, onClose, onOpenCard, onChanged }) => {
  const [tab, setTab] = useState<AiTab>('shift');
  const [loading, setLoading] = useState(false);
  const { toast } = useToast();

  // Shift plan
  const [plan, setPlan] = useState<Awaited<ReturnType<typeof api.aiShiftPlan>> | null>(null);

  // Chat
  const [question, setQuestion] = useState('');
  const [messages, setMessages] = useState<Array<{ role: 'user' | 'ai'; text: string; model?: string }>>([]);

  // Report
  const [period, setPeriod] = useState<'daily' | 'weekly'>('daily');
  const [report, setReport] = useState<{ report: string; model_used: string } | null>(null);

  const runShiftPlan = async () => {
    setLoading(true);
    try {
      setPlan(await api.aiShiftPlan(boardId));
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  const askQuestion = async (q?: string) => {
    const text = (q ?? question).trim();
    if (!text) return;
    setQuestion('');
    setMessages((prev) => [...prev, { role: 'user', text }]);
    setLoading(true);
    try {
      const res = await api.aiChat(boardId, text);
      setMessages((prev) => [...prev, { role: 'ai', text: res.answer, model: res.model_used }]);
    } catch (e: any) {
      setMessages((prev) => [...prev, { role: 'ai', text: `Ошибка: ${e.message}` }]);
    } finally {
      setLoading(false);
    }
  };

  const runReport = async (sendTg = false) => {
    setLoading(true);
    try {
      const res = await api.aiReport(boardId, period, sendTg);
      setReport(res);
      if (sendTg) toast('AI-отчёт отправлен в Telegram-группу!', 'success');
    } catch (e: any) {
      toast(e.message, 'error');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" style={{ maxWidth: 820 }} onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <span style={{ display: 'flex', alignItems: 'center', gap: 7, fontWeight: 600 }}>
            <Bot size={17} color="var(--accent)" /> AI-ассистент руководителя и супервайзеров
          </span>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, padding: '8px 16px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
          <button className={`btn btn-sm ${tab === 'shift' ? 'btn-primary' : ''}`} onClick={() => setTab('shift')}>
            <Sparkles size={13} /> Что делать сейчас?
          </button>
          <button className={`btn btn-sm ${tab === 'chat' ? 'btn-primary' : ''}`} onClick={() => setTab('chat')}>
            <MessageSquare size={13} /> Чат с доской
          </button>
          <button className={`btn btn-sm ${tab === 'report' ? 'btn-primary' : ''}`} onClick={() => setTab('report')}>
            <FileText size={13} /> AI-отчёт
          </button>
        </div>

        <div className="modal-body">
          {tab === 'shift' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ color: 'var(--text-muted)', fontSize: 12 }}>
                  AI проанализирует все активные задачи, просрочки, застой, дубли и загрузку команды.
                </span>
                <button className="btn btn-primary btn-sm" disabled={loading} onClick={runShiftPlan}>
                  <Sparkles size={13} /> {loading ? 'Анализ доски...' : 'Сформировать план смены'}
                </button>
              </div>

              {plan && (
                <>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)' }}>Модель: {plan.model_used}</div>
                  <div className="section-block">
                    <div className="section-label">Топ-задачи на смену</div>
                    {plan.top_focus.map((item, idx) => (
                      <div
                        key={idx}
                        style={{
                          display: 'flex',
                          justifyContent: 'space-between',
                          alignItems: 'center',
                          gap: 8,
                          padding: 8,
                          border: '1px solid var(--border)',
                          borderRadius: 7,
                          marginBottom: 6,
                          background: 'var(--bg-input)',
                        }}
                      >
                        <div style={{ cursor: 'pointer' }} onClick={() => { onOpenCard(item.card_id); onClose(); }}>
                          <b>{item.title}</b>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{item.reason}</div>
                        </div>
                        <button
                          className="btn btn-sm"
                          onClick={async () => {
                            await api.patchCard(item.card_id, { is_focus: true });
                            onChanged();
                          }}
                          title="Добавить в Фокус дня"
                        >
                          <Target size={13} /> В фокус
                        </button>
                      </div>
                    ))}
                  </div>

                  {plan.duplicates_or_overlaps.length > 0 && (
                    <div className="section-block">
                      <div className="section-label">Возможные дубли и пересечения</div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {plan.duplicates_or_overlaps.map((d, i) => <li key={i}>{d}</li>)}
                      </ul>
                    </div>
                  )}

                  {plan.bottlenecks.length > 0 && (
                    <div className="section-block">
                      <div className="section-label">Узкие места</div>
                      <ul style={{ margin: 0, paddingLeft: 18 }}>
                        {plan.bottlenecks.map((b, i) => <li key={i}>{b}</li>)}
                      </ul>
                    </div>
                  )}

                  {plan.workload_advice && (
                    <div className="kanban-card" style={{ cursor: 'default' }}>
                      <b>Балансировка нагрузки:</b> {plan.workload_advice}
                    </div>
                  )}
                </>
              )}
            </div>
          )}

          {tab === 'chat' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {['Что горит у Шернияза?', 'Какие задачи зависли дольше всего?', 'Собери сводку по POS-терминалам и мониторингу'].map((q) => (
                  <button key={q} className="filter-chip" onClick={() => askQuestion(q)}>
                    {q}
                  </button>
                ))}
              </div>

              <div style={{ minHeight: 220, maxHeight: 340, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 8, padding: 8, border: '1px solid var(--border)', borderRadius: 8, background: 'var(--bg-input)' }}>
                {messages.length === 0 && (
                  <div style={{ color: 'var(--text-dim)' }}>Задайте любой вопрос по задачам, срокам или исполнителям...</div>
                )}
                {messages.map((m, idx) => (
                  <div
                    key={idx}
                    style={{
                      alignSelf: m.role === 'user' ? 'flex-end' : 'flex-start',
                      maxWidth: '88%',
                      padding: '8px 10px',
                      borderRadius: 8,
                      background: m.role === 'user' ? 'var(--accent)' : 'var(--bg-elevated)',
                      color: m.role === 'user' ? '#fff' : 'var(--text)',
                      border: m.role === 'ai' ? '1px solid var(--border)' : 'none',
                      whiteSpace: 'pre-wrap',
                    }}
                  >
                    {m.text}
                    {m.model && <div style={{ fontSize: 10, color: 'var(--text-dim)', marginTop: 4 }}>{m.model}</div>}
                  </div>
                ))}
              </div>

              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  className="input"
                  placeholder="Ваш вопрос по доске..."
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  onKeyDown={(e) => e.key === 'Enter' && askQuestion()}
                />
                <button className="btn btn-primary" disabled={loading} onClick={() => askQuestion()}>
                  <Send size={14} />
                </button>
              </div>
            </div>
          )}

          {tab === 'report' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
                <select className="select" style={{ width: 170 }} value={period} onChange={(e) => setPeriod(e.target.value as any)}>
                  <option value="daily">Отчёт за смену / день</option>
                  <option value="weekly">Отчёт за неделю</option>
                </select>
                <button className="btn btn-primary btn-sm" disabled={loading} onClick={() => runReport(false)}>
                  <Sparkles size={13} /> {loading ? 'Генерация...' : 'Сгенерировать AI-отчёт'}
                </button>
                <button className="btn btn-sm" disabled={loading} onClick={() => runReport(true)}>
                  <Send size={13} /> Сгенерировать и отправить в TG
                </button>
              </div>

              {report && (
                <div className="kanban-card" style={{ cursor: 'default', padding: 14 }}>
                  <div style={{ fontSize: 11, color: 'var(--text-dim)', marginBottom: 8 }}>Модель: {report.model_used}</div>
                  <div
                    style={{ whiteSpace: 'pre-wrap', lineHeight: 1.55 }}
                    dangerouslySetInnerHTML={{ __html: report.report }}
                  />
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
