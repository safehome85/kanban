import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  GitBranch,
  Link2,
  List,
  Maximize,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Search,
  SlidersHorizontal,
  Sparkles,
  Target,
  User as UserIcon,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api';
import type { Column } from '../types';
import { PRIORITY_META, TASK_TYPE_META, formatDateTime, formatDueShort, getInitials, isUrgentAttention } from '../utils';
import { useToast } from './Toast';

interface RpgCard {
  id: string;
  board_id: string;
  column_id: string;
  column_name: string;
  column_color: string;
  branch: 'now' | 'done' | 'planned';
  parent_card_id: string | null;
  title: string;
  description: string;
  priority: keyof typeof PRIORITY_META;
  task_type: keyof typeof TASK_TYPE_META;
  is_focus: number;
  is_due_completed: number;
  column_changed_at: string;
  due_date: string | null;
  created_at: string;
  updated_at: string;
  assignee_ids: string[];
  label_ids: string[];
  dependencies: Array<{ depends_on_card_id: string; relation_type: string }>;
  subtask_ids: string[];
  activity: Array<{ action_type: string; details_json: string; created_at: string; user_name: string | null }>;
  impact_notes: string;
}

interface RpgUser {
  id: string;
  username: string;
  name: string;
  role: string;
  avatar_color: string;
}

interface Props {
  boardId: string;
  currentUserId: string;
  syncTick?: number;
  onOpenFullCard: (cardId: string) => void;
  onChanged: () => void;
}

const BRANCH_META = {
  now: { label: 'СЕЙЧАС', color: '#06b6d4' },
  done: { label: 'СДЕЛАНО', color: '#10b981' },
  planned: { label: 'ПЛАНЫ', color: '#a855f7' },
} as const;

const DEFAULT_BRANCH_LIMIT = 6;

