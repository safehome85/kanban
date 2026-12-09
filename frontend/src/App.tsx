import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  BarChart3,
  Bot,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Flame,
  FolderPlus,
  GitBranch,
  LayoutGrid,
  LogOut,
  Menu,
  Moon,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Table2,
  Target,
  User as UserIcon,
  X,
} from 'lucide-react';
import { api } from './api';
import { AiAssistantModal } from './components/AiAssistantModal';
import { AiParseModal } from './components/AiParseModal';
import { AnalyticsView } from './components/AnalyticsView';
import { CalendarView } from './components/CalendarView';
import { CardModal } from './components/CardModal';
import { CommandPalette } from './components/CommandPalette';
import { CreateModal } from './components/CreateModal';
import { KanbanView } from './components/KanbanView';
import { LoginView } from './components/LoginView';
import { RpgMapView } from './components/RpgMapView';
import { SettingsModal } from './components/SettingsModal';
import { SupervisorView } from './components/SupervisorView';
import { TableView } from './components/TableView';
import { ToastProvider, useToast } from './components/Toast';
import type {
  BoardBundle,
  Column,
  Project,
  SwimlaneMode,
  User,
  ViewMode,
} from './types';
import { getDueStatus } from './utils';

type PresetFilter = 'all' | 'mine' | 'focus' | 'overdue' | 'stagnant';

