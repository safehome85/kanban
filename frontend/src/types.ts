export type Priority = 'urgent' | 'high' | 'medium' | 'low' | 'none';
export type TaskType = 'task' | 'bug' | 'feature' | 'idea' | 'incident';
export type TaskScale = 'ops' | 'epic';
export type ViewMode = 'kanban' | 'table' | 'calendar' | 'rpg' | 'analytics' | 'supervisor';
export type SwimlaneMode = 'none' | 'priority' | 'assignee' | 'label';

export interface User {
  id: string;
  username: string;
  email?: string;
  name: string;
  role: 'admin' | 'member' | 'supervisor';
  avatar_color: string;
  telegram_chat_id?: string | null;
  is_active: number;
}

export interface BoardSummary {
  id: string;
  project_id: string;
  name: string;
  description: string;
  position: number;
}

export interface Project {
  id: string;
  name: string;
  description: string;
  color: string;
  boards: BoardSummary[];
}

export interface Column {
  id: string;
  board_id: string;
  name: string;
  color: string;
  position: number;
  wip_limit: number | null;
  is_collapsed: number;
  is_done_column: number;
}

export interface Label {
  id: string;
  board_id: string;
  name: string;
  color: string;
  position: number;
}

export interface CustomField {
  id: string;
  board_id: string;
  name: string;
  field_type: 'text' | 'number' | 'date' | 'select' | 'checkbox' | 'url';
  options: string[];
  show_on_card: number;
  position: number;
}

export interface CardItem {
  id: string;
  board_id: string;
  column_id: string;
  parent_card_id: string | null;
  title: string;
  description: string;
  priority: Priority;
  task_type: TaskType;
  scale: TaskScale;
  is_focus: number;
  estimate_hours: number | null;
  due_date: string | null;
  is_due_completed: number;
  is_archived: number;
  position: number;
  creator_id: string | null;
  created_at: string;
  updated_at: string;
  column_changed_at: string;
  assignee_ids: string[];
  label_ids: string[];
  custom_values: Record<string, string>;
  subtasks_done: number;
  subtasks_total: number;
  checklist_done: number;
  checklist_total: number;
  comments_count: number;
  attachments_count: number;
}

export interface ChecklistItem {
  id: string;
  checklist_id: string;
  title: string;
  is_completed: number;
  due_date: string | null;
  assignee_id: string | null;
  position: number;
}

export interface Checklist {
  id: string;
  card_id: string;
  title: string;
  position: number;
  items: ChecklistItem[];
}

export interface CommentItem {
  id: string;
  card_id: string;
  user_id: string | null;
  user_name: string | null;
  avatar_color?: string;
  text: string;
  created_at: string;
}

export interface AttachmentItem {
  id: string;
  card_id: string;
  filename: string;
  mime_type: string;
  size: number;
  created_at: string;
}

export interface CardDetail extends CardItem {
  parent_card: { id: string; title: string } | null;
  subtasks: Array<{
    id: string;
    title: string;
    column_id: string;
    priority: Priority;
    is_due_completed: number;
    due_date: string | null;
  }>;
  dependencies: Array<{
    depends_on_card_id: string;
    relation_type: string;
    title: string;
    is_due_completed: number;
  }>;
  checklists: Checklist[];
  comments: CommentItem[];
  attachments: AttachmentItem[];
  activity: Array<{
    id: string;
    action_type: string;
    details_json: string;
    user_name: string | null;
    created_at: string;
  }>;
}

export interface AutomationRule {
  id: string;
  board_id: string;
  name: string;
  is_enabled: number;
  trigger_type: string;
  trigger_config: Record<string, any>;
  action_type: string;
  action_config: Record<string, any>;
}

export interface BoardBundle {
  board: BoardSummary;
  columns: Column[];
  labels: Label[];
  custom_fields: CustomField[];
  cards: CardItem[];
  automation_rules: AutomationRule[];
}

export interface IntegrationItem {
  id: string;
  board_id: string | null;
  type: 'telegram' | 'webhook';
  name: string;
  config: Record<string, any>;
  is_enabled: number;
}

export interface ApiKeyItem {
  id: string;
  name: string;
  key_prefix: string;
  created_at: string;
  last_used_at: string | null;
}

export interface BoardAnalytics {
  total_active: number;
  done_count: number;
  overdue_count: number;
  stagnant_count: number;
  stagnation_days: number;
  focus_count: number;
  closed_last_7_days: number;
  avg_cycle_hours: number;
  by_column: Array<{ id: string; name: string; color: string; count: number; wip_limit: number | null }>;
  by_assignee: Array<{ user_id: string; name: string; avatar_color: string; active_count: number; done_count: number; overdue_count: number }>;
  stagnant_cards: Array<{ id: string; title: string; column_name: string; days_in_column: number; priority: Priority }>;
}

export interface AppSettings {
  has_openrouter_key: boolean;
  openrouter_models: string[];
  has_tg_bot_token: boolean;
  tg_digest_chat_id: string;
  stagnation_days: number;
}