export const RpgMapView: React.FC<Props> = ({ boardId, currentUserId, syncTick = 0, onOpenFullCard, onChanged }) => {
  const { toast } = useToast();
  const [data, setData] = useState<{ users: RpgUser[]; columns: Column[]; labels: any[]; cards: RpgCard[] } | null>(null);
  const [selectedUserId, setSelectedUserId] = useState<string>(currentUserId);
  const [userSearch, setUserSearch] = useState('');
  const [selectedCardId, setSelectedCardId] = useState<string | null>(null);
  const [hoveredCardId, setHoveredCardId] = useState<string | null>(null);

  // Panels & branches collapse
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileMode, setMobileMode] = useState<'tree' | 'branches'>('branches');
  const [mobileBranch, setMobileBranch] = useState<'now' | 'done' | 'planned'>('now');
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [mobileSheetOpen, setMobileSheetOpen] = useState(false);
  const [collapsedBranches, setCollapsedBranches] = useState<Record<'now' | 'done' | 'planned', boolean>>({
    now: false,
    done: true,
    planned: false,
  });
  const [expandedLimits, setExpandedLimits] = useState<Record<'now' | 'done' | 'planned', boolean>>({
    now: true,
    done: false,
    planned: false,
  });

  // Filters
  const [cardSearch, setCardSearch] = useState('');
  const [periodFilter, setPeriodFilter] = useState<'all' | '7' | '30'>('all');
  const [branchFilter, setBranchFilter] = useState<'all' | 'now' | 'done' | 'planned'>('all');
  const [typeFilter, setTypeFilter] = useState('all');
  const [relationFilter, setRelationFilter] = useState<'all' | 'solo' | 'collab' | 'linked'>('all');

  // Pan & Zoom
  const canvasWrapRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const draggingRef = useRef<{ active: boolean; sx: number; sy: number; px: number; py: number }>({
    active: false,
    sx: 0,
    sy: 0,
    px: 0,
    py: 0,
  });
  const pinchRef = useRef<{ active: boolean; startDist: number; startZoom: number }>({
    active: false,
    startDist: 0,
    startZoom: 1,
  });
  const suppressClickUntilRef = useRef<number>(0);

  // Inspector edits
  const [impactDraft, setImpactDraft] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [depTargetId, setDepTargetId] = useState('');

  const load = useCallback(async () => {
    const res = await api.getRpgMap(boardId);
    setData(res);
    if (res.users?.length && !res.users.some((u: RpgUser) => u.id === selectedUserId)) {
      setSelectedUserId(res.users[0].id);
    }
  }, [boardId, selectedUserId]);

  useEffect(() => {
    load();
  }, [load, syncTick]);

  const userMap = useMemo(() => new Map((data?.users || []).map((u) => [u.id, u])), [data]);
  const labelMap = useMemo(() => new Map((data?.labels || []).map((l) => [l.id, l])), [data]);

  // Target column IDs for quick branch switches
  const branchTargetCol = useMemo(() => {
    const cols = data?.columns || [];
    const doneCol = cols.find((c) => Boolean(c.is_done_column)) || cols[cols.length - 1];
    const plannedCol = cols.find((c) => /бэклог|backlog|план/i.test(c.name)) || cols[0];
    const nowCol = cols.find((c) => !c.is_done_column && c.id !== plannedCol?.id) || cols[1] || cols[0];
    return { now: nowCol?.id, done: doneCol?.id, planned: plannedCol?.id };
  }, [data?.columns]);

  const userCardsAll = useMemo(() => {
    if (!data) return [];
    return data.cards.filter((c) => c.assignee_ids.includes(selectedUserId));
  }, [data, selectedUserId]);

  const filteredCards = useMemo(() => {
    const now = Date.now();
    const q = cardSearch.trim().toLowerCase();
    return userCardsAll.filter((c) => {
      if (q && !c.title.toLowerCase().includes(q) && !(c.description || '').toLowerCase().includes(q)) return false;
      if (branchFilter !== 'all' && c.branch !== branchFilter) return false;
      if (typeFilter !== 'all' && c.task_type !== typeFilter) return false;
      if (periodFilter !== 'all') {
        const days = parseInt(periodFilter, 10);
        const upd = new Date(c.updated_at).getTime();
        if (!Number.isNaN(upd) && now - upd > days * 86400000) return false;
      }
      if (relationFilter === 'solo' && c.assignee_ids.length > 1) return false;
      if (relationFilter === 'collab' && c.assignee_ids.length <= 1) return false;
      if (relationFilter === 'linked' && c.dependencies.length === 0 && c.subtask_ids.length === 0 && !c.parent_card_id) {
        return false;
      }
      return true;
    });
  }, [userCardsAll, cardSearch, branchFilter, typeFilter, periodFilter, relationFilter]);

  const selectedCard = useMemo(
    () => (data?.cards || []).find((c) => c.id === selectedCardId) || filteredCards[0] || null,
    [data, selectedCardId, filteredCards]
  );

  useEffect(() => {
    setImpactDraft(selectedCard?.impact_notes || '');
  }, [selectedCard?.id, selectedCard?.impact_notes]);

  // Compute RPG graph coordinates with collapsible branches & "Show more"
  const layout = useMemo(() => {
    const branches: Array<'now' | 'done' | 'planned'> = ['now', 'done', 'planned'];
    const nodeW = 230;
    const nodeH = 108;
    const gapX = 32;
    const gapY = 18;
    const startX = 280;
    const colsPerRow = 3;

    const nodes: Array<{ card: RpgCard; x: number; y: number; branch: 'now' | 'done' | 'planned' }> = [];
    const branchHeaders: Array<{
      branch: 'now' | 'done' | 'planned';
      x: number;
      y: number;
      totalCount: number;
      visibleCount: number;
      collapsed: boolean;
      moreY?: number;
    }> = [];

    let curY = 24;
    for (const b of branches) {
      if (branchFilter !== 'all' && branchFilter !== b) continue;
      const bCardsAll = filteredCards.filter((c) => c.branch === b);
      const isCollapsed = collapsedBranches[b];
      const showAll = expandedLimits[b] || Boolean(cardSearch.trim());
      const bCards = isCollapsed ? [] : showAll ? bCardsAll : bCardsAll.slice(0, DEFAULT_BRANCH_LIMIT);

      const headerY = curY;
      const headerOffset = 38;
      let moreY: number | undefined;

      if (!isCollapsed && bCards.length > 0) {
        bCards.forEach((c, idx) => {
          const col = idx % colsPerRow;
          const row = Math.floor(idx / colsPerRow);
          nodes.push({
            card: c,
            x: startX + 22 + col * (nodeW + gapX),
            y: headerY + headerOffset + row * (nodeH + gapY),
            branch: b,
          });
        });
        const rows = Math.ceil(bCards.length / colsPerRow);
        curY += headerOffset + rows * (nodeH + gapY);
        if (bCardsAll.length > bCards.length) {
          moreY = curY - 4;
          curY += 34;
        }
        curY += 18;
      } else {
        curY += 50;
      }

      branchHeaders.push({
        branch: b,
        x: startX,
        y: headerY,
        totalCount: bCardsAll.length,
        visibleCount: bCards.length,
        collapsed: isCollapsed,
        moreY,
      });
    }

    const totalH = Math.max(440, curY + 24);
    const rootX = 28;
    const rootY = Math.round(totalH / 2 - 70);
    const totalW = startX + 22 + colsPerRow * (nodeW + gapX) + 40;

    // Real relationships ONLY (dependencies + parent-subtask + shared collaborators)
    const nodeMap = new Map(nodes.map((n) => [n.card.id, n]));
    const edges: Array<{
      fromId: string;
      toId: string;
      from: { x: number; y: number };
      to: { x: number; y: number };
      kind: 'dep' | 'collab';
    }> = [];

    for (const n of nodes) {
      for (const dep of n.card.dependencies) {
        const target = nodeMap.get(dep.depends_on_card_id);
        if (target) {
          edges.push({
            fromId: n.card.id,
            toId: target.card.id,
            from: { x: n.x + nodeW / 2, y: n.y + nodeH },
            to: { x: target.x + nodeW / 2, y: target.y },
            kind: 'dep',
          });
        }
      }
      if (n.card.parent_card_id && nodeMap.has(n.card.parent_card_id)) {
        const parent = nodeMap.get(n.card.parent_card_id)!;
        edges.push({
          fromId: parent.card.id,
          toId: n.card.id,
          from: { x: parent.x + nodeW, y: parent.y + nodeH / 2 },
          to: { x: n.x, y: n.y + nodeH / 2 },
          kind: 'dep',
        });
      }
    }

    // Subtle collab links between cards that share another collaborator (not the root user)
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      const othersA = a.card.assignee_ids.filter((id) => id !== selectedUserId);
      if (!othersA.length) continue;
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (b.card.assignee_ids.some((id) => othersA.includes(id))) {
          edges.push({
            fromId: a.card.id,
            toId: b.card.id,
            from: { x: a.x + nodeW, y: a.y + nodeH / 2 },
            to: { x: b.x, y: b.y + nodeH / 2 },
            kind: 'collab',
          });
          break; // Keep 1 clean link per node to avoid clutter
        }
      }
    }

    return { nodes, branchHeaders, rootX, rootY, totalW, totalH, nodeW, nodeH, edges };
  }, [filteredCards, branchFilter, collapsedBranches, expandedLimits, cardSearch, selectedUserId]);

  // Chain spotlight: activates on hover so the board stays crisp and readable at rest
  const spotlightId = hoveredCardId;
  const connectedSet = useMemo(() => {
    if (!spotlightId) return null;
    const set = new Set<string>([spotlightId]);
    for (const e of layout.edges) {
      if (e.fromId === spotlightId) set.add(e.toId);
      if (e.toId === spotlightId) set.add(e.fromId);
    }
    return set;
  }, [spotlightId, layout.edges]);

  const fitToScreen = useCallback(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const scaleX = (rect.width - 28) / layout.totalW;
    const scaleY = (rect.height - 56) / layout.totalH;
    const nextZoom = Math.min(1.05, Math.max(0.35, Number(Math.min(scaleX, scaleY).toFixed(2))));
    setZoom(nextZoom);
    setPan({ x: 8, y: 8 });
  }, [layout.totalW, layout.totalH]);

  // Auto-fit when opening the tab or switching specialist
  const fittedForUserRef = useRef<string | null>(null);
  useEffect(() => {
    if (!data || fittedForUserRef.current === selectedUserId) return;
    const id = requestAnimationFrame(() => {
      fitToScreen();
      fittedForUserRef.current = selectedUserId;
    });
    return () => cancelAnimationFrame(id);
  }, [data, selectedUserId, fitToScreen]);

  // Mouse-wheel zoom directly on the canvas (non-passive so page doesn't scroll)
  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const onWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const step = e.deltaY > 0 ? -0.07 : 0.07;
      setZoom((z) => Math.min(1.8, Math.max(0.35, Number((z + step).toFixed(2)))));
    };
    el.addEventListener('wheel', onWheelNative, { passive: false });
    return () => el.removeEventListener('wheel', onWheelNative);
  }, [data]);

  if (!data) {
    return <div style={{ color: 'var(--text-muted)' }}>Загрузка карты деятельности...</div>;
  }

  const activeUser = userMap.get(selectedUserId) || data.users[0];
  const stats = {
    total: userCardsAll.length,
    now: userCardsAll.filter((c) => c.branch === 'now').length,
    done: userCardsAll.filter((c) => c.branch === 'done').length,
    planned: userCardsAll.filter((c) => c.branch === 'planned').length,
    solo: userCardsAll.filter((c) => c.assignee_ids.length <= 1).length,
    collab: userCardsAll.filter((c) => c.assignee_ids.length > 1).length,
    links: userCardsAll.reduce((acc, c) => acc + c.dependencies.length + c.subtask_ids.length, 0),
  };

  const roleLabel = (r: string) => (r === 'admin' ? 'Руководитель' : r === 'supervisor' ? 'Супервайзер' : 'Специалист 1 линии');

  const moveCardBranch = async (card: RpgCard, target: 'now' | 'done' | 'planned') => {
    const colId = branchTargetCol[target];
    if (!colId || colId === card.column_id) return;
    await api.patchCard(card.id, { column_id: colId });
    toast(`Перенесено в «${BRANCH_META[target].label}»`, 'success');
    await load();
    onChanged();
  };

  return (
    <div
      className="rpg-shell"
      style={
        {
          '--rpg-left-w': leftOpen ? '240px' : '42px',
          '--rpg-right-w': rightOpen ? '315px' : '42px',
        } as React.CSSProperties
      }
    >
      {/* Left Specialists Column */}
      <aside className="rpg-left">
        <div className="rpg-left-head" style={{ justifyContent: 'space-between' }}>
          {leftOpen && (
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Users size={14} /> СПЕЦИАЛИСТЫ
            </span>
          )}
          <button className="btn-icon" style={{ padding: 3 }} onClick={() => setLeftOpen(!leftOpen)} title="Свернуть/развернуть">
            {leftOpen ? <ChevronLeft size={14} /> : <ChevronRight size={14} />}
          </button>
        </div>

        {leftOpen && (
          <>
            <div style={{ padding: '8px 10px' }}>
              <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Search size={13} style={{ position: 'absolute', left: 9, color: 'var(--text-dim)' }} />
                <input
                  className="input"
                  style={{ paddingLeft: 28, height: 30, fontSize: 12 }}
                  placeholder="Поиск специалиста..."
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                />
              </div>
            </div>
            <div className="rpg-spec-list">
              {data.users
                .filter((u) => !userSearch.trim() || u.name.toLowerCase().includes(userSearch.toLowerCase()))
                .map((u) => {
                  const uCards = data.cards.filter((c) => c.assignee_ids.includes(u.id));
                  const doneCount = uCards.filter((c) => c.branch === 'done').length;
                  const nowCount = uCards.filter((c) => c.branch === 'now').length;
                  const doneRatio = uCards.length ? Math.round((doneCount / uCards.length) * 100) : 0;
                  const active = u.id === activeUser?.id;
                  return (
                    <button
                      key={u.id}
                      className={`rpg-spec-card ${active ? 'active' : ''}`}
                      onClick={() => {
                        setSelectedUserId(u.id);
                        setSelectedCardId(null);
                        setPan({ x: 0, y: 0 });
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 9, width: '100%' }}>
                        <span className="avatar" style={{ width: 32, height: 32, fontSize: 12, background: u.avatar_color, marginLeft: 0 }}>
                          {getInitials(u.name)}
                        </span>
                        <div style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                            <b style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{u.name}</b>
                            <span className="tabular" style={{ fontWeight: 700, fontSize: 13 }}>{uCards.length}</span>
                          </div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                            {roleLabel(u.role)}
                          </div>
                          <div style={{ fontSize: 10.5, color: 'var(--text-dim)', marginTop: 3 }} className="tabular">
                            В работе: {nowCount} • Готово: {doneCount}
                          </div>
                          <div className="rpg-xp-bar" title={`Выполнено: ${doneRatio}%`}>
                            <div className="rpg-xp-fill" style={{ width: `${Math.max(8, doneRatio)}%` }} />
                          </div>
                        </div>
                      </div>
                    </button>
                  );
                })}
            </div>
          </>
        )}
      </aside>

      {/* Center RPG Map Canvas */}
      <section className="rpg-center">
        {/* Mobile Specialists Horizontal Strip */}
        <div className="rpg-mobile-specs">
          {data.users.map((u) => {
            const cnt = data.cards.filter((c) => c.assignee_ids.includes(u.id)).length;
            const active = u.id === activeUser?.id;
            return (
              <button
                key={u.id}
                className={`rpg-mobile-spec-pill ${active ? 'active' : ''}`}
                onClick={() => {
                  setSelectedUserId(u.id);
                  setSelectedCardId(null);
                  setPan({ x: 0, y: 0 });
                }}
              >
                <span className="avatar" style={{ width: 20, height: 20, fontSize: 9, background: u.avatar_color, marginLeft: 0 }}>
                  {getInitials(u.name)}
                </span>
                <span>{u.name}</span>
                <b className="tabular">{cnt}</b>
              </button>
            );
          })}
        </div>

        <div className="rpg-toolbar">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <b style={{ fontSize: 15 }}>{activeUser?.name}</b>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <div className="view-tabs mobile-only">
                <button className={`view-tab ${mobileMode === 'branches' ? 'active' : ''}`} onClick={() => setMobileMode('branches')}>
                  <List size={13} /> Список
                </button>
                <button className={`view-tab ${mobileMode === 'tree' ? 'active' : ''}`} onClick={() => setMobileMode('tree')}>
                  <GitBranch size={13} /> Граф
                </button>
              </div>
              <button
                className={`btn btn-sm mobile-only ${mobileFiltersOpen ? 'btn-primary' : ''}`}
                onClick={() => setMobileFiltersOpen(!mobileFiltersOpen)}
                title="Фильтры и поиск"
              >
                <SlidersHorizontal size={13} />
              </button>
              <div className={mobileFiltersOpen ? '' : 'rpg-mobile-collapsed'} style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                <Search size={13} style={{ position: 'absolute', left: 9, color: 'var(--text-dim)' }} />
                <input
                  className="input"
                  style={{ paddingLeft: 28, height: 29, width: 175, fontSize: 12 }}
                  placeholder="Поиск по карте..."
                  value={cardSearch}
                  onChange={(e) => setCardSearch(e.target.value)}
                />
              </div>
            </div>
          </div>

          <div className={mobileFiltersOpen ? '' : 'rpg-mobile-collapsed'} style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
            <select className="select filter-select" value={periodFilter} onChange={(e) => setPeriodFilter(e.target.value as any)}>
              <option value="all">Период: Все</option>
              <option value="7">За 7 дней</option>
              <option value="30">За 30 дней</option>
            </select>
            <select className="select filter-select" value={branchFilter} onChange={(e) => setBranchFilter(e.target.value as any)}>
              <option value="all">Статус: Все</option>
              <option value="now">Сейчас (в работе)</option>
              <option value="done">Сделано</option>
              <option value="planned">Планы</option>
            </select>
            <select className="select filter-select" value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)}>
              <option value="all">Тип: Все</option>
              {Object.entries(TASK_TYPE_META).map(([k, v]) => (
                <option key={k} value={k}>{v.label}</option>
              ))}
            </select>
            <select className="select filter-select" value={relationFilter} onChange={(e) => setRelationFilter(e.target.value as any)}>
              <option value="all">Формат: Все</option>
              <option value="solo">Соло (1)</option>
              <option value="collab">Совместно (2+)</option>
              <option value="linked">Со связями</option>
            </select>
          </div>

          <div className={`rpg-stats-row ${mobileFiltersOpen ? '' : 'rpg-mobile-collapsed'}`}>
            <span className="rpg-stat-pill">Всего: <b className="tabular">{stats.total}</b></span>
            <span className="rpg-stat-pill" style={{ color: '#06b6d4' }}>В работе: <b className="tabular">{stats.now}</b></span>
            <span className="rpg-stat-pill" style={{ color: '#10b981' }}>Завершено: <b className="tabular">{stats.done}</b></span>
            <span className="rpg-stat-pill" style={{ color: '#a855f7' }}>Планы: <b className="tabular">{stats.planned}</b></span>
            <span className="rpg-stat-pill">Соло: <b className="tabular">{stats.solo}</b> • Вместе: <b className="tabular">{stats.collab}</b></span>
            <span className="rpg-stat-pill">Связи: <b className="tabular">{stats.links}</b></span>
          </div>
        </div>

        {/* Mobile Segmented Tabs + Natural Scroll List */}
        {mobileMode === 'branches' && (
          <>
            <div className="rpg-mobile-tabs">
              {(['now', 'done', 'planned'] as const).map((b) => {
                const cnt = filteredCards.filter((c) => c.branch === b).length;
                const active = mobileBranch === b;
                return (
                  <button
                    key={b}
                    className={`rpg-mobile-tab ${active ? 'active' : ''}`}
                    style={active ? { borderColor: BRANCH_META[b].color, color: BRANCH_META[b].color } : undefined}
                    onClick={() => setMobileBranch(b)}
                  >
                    <span>{BRANCH_META[b].label}</span>
                    <span className="tabular">({cnt})</span>
                  </button>
                );
              })}
            </div>

            <div className="rpg-mobile-branches">
              {(() => {
                const list = filteredCards.filter((c) => c.branch === mobileBranch);
                if (list.length === 0) {
                  return <div style={{ padding: 20, textAlign: 'center', color: 'var(--text-dim)' }}>В этой ветке пока нет задач</div>;
                }
                return list.map((card) => {
                  const isPulse = isUrgentAttention(
                    card.due_date,
                    card.is_due_completed,
                    mobileBranch === 'done',
                    mobileBranch === 'planned',
                    card.column_changed_at
                  );
                  return (
                    <div
                      key={card.id}
                      className={`kanban-card ${isPulse ? 'pulse-urgent' : ''}`}
                      onClick={() => {
                        setSelectedCardId(card.id);
                        setMobileSheetOpen(true);
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                        <span className="label-pill" style={{ background: card.column_color, fontSize: 10 }}>
                          {card.column_name}
                        </span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 4 }} onClick={(e) => e.stopPropagation()}>
                          <button
                            className="btn-icon"
                            style={{ padding: 4, color: card.is_focus ? 'var(--accent)' : undefined }}
                            onClick={async () => {
                              await api.patchCard(card.id, { is_focus: !card.is_focus });
                              await load();
                              onChanged();
                            }}
                          >
                            <Target size={13} />
                          </button>
                          {mobileBranch !== 'now' && (
                            <button className="btn-icon" style={{ padding: 4, color: '#06b6d4' }} onClick={() => moveCardBranch(card, 'now')}>
                              <Play size={13} />
                            </button>
                          )}
                          {mobileBranch !== 'done' && (
                            <button className="btn-icon" style={{ padding: 4, color: '#10b981' }} onClick={() => moveCardBranch(card, 'done')}>
                              <CheckCircle2 size={13} />
                            </button>
                          )}
                        </div>
                      </div>
                      <div style={{ fontWeight: 500, fontSize: 13.5, marginBottom: 6 }}>{card.title}</div>
                      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', fontSize: 11, color: 'var(--text-dim)' }}>
                        <span>{card.assignee_ids.length > 1 ? 'Команда' : 'Соло'}</span>
                        <span className="tabular">{formatDueShort(card.due_date || card.updated_at)}</span>
                      </div>
                    </div>
                  );
                });
              })()}
            </div>
          </>
        )}

        <div
          ref={canvasWrapRef}
          className={`rpg-canvas-wrap ${mobileMode === 'branches' ? 'hide-mobile' : ''}`}
          onMouseDown={(e) => {
            if ((e.target as HTMLElement).closest('.rpg-node, .rpg-root-node, .rpg-branch-pill, .rpg-more-btn, .rpg-bottom-bar, .rpg-minimap')) return;
            draggingRef.current = { active: true, sx: e.clientX, sy: e.clientY, px: pan.x, py: pan.y };
          }}
          onMouseMove={(e) => {
            if (!draggingRef.current.active) return;
            setPan({
              x: draggingRef.current.px + (e.clientX - draggingRef.current.sx),
              y: draggingRef.current.py + (e.clientY - draggingRef.current.sy),
            });
          }}
          onMouseUp={() => { draggingRef.current.active = false; }}
          onMouseLeave={() => { draggingRef.current.active = false; }}
          onTouchStart={(e) => {
            if ((e.target as HTMLElement).closest('.rpg-bottom-bar, .rpg-node-actions')) return;
            if (e.touches.length === 2) {
              draggingRef.current.active = false;
              suppressClickUntilRef.current = Date.now() + 500;
              const d = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
              );
              pinchRef.current = { active: true, startDist: d, startZoom: zoom };
              return;
            }
            if (e.touches.length === 1) {
              const t = e.touches[0];
              draggingRef.current = { active: true, sx: t.clientX, sy: t.clientY, px: pan.x, py: pan.y };
            }
          }}
          onTouchMove={(e) => {
            if (e.touches.length === 2 && pinchRef.current.active && pinchRef.current.startDist > 0) {
              suppressClickUntilRef.current = Date.now() + 500;
              const d = Math.hypot(
                e.touches[0].clientX - e.touches[1].clientX,
                e.touches[0].clientY - e.touches[1].clientY
              );
              const nextZoom = Math.min(1.8, Math.max(0.35, Number((pinchRef.current.startZoom * (d / pinchRef.current.startDist)).toFixed(2))));
              setZoom(nextZoom);
              return;
            }
            if (!draggingRef.current.active || e.touches.length !== 1) return;
            const t = e.touches[0];
            const dx = t.clientX - draggingRef.current.sx;
            const dy = t.clientY - draggingRef.current.sy;
            if (Math.hypot(dx, dy) > 6) {
              suppressClickUntilRef.current = Date.now() + 350;
            }
            setPan({
              x: draggingRef.current.px + dx,
              y: draggingRef.current.py + dy,
            });
          }}
          onTouchEnd={(e) => {
            if (pinchRef.current.active || e.touches.length > 0) {
              suppressClickUntilRef.current = Date.now() + 350;
            }
            draggingRef.current.active = false;
            pinchRef.current.active = false;
          }}
        >
          <div
            className="rpg-canvas-stage"
            style={{
              width: layout.totalW,
              height: layout.totalH,
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: '0 0',
            }}
          >
            {/* SVG Connections */}
            <svg className="rpg-svg" width={layout.totalW} height={layout.totalH}>
              {/* Root -> Branch Headers */}
              {layout.branchHeaders.map((bh) => {
                const x1 = layout.rootX + 190;
                const y1 = layout.rootY + 70;
                const x2 = bh.x;
                const y2 = bh.y + 14;
                const cx = (x1 + x2) / 2;
                return (
                  <path
                    key={bh.branch}
                    d={`M ${x1} ${y1} C ${cx} ${y1}, ${cx} ${y2}, ${x2} ${y2}`}
                    fill="none"
                    stroke={BRANCH_META[bh.branch].color}
                    strokeWidth={2.5}
                    opacity={bh.collapsed ? 0.35 : 0.85}
                  />
                );
              })}

              {/* Clean branch trunk down to first row */}
              {layout.branchHeaders.map((bh) => {
                if (bh.collapsed || bh.visibleCount === 0) return null;
                const firstNode = layout.nodes.find((n) => n.branch === bh.branch);
                if (!firstNode) return null;
                const color = BRANCH_META[bh.branch].color;
                return (
                  <path
                    key={`trunk-${bh.branch}`}
                    d={`M ${bh.x + 10} ${bh.y + 26} L ${bh.x + 10} ${firstNode.y + 52} L ${firstNode.x} ${firstNode.y + 52}`}
                    fill="none"
                    stroke={color}
                    strokeWidth={1.8}
                    opacity={0.5}
                  />
                );
              })}

              {/* Real relationships ONLY (dependencies, subtasks, collaborators) */}
              {layout.edges.map((ed, idx) => {
                const cy = (ed.from.y + ed.to.y) / 2;
                const isHighlighted = !connectedSet || (connectedSet.has(ed.fromId) && connectedSet.has(ed.toId));
                return (
                  <path
                    key={`edge-${idx}`}
                    d={`M ${ed.from.x} ${ed.from.y} C ${ed.from.x} ${cy}, ${ed.to.x} ${cy}, ${ed.to.x} ${ed.to.y}`}
                    fill="none"
                    stroke={ed.kind === 'dep' ? '#f59e0b' : '#a855f7'}
                    strokeWidth={isHighlighted ? 2.2 : 1.2}
                    strokeDasharray="5 4"
                    opacity={isHighlighted ? 0.9 : 0.14}
                  />
                );
              })}
            </svg>

            {/* Root Specialist Node */}
            {activeUser && (
              <div className="rpg-root-node" style={{ left: layout.rootX, top: layout.rootY }}>
                <span className="avatar" style={{ width: 46, height: 46, fontSize: 16, background: activeUser.avatar_color, marginLeft: 0 }}>
                  {getInitials(activeUser.name)}
                </span>
                <b style={{ fontSize: 14, marginTop: 8, textAlign: 'center' }}>{activeUser.name}</b>
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{roleLabel(activeUser.role)}</span>
                <span className="due-badge done" style={{ marginTop: 8 }}>Активен</span>
              </div>
            )}

            {/* Collapsible Branch Badges */}
            {layout.branchHeaders.map((bh) => (
              <React.Fragment key={bh.branch}>
                <button
                  className="rpg-branch-pill"
                  style={{ left: bh.x, top: bh.y, borderColor: BRANCH_META[bh.branch].color, color: BRANCH_META[bh.branch].color }}
                  onClick={() => setCollapsedBranches((prev) => ({ ...prev, [bh.branch]: !prev[bh.branch] }))}
                  title={bh.collapsed ? 'Развернуть ветку' : 'Свернуть ветку'}
                >
                  {bh.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                  <span>{BRANCH_META[bh.branch].label}</span>
                  <span className="tabular">({bh.totalCount})</span>
                </button>
                {bh.moreY !== undefined && (
                  <button
                    className="btn btn-sm rpg-more-btn"
                    style={{ position: 'absolute', left: bh.x, top: bh.moreY }}
                    onClick={() => setExpandedLimits((prev) => ({ ...prev, [bh.branch]: true }))}
                  >
                    Показать ещё {bh.totalCount - bh.visibleCount}
                  </button>
                )}
              </React.Fragment>
            ))}

            {/* Task Nodes */}
            {layout.nodes.map(({ card, x, y, branch }) => {
              const isSelected = selectedCard?.id === card.id;
              const isCollab = card.assignee_ids.length > 1;
              const hasLinks = card.dependencies.length > 0 || card.subtask_ids.length > 0 || Boolean(card.parent_card_id);
              const isPulse = isUrgentAttention(
                card.due_date,
                card.is_due_completed,
                branch === 'done',
                branch === 'planned',
                card.column_changed_at
              );
              return (
                <div
                  key={card.id}
                  className={`rpg-node ${isSelected ? 'selected' : ''} ${isPulse ? 'pulse-urgent' : ''}`}
                  style={{
                    left: x,
                    top: y,
                    width: layout.nodeW,
                    height: layout.nodeH,
                    borderColor: isSelected ? BRANCH_META[branch].color : undefined,
                  }}
                  onMouseEnter={() => setHoveredCardId(card.id)}
                  onMouseLeave={() => setHoveredCardId(null)}
                  onClick={() => {
                    if (Date.now() < suppressClickUntilRef.current) return;
                    setSelectedCardId(card.id);
                    if (!rightOpen) setRightOpen(true);
                    setMobileSheetOpen(true);
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 4 }}>
                    <span className="label-pill" style={{ background: card.column_color, fontSize: 10 }}>
                      {card.column_name}
                    </span>
                    <div className="rpg-node-actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        className="btn-icon"
                        style={{ padding: 2, color: card.is_focus ? 'var(--accent)' : undefined }}
                        title="В фокус дня"
                        onClick={async () => {
                          await api.patchCard(card.id, { is_focus: !card.is_focus });
                          await load();
                          onChanged();
                        }}
                      >
                        <Target size={11} />
                      </button>
                      {branch !== 'now' && (
                        <button
                          className="btn-icon"
                          style={{ padding: 2, color: '#06b6d4' }}
                          title="Взять в работу (СЕЙЧАС)"
                          onClick={() => moveCardBranch(card, 'now')}
                        >
                          <Play size={11} />
                        </button>
                      )}
                      {branch !== 'done' && (
                        <button
                          className="btn-icon"
                          style={{ padding: 2, color: '#10b981' }}
                          title="Завершить (СДЕЛАНО)"
                          onClick={() => moveCardBranch(card, 'done')}
                        >
                          <CheckCircle2 size={11} />
                        </button>
                      )}
                    </div>
                    <span className="prio-dot" style={{ background: PRIORITY_META[card.priority]?.color }} />
                  </div>
                  <div className="rpg-node-title" title={card.title}>
                    {card.title}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: 'auto' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                      <div className="avatar-stack">
                        {card.assignee_ids.slice(0, 3).map((uid) => {
                          const u = userMap.get(uid);
                          return u ? (
                            <span key={uid} className="avatar" style={{ width: 20, height: 20, fontSize: 9, background: u.avatar_color }} title={u.name}>
                              {getInitials(u.name)}
                            </span>
                          ) : null;
                        })}
                      </div>
                      <span style={{ fontSize: 10, color: 'var(--text-dim)' }}>
                        {isCollab ? 'Вместе' : 'Соло'}
                      </span>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, fontSize: 10, color: 'var(--text-muted)' }}>
                      {hasLinks && <Link2 size={11} color="#f59e0b" />}
                      <span className="tabular">{formatDueShort(card.due_date || card.updated_at)}</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Minimap */}
          <div className="rpg-minimap hide-mobile" title="Миникарта (клик — сброс центра)" onClick={fitToScreen}>
            <svg width="128" height="78" viewBox={`0 0 ${layout.totalW} ${layout.totalH}`}>
              <rect x={layout.rootX} y={layout.rootY} width={190} height={140} rx={12} fill="#64748b" opacity={0.6} />
              {layout.nodes.map((n) => (
                <rect
                  key={n.card.id}
                  x={n.x}
                  y={n.y}
                  width={layout.nodeW}
                  height={layout.nodeH}
                  rx={10}
                  fill={BRANCH_META[n.branch].color}
                  opacity={connectedSet && !connectedSet.has(n.card.id) ? 0.2 : 0.8}
                />
              ))}
            </svg>
          </div>

          {/* Bottom Legend & Zoom Controls */}
          <div className="rpg-bottom-bar">
            <div className="rpg-legend hide-mobile">
              <span><i style={{ background: '#06b6d4' }} /> Ветки</span>
              <span><i style={{ borderTop: '2px dashed #a855f7', background: 'transparent' }} /> Совместно</span>
              <span><i style={{ borderTop: '2px dashed #f59e0b', background: 'transparent' }} /> Зависимость</span>
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <button className="btn btn-sm" onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.1).toFixed(2))))}><Minus size={12} /></button>
              <span className="tabular" style={{ minWidth: 44, textAlign: 'center', fontSize: 12 }}>{Math.round(zoom * 100)}%</span>
              <button className="btn btn-sm" onClick={() => setZoom((z) => Math.min(1.5, Number((z + 0.1).toFixed(2))))}><Plus size={12} /></button>
              <button className="btn btn-sm" onClick={fitToScreen} title="Уместить всё на экран">
                <Maximize size={12} /> <span className="hide-mobile">Уместить</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Collapsible Right Node Inspector */}
      <aside className="rpg-right">
        <div className="rpg-left-head" style={{ justifyContent: 'space-between' }}>
          <button className="btn-icon" style={{ padding: 3 }} onClick={() => setRightOpen(!rightOpen)} title={rightOpen ? 'Свернуть инспектор' : 'Открыть инспектор'}>
            {rightOpen ? <PanelRightClose size={14} /> : <PanelRightOpen size={14} />}
          </button>
          {rightOpen && <span>ИНСПЕКТОР УЗЛА</span>}
        </div>

        {rightOpen && renderInspector()}
      </aside>

      {/* Mobile Bottom Sheet Inspector */}
      {mobileSheetOpen && selectedCard && (
        <div className="rpg-sheet-backdrop" onClick={() => setMobileSheetOpen(false)}>
          <div className="rpg-bottom-sheet" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header" style={{ padding: '10px 14px' }}>
              <b style={{ fontSize: 13 }}>Детали задачи</b>
              <button className="btn-icon" onClick={() => setMobileSheetOpen(false)}>
                <X size={17} />
              </button>
            </div>
            <div style={{ overflowY: 'auto', flex: 1 }}>{renderInspector()}</div>
          </div>
        </div>
      )}
    </div>
  );

  function renderInspector() {
    if (!selectedCard || !data) {
      return <div style={{ padding: 20, color: 'var(--text-muted)' }}>Выберите задачу на карте, чтобы увидеть связи, историю и влияние.</div>;
    }
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: 14, padding: 14, overflowY: 'auto', height: 'calc(100% - 40px)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8 }}>
                <div>
                  <span className="label-pill" style={{ background: selectedCard.column_color, marginBottom: 6 }}>
                    {selectedCard.column_name}
                  </span>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{selectedCard.title}</div>
                </div>
                <button className="btn btn-sm" onClick={() => onOpenFullCard(selectedCard.id)} title="Открыть полную карточку">
                  <ExternalLink size={13} />
                </button>
              </div>

              <div>
                <div className="section-label">Кратко</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-muted)', whiteSpace: 'pre-wrap' }}>
                  {selectedCard.description || 'Описание не заполнено.'}
                </div>
              </div>

              <div>
                <div className="section-label">Участники ({selectedCard.assignee_ids.length > 1 ? 'Команда' : 'Соло'})</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5 }}>
                  {data.users.map((u) => {
                    const active = selectedCard.assignee_ids.includes(u.id);
                    return (
                      <button
                        key={u.id}
                        className={`filter-chip ${active ? 'active' : ''}`}
                        onClick={async () => {
                          const next = active
                            ? selectedCard.assignee_ids.filter((x) => x !== u.id)
                            : [...selectedCard.assignee_ids, u.id];
                          await api.patchCard(selectedCard.id, { assignee_ids: next });
                          await load();
                          onChanged();
                        }}
                      >
                        <UserIcon size={11} /> {u.name}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6 }}>
                <div><Calendar size={11} /> Создано: <b className="tabular">{formatDueShort(selectedCard.created_at)}</b></div>
                <div><Activity size={11} /> Обновлено: <b className="tabular">{formatDueShort(selectedCard.updated_at)}</b></div>
              </div>

              <div>
                <div className="section-label"><GitBranch size={12} /> Связано с</div>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginBottom: 6 }}>
                  {selectedCard.label_ids.map((lid) => {
                    const lb = labelMap.get(lid);
                    return lb ? <span key={lid} className="label-pill" style={{ background: lb.color }}>{lb.name}</span> : null;
                  })}
                  {selectedCard.dependencies.map((d) => {
                    const dc = data.cards.find((x) => x.id === d.depends_on_card_id);
                    return dc ? (
                      <span
                        key={d.depends_on_card_id}
                        className="custom-chip"
                        style={{ cursor: 'pointer' }}
                        onClick={() => setSelectedCardId(dc.id)}
                      >
                        <Link2 size={10} /> {dc.title.slice(0, 32)}
                      </span>
                    ) : null;
                  })}
                </div>
                <div style={{ display: 'flex', gap: 5 }}>
                  <select className="select filter-select" style={{ flex: 1 }} value={depTargetId} onChange={(e) => setDepTargetId(e.target.value)}>
                    <option value="">Связать с задачей...</option>
                    {data.cards
                      .filter((c) => c.id !== selectedCard.id)
                      .map((c) => (
                        <option key={c.id} value={c.id}>{c.title}</option>
                      ))}
                  </select>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      if (!depTargetId) return;
                      await api.addDependency(selectedCard.id, depTargetId);
                      setDepTargetId('');
                      toast('Связь добавлена', 'success');
                      await load();
                    }}
                  >
                    <Plus size={12} />
                  </button>
                </div>
              </div>

              <div>
                <div className="section-label">История</div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12 }}>
                  <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                    <CheckCircle2 size={12} color="var(--success)" />
                    <span>{formatDateTime(selectedCard.created_at)} — Создана</span>
                  </div>
                  {selectedCard.activity.slice(0, 5).map((a, i) => (
                    <div key={i} style={{ color: 'var(--text-muted)' }}>
                      • {formatDateTime(a.created_at)} — {a.action_type} {a.user_name ? `(${a.user_name})` : ''}
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="section-label">
                  <span>Влияние / Плюсы и минусы</span>
                  <button
                    className="btn btn-sm"
                    disabled={aiLoading}
                    onClick={async () => {
                      setAiLoading(true);
                      try {
                        const res = await api.aiCardImpact(selectedCard.id, true);
                        setImpactDraft(res.impact_notes);
                        toast(`Обновлено (${res.model_used})`, 'success');
                        await load();
                      } catch (e: any) {
                        toast(e.message, 'error');
                      } finally {
                        setAiLoading(false);
                      }
                    }}
                  >
                    <Sparkles size={11} color="var(--accent)" /> {aiLoading ? '...' : 'AI'}
                  </button>
                </div>
                <textarea
                  className="textarea"
                  style={{ minHeight: 88, fontSize: 12 }}
                  placeholder="На что влияет задача, плюсы и риски..."
                  value={impactDraft}
                  onChange={(e) => setImpactDraft(e.target.value)}
                  onBlur={async () => {
                    if (impactDraft !== selectedCard.impact_notes) {
                      await api.patchCard(selectedCard.id, { impact_notes: impactDraft });
                      await load();
                    }
                  }}
                />
              </div>
            </div>
    );
  }
};