function KanbanWorkspace() {
  const { toast } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [projects, setProjects] = useState<Project[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [boardId, setBoardId] = useState<string>('');
  const [bundle, setBundle] = useState<BoardBundle | null>(null);

  const [view, setView] = useState<ViewMode>('kanban');
  const [swimlane, setSwimlane] = useState<SwimlaneMode>('none');
  const [preset, setPreset] = useState<PresetFilter>('all');
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (localStorage.getItem('kanban_theme') as 'dark' | 'light') || 'dark'
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [filterPriority, setFilterPriority] = useState('');
  const [filterAssignee, setFilterAssignee] = useState('');
  const [filterLabel, setFilterLabel] = useState('');
  const [filterScale, setFilterScale] = useState('');
  const [showArchived, setShowArchived] = useState(false);
  const [stagnationDays, setStagnationDays] = useState(3);

  // Modals / Drawers
  const [activeCardId, setActiveCardId] = useState<string | null>(null);
  const [showSettings, setShowSettings] = useState(false);
  const [showAiModal, setShowAiModal] = useState(false);
  const [showAiAssistant, setShowAiAssistant] = useState(false);
  const [showCmdPalette, setShowCmdPalette] = useState(false);
  const [createMode, setCreateMode] = useState<'task' | 'project' | 'board' | null>(null);
  const [syncTick, setSyncTick] = useState(0);
  const [wsLive, setWsLive] = useState(false);

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('kanban_theme', theme);
  }, [theme]);

  const loadWorkspace = useCallback(async () => {
    const [projs, usrs, stgs] = await Promise.all([api.getProjects(), api.getUsers(), api.getSettings()]);
    setProjects(projs);
    setUsers(usrs);
    setStagnationDays(stgs.stagnation_days || 3);
    setBoardId((prev) => {
      if (prev && projs.some((p) => p.boards.some((b) => b.id === prev))) return prev;
      return projs[0]?.boards[0]?.id || '';
    });
  }, []);

  const loadBoard = useCallback(async () => {
    if (!boardId) return;
    const data = await api.getBoard(boardId, showArchived);
    setBundle(data);
  }, [boardId, showArchived]);

  useEffect(() => {
    api
      .me()
      .then((u) => {
        setUser(u);
        if (u.role === 'supervisor') setView('supervisor');
        return loadWorkspace();
      })
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, [loadWorkspace]);

  useEffect(() => {
    if (user && boardId) {
      loadBoard();
    }
  }, [user, boardId, loadBoard, syncTick]);

  // Real-time WebSocket sync across all tabs, teammates, and Telegram bot
  useEffect(() => {
    if (!user) return;
    let ws: WebSocket | null = null;
    let closed = false;
    let timer: any = null;
    let debounceTimer: any = null;

    const connect = () => {
      if (closed) return;
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      ws = new WebSocket(`${proto}//${window.location.host}/api/ws`);
      ws.onopen = () => setWsLive(true);
      ws.onmessage = () => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          setSyncTick((t) => t + 1);
          loadWorkspace().catch(() => {});
        }, 200);
      };
      ws.onclose = () => {
        setWsLive(false);
        if (!closed) timer = setTimeout(connect, 2500);
      };
      ws.onerror = () => ws?.close();
    };
    connect();

    return () => {
      closed = true;
      clearTimeout(timer);
      clearTimeout(debounceTimer);
      ws?.close();
    };
  }, [user, loadWorkspace]);

  // Global keyboard shortcuts (Ctrl+K / Cmd+K, N, 1-3, Esc)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setShowCmdPalette((v) => !v);
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      const isTyping = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
      if (e.key === 'Escape') {
        setActiveCardId(null);
        setShowSettings(false);
        setShowAiModal(false);
        setShowAiAssistant(false);
        setShowCmdPalette(false);
        setCreateMode(null);
        setMobileMenuOpen(false);
        return;
      }
      if (isTyping) return;
      if (e.key === '/') {
        e.preventDefault();
        setShowCmdPalette(true);
      } else if (e.key === '1') setView('kanban');
      else if (e.key === '2') setView('table');
      else if (e.key === '3') setView('calendar');
      else if (e.key.toLowerCase() === 'n') setCreateMode('task');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const filteredCards = useMemo(() => {
    if (!bundle || !user) return [];
    const colMap = new Map(bundle.columns.map((c) => [c.id, c]));
    const q = search.trim().toLowerCase();
    return bundle.cards.filter((c) => {
      if (q && !c.title.toLowerCase().includes(q) && !(c.description || '').toLowerCase().includes(q)) {
        return false;
      }
      if (filterPriority && c.priority !== filterPriority) return false;
      if (filterAssignee && !c.assignee_ids.includes(filterAssignee)) return false;
      if (filterLabel && !c.label_ids.includes(filterLabel)) return false;
      if (filterScale && (c.scale || 'ops') !== filterScale) return false;

      const col = colMap.get(c.column_id);
      if (preset === 'mine' && !c.assignee_ids.includes(user.id) && c.creator_id !== user.id) return false;
      if (preset === 'focus' && !c.is_focus) return false;
      if (preset === 'overdue' && getDueStatus(c.due_date, c.is_due_completed, Boolean(col?.is_done_column)) !== 'overdue') {
        return false;
      }
      if (preset === 'stagnant') {
        const isBacklog = col?.name.toLowerCase().includes('бэклог') || col?.name.toLowerCase().includes('backlog');
        const days = c.column_changed_at ? Math.floor((Date.now() - new Date(c.column_changed_at).getTime()) / 86400000) : 0;
        if (col?.is_done_column || isBacklog || days < stagnationDays) return false;
      }
      return true;
    });
  }, [bundle, user, search, filterPriority, filterAssignee, filterLabel, filterScale, preset, stagnationDays]);

  const focusCards = useMemo(
    () => (bundle ? bundle.cards.filter((c) => Boolean(c.is_focus) && !c.is_archived) : []),
    [bundle]
  );

  if (!authChecked) {
    return <div className="login-page">Загрузка...</div>;
  }

  if (!user) {
    return (
      <LoginView
        onSuccess={async (u) => {
          setUser(u);
          if (u.role === 'supervisor') setView('supervisor');
          await loadWorkspace();
        }}
      />
    );
  }

  const handleMoveCard = async (cardId: string, toColumnId: string, patch?: Record<string, any>) => {
    await api.patchCard(cardId, { column_id: toColumnId, ...(patch || {}) });
    await loadBoard();
  };

  const handleQuickCreate = async (columnId: string, title: string, extra?: Record<string, any>) => {
    if (!bundle) return;
    await api.createCard({ board_id: bundle.board.id, column_id: columnId, title, ...(extra || {}) });
    toast('Задача создана', 'success');
    await loadBoard();
  };

  const handleToggleCollapse = async (col: Column) => {
    await api.patchColumn(col.id, { is_collapsed: !col.is_collapsed });
    await loadBoard();
  };

  const selectPreset = (p: PresetFilter) => {
    setPreset(p);
    if (view === 'analytics' || view === 'supervisor') setView('kanban');
    setMobileMenuOpen(false);
  };

  return (
    <div className="app-layout">
      {/* Left Compact Sidebar */}
      <aside className={`sidebar ${sidebarCollapsed ? 'collapsed' : ''} ${mobileMenuOpen ? 'mobile-open' : ''}`}>
        <div className="sidebar-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
            <div className="brand-mark">K</div>
            {!sidebarCollapsed && <b style={{ fontSize: 14, whiteSpace: 'nowrap' }}>Kanban L1</b>}
          </div>
          <button
            className="btn-icon hide-mobile"
            onClick={() => setSidebarCollapsed(!sidebarCollapsed)}
            title={sidebarCollapsed ? 'Развернуть' : 'Свернуть'}
          >
            {sidebarCollapsed ? <ChevronRight size={15} /> : <ChevronLeft size={15} />}
          </button>
          {mobileMenuOpen && (
            <button className="btn-icon" onClick={() => setMobileMenuOpen(false)}>
              <X size={16} />
            </button>
          )}
        </div>

        <div className="sidebar-body">
          <div>
            {!sidebarCollapsed && <div className="nav-group-label">Быстрые виды</div>}
            <button className={`nav-item ${preset === 'all' && view !== 'analytics' && view !== 'supervisor' ? 'active' : ''}`} onClick={() => selectPreset('all')}>
              <span className="nav-item-left"><LayoutGrid size={15} />{!sidebarCollapsed && <span className="nav-item-text">Все задачи</span>}</span>
            </button>
            <button className={`nav-item ${preset === 'mine' ? 'active' : ''}`} onClick={() => selectPreset('mine')}>
              <span className="nav-item-left"><UserIcon size={15} />{!sidebarCollapsed && <span className="nav-item-text">Мои задачи</span>}</span>
            </button>
            <button className={`nav-item ${preset === 'focus' ? 'active' : ''}`} onClick={() => selectPreset('focus')}>
              <span className="nav-item-left"><Target size={15} />{!sidebarCollapsed && <span className="nav-item-text">Фокус дня</span>}</span>
              {!sidebarCollapsed && focusCards.length > 0 && <span className="col-count">{focusCards.length}</span>}
            </button>
            <button className={`nav-item ${preset === 'overdue' ? 'active' : ''}`} onClick={() => selectPreset('overdue')}>
              <span className="nav-item-left"><Flame size={15} />{!sidebarCollapsed && <span className="nav-item-text">Горят / Просрочено</span>}</span>
            </button>
            <button className={`nav-item ${preset === 'stagnant' ? 'active' : ''}`} onClick={() => selectPreset('stagnant')}>
              <span className="nav-item-left"><Flame size={15} color="var(--warn)" />{!sidebarCollapsed && <span className="nav-item-text">Застой (&gt;{stagnationDays}д)</span>}</span>
            </button>
          </div>

          {!sidebarCollapsed && (
            <div>
              <div className="nav-group-label">
                <span>Проекты и доски</span>
                <button className="btn-icon" style={{ padding: 2 }} title="Новый проект" onClick={() => setCreateMode('project')}>
                  <FolderPlus size={13} />
                </button>
              </div>
              {projects.map((p) => (
                <div key={p.id} style={{ marginBottom: 6 }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '3px 8px', fontSize: 12, color: 'var(--text-dim)', fontWeight: 600 }}>
                    <span>{p.name}</span>
                    {bundle?.board.project_id === p.id && (
                      <button className="btn-icon" style={{ padding: 2 }} title="Новая доска" onClick={() => setCreateMode('board')}>
                        <Plus size={12} />
                      </button>
                    )}
                  </div>
                  {p.boards.map((b) => (
                    <button
                      key={b.id}
                      className={`nav-item ${boardId === b.id ? 'active' : ''}`}
                      onClick={() => {
                        setBoardId(b.id);
                        setMobileMenuOpen(false);
                      }}
                    >
                      <span className="nav-item-left">
                        <Columns3 size={14} />
                        <span className="nav-item-text">{b.name}</span>
                      </span>
                    </button>
                  ))}
                </div>
              ))}
            </div>
          )}

          <div>
            {!sidebarCollapsed && <div className="nav-group-label">Инструменты</div>}
            <button className={`nav-item ${view === 'rpg' ? 'active' : ''}`} onClick={() => { setView('rpg'); setMobileMenuOpen(false); }}>
              <span className="nav-item-left"><GitBranch size={15} color="#06b6d4" />{!sidebarCollapsed && <span className="nav-item-text">Карта (RPG)</span>}</span>
            </button>
            <button className={`nav-item ${view === 'analytics' ? 'active' : ''}`} onClick={() => { setView('analytics'); setMobileMenuOpen(false); }}>
              <span className="nav-item-left"><BarChart3 size={15} />{!sidebarCollapsed && <span className="nav-item-text">Аналитика</span>}</span>
            </button>
            <button className={`nav-item ${view === 'supervisor' ? 'active' : ''}`} onClick={() => { setView('supervisor'); setMobileMenuOpen(false); }}>
              <span className="nav-item-left"><ShieldCheck size={15} />{!sidebarCollapsed && <span className="nav-item-text">Супервайзер</span>}</span>
            </button>
            <button className="nav-item" onClick={() => { setShowAiAssistant(true); setMobileMenuOpen(false); }}>
              <span className="nav-item-left"><Bot size={15} color="var(--accent)" />{!sidebarCollapsed && <span className="nav-item-text">AI-ассистент</span>}</span>
            </button>
            <button className="nav-item" onClick={() => { setShowSettings(true); setMobileMenuOpen(false); }}>
              <span className="nav-item-left"><Settings size={15} />{!sidebarCollapsed && <span className="nav-item-text">Настройки</span>}</span>
            </button>
          </div>
        </div>

        <div className="sidebar-footer">
          {!sidebarCollapsed && (
            <div style={{ display: 'flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
              <span className="avatar" style={{ background: user.avatar_color, marginLeft: 0 }}>
                {user.name[0]?.toUpperCase()}
              </span>
              <span style={{ fontSize: 12, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {user.name}
              </span>
            </div>
          )}
          <div style={{ display: 'flex', gap: 2 }}>
            <button className="btn-icon" title="Тема" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')}>
              {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
            </button>
            <button
              className="btn-icon"
              title="Выйти"
              onClick={async () => {
                await api.logout();
                setUser(null);
              }}
            >
              <LogOut size={15} />
            </button>
          </div>
        </div>
      </aside>

      {/* Main Content */}
      <div className="main-area">
        <header className="commandbar">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0, flex: 1 }}>
            <button className="btn-icon mobile-only" onClick={() => setMobileMenuOpen(true)} title="Меню">
              <Menu size={17} />
            </button>
            <button className="cmd-trigger" onClick={() => setShowCmdPalette(true)}>
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Search size={13} /> <span style={{ fontSize: 12 }}>Поиск и команды...</span>
              </span>
              <kbd className="kbd hide-mobile">Ctrl+K</kbd>
            </button>

            <div className="view-tabs hide-mobile">
              <button className={`view-tab ${view === 'kanban' ? 'active' : ''}`} onClick={() => setView('kanban')}>
                <Columns3 size={14} /> Канбан
              </button>
              <button className={`view-tab ${view === 'table' ? 'active' : ''}`} onClick={() => setView('table')}>
                <Table2 size={14} /> Таблица
              </button>
              <button className={`view-tab ${view === 'calendar' ? 'active' : ''}`} onClick={() => setView('calendar')}>
                <Calendar size={14} /> Календарь
              </button>
              <button className={`view-tab ${view === 'rpg' ? 'active' : ''}`} onClick={() => setView('rpg')}>
                <GitBranch size={14} color="#06b6d4" /> Карта (RPG)
              </button>
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <span
              className="hide-mobile"
              title={wsLive ? 'Подключено: автообновление в реальном времени' : 'Переподключение...'}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                fontSize: 11,
                padding: '3px 8px',
                borderRadius: 99,
                border: '1px solid var(--border)',
                color: wsLive ? 'var(--success)' : 'var(--warn)',
                background: 'var(--bg-input)',
              }}
            >
              <span
                style={{
                  width: 6,
                  height: 6,
                  borderRadius: '50%',
                  background: wsLive ? 'var(--success)' : 'var(--warn)',
                }}
              />
              {wsLive ? 'Live' : 'Sync...'}
            </span>
            {(view === 'kanban' || view === 'table' || view === 'calendar') && (
              <button
                className={`btn btn-sm mobile-only ${mobileFiltersOpen ? 'btn-primary' : ''}`}
                onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}
                title="Фильтры"
              >
                <SlidersHorizontal size={13} />
              </button>
            )}
            <button className="btn btn-sm hide-mobile" onClick={() => setShowAiModal(true)}>
              <Sparkles size={13} color="var(--accent)" /> AI-задача
            </button>
            <button className="btn btn-primary btn-sm" onClick={() => setCreateMode('task')}>
              <Plus size={14} /> <span className="hide-mobile">Задача</span>
            </button>
          </div>
        </header>

        {/* Filter bar */}
        {(view === 'kanban' || view === 'table' || view === 'calendar') && (
          <div className={`filterbar ${mobileFiltersOpen ? '' : 'mobile-collapsed'}`}>
            <input
              className="input"
              style={{ width: 170, height: 29, fontSize: 12 }}
              placeholder="Фильтр по тексту..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select className="select filter-select" value={filterPriority} onChange={(e) => setFilterPriority(e.target.value)}>
              <option value="">Приоритет</option>
              <option value="urgent">Срочно</option>
              <option value="high">Высокий</option>
              <option value="medium">Средний</option>
              <option value="low">Низкий</option>
            </select>
            <select className="select filter-select" value={filterAssignee} onChange={(e) => setFilterAssignee(e.target.value)}>
              <option value="">Исполнитель</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
            </select>
            {bundle && bundle.labels.length > 0 && (
              <select className="select filter-select" value={filterLabel} onChange={(e) => setFilterLabel(e.target.value)}>
                <option value="">Метка</option>
                {bundle.labels.map((lb) => (
                  <option key={lb.id} value={lb.id}>{lb.name}</option>
                ))}
              </select>
            )}
            <select className="select filter-select" value={filterScale} onChange={(e) => setFilterScale(e.target.value)}>
              <option value="">Масштаб</option>
              <option value="ops">Оперативные</option>
              <option value="epic">Эпики / Проекты</option>
            </select>
            {view === 'kanban' && (
              <select className="select filter-select" value={swimlane} onChange={(e) => setSwimlane(e.target.value as SwimlaneMode)}>
                <option value="none">Свимлайны: нет</option>
                <option value="priority">По приоритету</option>
                <option value="assignee">По исполнителю</option>
                <option value="label">По метке</option>
              </select>
            )}
            <button className={`filter-chip ${showArchived ? 'active' : ''}`} onClick={() => setShowArchived(!showArchived)}>
              Архив
            </button>
            {(preset !== 'all' || search || filterPriority || filterAssignee || filterLabel || filterScale) && (
              <button
                className="btn btn-sm"
                onClick={() => {
                  setPreset('all');
                  setSearch('');
                  setFilterPriority('');
                  setFilterAssignee('');
                  setFilterLabel('');
                  setFilterScale('');
                }}
              >
                Сбросить
              </button>
            )}
          </div>
        )}

        {/* Focus strip */}
        {focusCards.length > 0 && view === 'kanban' && (
          <div className="focus-strip">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontWeight: 600, fontSize: 12, color: 'var(--accent)', whiteSpace: 'nowrap' }}>
              <Target size={13} /> Фокус ({focusCards.length}):
            </span>
            {focusCards.map((fc) => (
              <span
                key={fc.id}
                className="custom-chip"
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, cursor: 'pointer', whiteSpace: 'nowrap', background: 'var(--bg-elevated)' }}
                onClick={() => setActiveCardId(fc.id)}
              >
                {fc.title}
                <button
                  className="btn-icon"
                  style={{ padding: 0 }}
                  onClick={async (e) => {
                    e.stopPropagation();
                    await api.patchCard(fc.id, { is_focus: false });
                    await loadBoard();
                  }}
                >
                  <X size={11} />
                </button>
              </span>
            ))}
          </div>
        )}

        <main className="workspace">
          {!bundle ? (
            <div style={{ color: 'var(--text-muted)' }}>Загрузка доски...</div>
          ) : view === 'kanban' ? (
            <KanbanView
              columns={bundle.columns}
              cards={filteredCards}
              labels={bundle.labels}
              customFields={bundle.custom_fields}
              users={users}
              swimlane={swimlane}
              stagnationDays={stagnationDays}
              onOpenCard={setActiveCardId}
              onMoveCard={handleMoveCard}
              onQuickCreate={handleQuickCreate}
              onToggleCollapse={handleToggleCollapse}
              onToggleFocus={async (card) => {
                await api.patchCard(card.id, { is_focus: !card.is_focus });
                toast(card.is_focus ? 'Убрано из фокуса дня' : 'Добавлено в фокус дня', 'info');
                await loadBoard();
              }}
            />
          ) : view === 'table' ? (
            <TableView
              columns={bundle.columns}
              cards={filteredCards}
              labels={bundle.labels}
              users={users}
              onOpenCard={setActiveCardId}
              onBulkAction={async (payload) => {
                await api.bulkCards(payload);
                toast('Массовое обновление выполнено', 'success');
                await loadBoard();
              }}
            />
          ) : view === 'calendar' ? (
            <CalendarView cards={filteredCards} columns={bundle.columns} onOpenCard={setActiveCardId} />
          ) : view === 'rpg' ? (
            <RpgMapView
              boardId={bundle.board.id}
              currentUserId={user.id}
              syncTick={syncTick}
              onOpenFullCard={setActiveCardId}
              onChanged={loadBoard}
            />
          ) : view === 'analytics' ? (
            <AnalyticsView boardId={bundle.board.id} syncTick={syncTick} onOpenCard={setActiveCardId} />
          ) : (
            <SupervisorView
              columns={bundle.columns}
              cards={filteredCards}
              users={users}
              currentUser={user}
              onOpenCard={setActiveCardId}
              onQuickCreate={handleQuickCreate}
              onOpenAiModal={() => setShowAiModal(true)}
            />
          )}
        </main>

        {/* Mobile Bottom Nav */}
        <nav className="mobile-bottom-nav">
          <button className={`btn-icon ${view === 'kanban' ? 'active' : ''}`} onClick={() => setView('kanban')}>
            <Columns3 size={18} />
          </button>
          <button className={`btn-icon ${view === 'table' ? 'active' : ''}`} onClick={() => setView('table')}>
            <Table2 size={18} />
          </button>
          <button className={`btn-icon ${view === 'rpg' ? 'active' : ''}`} onClick={() => setView('rpg')}>
            <GitBranch size={18} color="#06b6d4" />
          </button>
          <button className="btn-icon" onClick={() => setShowAiAssistant(true)}>
            <Bot size={18} color="var(--accent)" />
          </button>
          <button className="btn-icon" onClick={() => setCreateMode('task')}>
            <Plus size={19} />
          </button>
          <button className="btn-icon" onClick={() => setMobileMenuOpen(true)}>
            <Menu size={18} />
          </button>
        </nav>
      </div>

      {/* Modals & Drawers */}
      {activeCardId && bundle && (
        <CardModal
          cardId={activeCardId}
          columns={bundle.columns}
          labels={bundle.labels}
          customFields={bundle.custom_fields}
          users={users}
          allCards={bundle.cards}
          syncTick={syncTick}
          onClose={() => setActiveCardId(null)}
          onChanged={loadBoard}
          onOpenCard={setActiveCardId}
        />
      )}

      {showSettings && bundle && (
        <SettingsModal
          boardId={bundle.board.id}
          columns={bundle.columns}
          labels={bundle.labels}
          customFields={bundle.custom_fields}
          rules={bundle.automation_rules}
          users={users}
          currentUser={user}
          onClose={() => setShowSettings(false)}
          onChanged={async () => {
            await loadWorkspace();
            await loadBoard();
          }}
        />
      )}

      {showAiModal && bundle && (
        <AiParseModal
          boardId={bundle.board.id}
          columns={bundle.columns}
          users={users}
          onClose={() => setShowAiModal(false)}
          onCreated={() => {
            toast('Задача создана через AI', 'success');
            loadBoard();
          }}
        />
      )}

      {showAiAssistant && bundle && (
        <AiAssistantModal
          boardId={bundle.board.id}
          onClose={() => setShowAiAssistant(false)}
          onOpenCard={setActiveCardId}
          onChanged={loadBoard}
        />
      )}

      {showCmdPalette && bundle && (
        <CommandPalette
          cards={bundle.cards}
          theme={theme}
          onClose={() => setShowCmdPalette(false)}
          onOpenCard={setActiveCardId}
          onSwitchView={setView}
          onOpenCreateTask={() => setCreateMode('task')}
          onOpenAiModal={() => setShowAiModal(true)}
          onOpenAiAssistant={() => setShowAiAssistant(true)}
          onOpenSettings={() => setShowSettings(true)}
          onToggleTheme={() => setTheme(theme === 'dark' ? 'light' : 'dark')}
        />
      )}

      {createMode === 'task' && bundle && (
        <CreateModal
          mode="task"
          columns={bundle.columns}
          labels={bundle.labels}
          users={users}
          onClose={() => setCreateMode(null)}
          onSubmitTask={async (data) => {
            await api.createCard({ board_id: bundle.board.id, ...data });
            toast('Задача создана', 'success');
            await loadBoard();
          }}
        />
      )}

      {createMode === 'project' && (
        <CreateModal
          mode="project"
          onClose={() => setCreateMode(null)}
          onSubmitSimple={async (name) => {
            const res = await api.createProject(name);
            toast('Проект создан', 'success');
            await loadWorkspace();
            setBoardId(res.default_board_id);
          }}
        />
      )}

      {createMode === 'board' && bundle && (
        <CreateModal
          mode="board"
          onClose={() => setCreateMode(null)}
          onSubmitSimple={async (name) => {
            const res = await api.createBoard(bundle.board.project_id, name);
            toast('Доска создана', 'success');
            await loadWorkspace();
            setBoardId(res.id);
          }}
        />
      )}
    </div>
  );
}

export function App() {
  return (
    <ToastProvider>
      <KanbanWorkspace />
    </ToastProvider>
  );
}

export default App;
