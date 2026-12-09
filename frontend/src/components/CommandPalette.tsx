import React, { useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bot,
  Calendar,
  Columns3,
  GitBranch,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Table2,
} from 'lucide-react';
import type { CardItem, ViewMode } from '../types';

interface Props {
  cards: CardItem[];
  theme: 'dark' | 'light';
  onClose: () => void;
  onOpenCard: (cardId: string) => void;
  onSwitchView: (v: ViewMode) => void;
  onOpenCreateTask: () => void;
  onOpenAiModal: () => void;
  onOpenAiAssistant: () => void;
  onOpenSettings: () => void;
  onToggleTheme: () => void;
}

export const CommandPalette: React.FC<Props> = ({
  cards,
  theme,
  onClose,
  onOpenCard,
  onSwitchView,
  onOpenCreateTask,
  onOpenAiModal,
  onOpenAiAssistant,
  onOpenSettings,
  onToggleTheme,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);

  const actions = useMemo(
    () => [
      { id: 'new-task', label: 'Создать новую задачу', hint: 'N', icon: <Plus size={14} />, run: () => { onClose(); onOpenCreateTask(); } },
      { id: 'ai-task', label: 'Разобрать текст в задачу (AI)', hint: 'AI', icon: <Sparkles size={14} />, run: () => { onClose(); onOpenAiModal(); } },
      { id: 'ai-assistant', label: 'Открыть AI-ассистента (план смены, чат, отчёт)', hint: 'AI', icon: <Bot size={14} />, run: () => { onClose(); onOpenAiAssistant(); } },
      { id: 'v-kanban', label: 'Вид: Канбан-доска', hint: '1', icon: <Columns3 size={14} />, run: () => { onSwitchView('kanban'); onClose(); } },
      { id: 'v-table', label: 'Вид: Таблица', hint: '2', icon: <Table2 size={14} />, run: () => { onSwitchView('table'); onClose(); } },
      { id: 'v-cal', label: 'Вид: Календарь', hint: '3', icon: <Calendar size={14} />, run: () => { onSwitchView('calendar'); onClose(); } },
      { id: 'v-rpg', label: 'Вид: Карта деятельности (RPG)', hint: '', icon: <GitBranch size={14} color="#06b6d4" />, run: () => { onSwitchView('rpg'); onClose(); } },
      { id: 'v-analytics', label: 'Открыть Аналитику', hint: '', icon: <BarChart3 size={14} />, run: () => { onSwitchView('analytics'); onClose(); } },
      { id: 'v-sup', label: 'Открыть Портал супервайзера', hint: '', icon: <ShieldCheck size={14} />, run: () => { onSwitchView('supervisor'); onClose(); } },
      { id: 'settings', label: 'Настройки доски и интеграций', hint: '', icon: <Settings size={14} />, run: () => { onClose(); onOpenSettings(); } },
      { id: 'theme', label: theme === 'dark' ? 'Переключить на светлую тему' : 'Переключить на тёмную тему', hint: '', icon: theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />, run: () => { onToggleTheme(); onClose(); } },
    ],
    [theme, onClose, onOpenCreateTask, onOpenAiModal, onOpenAiAssistant, onSwitchView, onOpenSettings, onToggleTheme]
  );

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    const matchedActions = actions.filter((a) => !q || a.label.toLowerCase().includes(q));
    const matchedCards = q
      ? cards
          .filter((c) => c.title.toLowerCase().includes(q) || c.id.toLowerCase().includes(q))
          .slice(0, 8)
          .map((c) => ({
            id: `card-${c.id}`,
            label: c.title,
            hint: `#${c.id.slice(0, 6)}`,
            icon: <Search size={14} />,
            run: () => {
              onOpenCard(c.id);
              onClose();
            },
          }))
      : [];
    return [...matchedCards, ...matchedActions];
  }, [query, actions, cards, onOpenCard, onClose]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIdx((i) => Math.min(items.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Enter' && items[selectedIdx]) {
      e.preventDefault();
      items[selectedIdx].run();
    } else if (e.key === 'Escape') {
      onClose();
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="cmd-palette" onClick={(e) => e.stopPropagation()} onKeyDown={handleKeyDown}>
        <div className="cmd-input-wrap">
          <Search size={15} color="var(--text-dim)" />
          <input
            className="cmd-input"
            placeholder="Поиск задач или команда (напр. «план», «тема», название задачи)..."
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            autoFocus
          />
          <kbd className="kbd">Esc</kbd>
        </div>
        <div className="cmd-list">
          {items.length === 0 ? (
            <div style={{ padding: 16, textAlign: 'center', color: 'var(--text-dim)' }}>Ничего не найдено</div>
          ) : (
            items.map((it, idx) => (
              <button
                key={it.id}
                className={`cmd-item ${idx === selectedIdx ? 'selected' : ''}`}
                onMouseEnter={() => setSelectedIdx(idx)}
                onClick={it.run}
              >
                <span style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
                  <span style={{ color: 'var(--text-muted)', display: 'inline-flex' }}>{it.icon}</span>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{it.label}</span>
                </span>
                {it.hint && <kbd className="kbd">{it.hint}</kbd>}
              </button>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
