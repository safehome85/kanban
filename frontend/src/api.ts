import type {
  ApiKeyItem,
  AppSettings,
  BoardAnalytics,
  BoardBundle,
  CardDetail,
  IntegrationItem,
  Project,
  User,
} from './types';

async function request<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers: Record<string, string> = {
    ...(options.headers as Record<string, string> | undefined),
  };
  if (options.body && !(options.body instanceof FormData) && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }
  const resp = await fetch(url, {
    credentials: 'include',
    ...options,
    headers,
  });
  if (!resp.ok) {
    let msg = `HTTP ${resp.status}`;
    try {
      const data = await resp.json();
      if (data?.detail) msg = data.detail;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  if (resp.status === 204) return undefined as T;
  return resp.json();
}

export const api = {
  login: (username: string, password: string) =>
    request<{ token: string; user: User }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    }),
  logout: () => request('/api/auth/logout', { method: 'POST' }),
  me: () => request<User>('/api/auth/me'),

  getUsers: () => request<User[]>('/api/users'),
  createUser: (data: any) => request('/api/users', { method: 'POST', body: JSON.stringify(data) }),
  updateUser: (id: string, data: any) => request(`/api/users/${id}`, { method: 'PATCH', body: JSON.stringify(data) }),

  getProjects: () => request<Project[]>('/api/projects'),
  createProject: (name: string, color = '#3b82f6') =>
    request<{ id: string; default_board_id: string }>('/api/projects', {
      method: 'POST',
      body: JSON.stringify({ name, color }),
    }),
  createBoard: (project_id: string, name: string) =>
    request<{ id: string }>('/api/boards', {
      method: 'POST',
      body: JSON.stringify({ project_id, name }),
    }),
  getBoard: (boardId: string, includeArchived = false) =>
    request<BoardBundle>(`/api/boards/${boardId}?include_archived=${includeArchived}`),

  createColumn: (boardId: string, data: any) =>
    request(`/api/boards/${boardId}/columns`, { method: 'POST', body: JSON.stringify(data) }),
  patchColumn: (colId: string, data: any) =>
    request(`/api/columns/${colId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteColumn: (colId: string) =>
    request(`/api/columns/${colId}`, { method: 'DELETE' }),

  createLabel: (boardId: string, name: string, color: string) =>
    request(`/api/boards/${boardId}/labels`, { method: 'POST', body: JSON.stringify({ name, color }) }),
  deleteLabel: (labelId: string) =>
    request(`/api/labels/${labelId}`, { method: 'DELETE' }),

  createCustomField: (boardId: string, data: any) =>
    request(`/api/boards/${boardId}/custom-fields`, { method: 'POST', body: JSON.stringify(data) }),
  patchCustomField: (fieldId: string, data: any) =>
    request(`/api/custom-fields/${fieldId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteCustomField: (fieldId: string) =>
    request(`/api/custom-fields/${fieldId}`, { method: 'DELETE' }),

  createCard: (data: any) =>
    request<{ id: string }>('/api/cards', { method: 'POST', body: JSON.stringify(data) }),
  getCard: (cardId: string) => request<CardDetail>(`/api/cards/${cardId}`),
  patchCard: (cardId: string, data: any) =>
    request(`/api/cards/${cardId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  bulkCards: (data: any) =>
    request('/api/cards/bulk', { method: 'POST', body: JSON.stringify(data) }),
  deleteCard: (cardId: string) =>
    request(`/api/cards/${cardId}`, { method: 'DELETE' }),

  addDependency: (cardId: string, depends_on_card_id: string, relation_type = 'blocks') =>
    request(`/api/cards/${cardId}/dependencies`, {
      method: 'POST',
      body: JSON.stringify({ depends_on_card_id, relation_type }),
    }),
  removeDependency: (cardId: string, depId: string) =>
    request(`/api/cards/${cardId}/dependencies/${depId}`, { method: 'DELETE' }),

  createChecklist: (cardId: string, title: string) =>
    request(`/api/cards/${cardId}/checklists`, { method: 'POST', body: JSON.stringify({ title }) }),
  deleteChecklist: (checklistId: string) =>
    request(`/api/checklists/${checklistId}`, { method: 'DELETE' }),
  createChecklistItem: (checklistId: string, data: any) =>
    request(`/api/checklists/${checklistId}/items`, { method: 'POST', body: JSON.stringify(data) }),
  patchChecklistItem: (itemId: string, data: any) =>
    request(`/api/checklist-items/${itemId}`, { method: 'PATCH', body: JSON.stringify(data) }),
  deleteChecklistItem: (itemId: string) =>
    request(`/api/checklist-items/${itemId}`, { method: 'DELETE' }),

  createComment: (cardId: string, text: string) =>
    request(`/api/cards/${cardId}/comments`, { method: 'POST', body: JSON.stringify({ text }) }),
  deleteComment: (commentId: string) =>
    request(`/api/comments/${commentId}`, { method: 'DELETE' }),

  uploadAttachment: (cardId: string, file: File) => {
    const fd = new FormData();
    fd.append('file', file);
    return request(`/api/cards/${cardId}/attachments`, { method: 'POST', body: fd });
  },
  deleteAttachment: (attId: string) =>
    request(`/api/attachments/${attId}`, { method: 'DELETE' }),

  createAutomation: (data: any) =>
    request('/api/automations', { method: 'POST', body: JSON.stringify(data) }),
  toggleAutomation: (ruleId: string, isEnabled: boolean) =>
    request(`/api/automations/${ruleId}?is_enabled=${isEnabled}`, { method: 'PATCH' }),
  deleteAutomation: (ruleId: string) =>
    request(`/api/automations/${ruleId}`, { method: 'DELETE' }),

  getIntegrations: () => request<IntegrationItem[]>('/api/integrations'),
  createIntegration: (data: any) =>
    request('/api/integrations', { method: 'POST', body: JSON.stringify(data) }),
  deleteIntegration: (iid: string) =>
    request(`/api/integrations/${iid}`, { method: 'DELETE' }),
  testTelegram: (bot_token: string, chat_id: string) =>
    request('/api/integrations/test-telegram', { method: 'POST', body: JSON.stringify({ bot_token, chat_id }) }),
  checkOverdue: () => request<{ overdue_count: number }>('/api/automations/check-overdue', { method: 'POST' }),

  getApiKeys: () => request<ApiKeyItem[]>('/api/api-keys'),
  createApiKey: (name: string) =>
    request<{ id: string; name: string; key: string }>('/api/api-keys', {
      method: 'POST',
      body: JSON.stringify({ name }),
    }),
  deleteApiKey: (kid: string) =>
    request(`/api/api-keys/${kid}`, { method: 'DELETE' }),

  getAnalytics: (boardId: string) => request<BoardAnalytics>(`/api/boards/${boardId}/analytics`),
  aiParseTask: (data: { text: string; board_id?: string; column_id?: string; create?: boolean }) =>
    request<any>('/api/ai/parse-task', { method: 'POST', body: JSON.stringify(data) }),
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (data: any) => request('/api/settings', { method: 'PATCH', body: JSON.stringify(data) }),
  sendDigest: (board_id: string, mode: 'morning' | 'evening') =>
    request('/api/digest/send', { method: 'POST', body: JSON.stringify({ board_id, mode }) }),

  aiDecomposeCard: (cardId: string) =>
    request<{
      suggested_priority: string;
      estimate_hours: number;
      summary: string;
      gaps_and_risks: string[];
      steps: string[];
      model_used: string;
    }>(`/api/cards/${cardId}/ai-decompose`, { method: 'POST' }),
  aiApplyCard: (cardId: string, data: { mode: 'checklist' | 'subtasks'; steps: string[]; priority?: string; estimate_hours?: number }) =>
    request(`/api/cards/${cardId}/ai-apply`, { method: 'POST', body: JSON.stringify(data) }),
  aiShiftPlan: (boardId: string) =>
    request<{
      top_focus: Array<{ card_id: string; title: string; reason: string }>;
      duplicates_or_overlaps: string[];
      bottlenecks: string[];
      workload_advice: string;
      model_used: string;
    }>(`/api/boards/${boardId}/ai-shift-plan`, { method: 'POST' }),
  aiChat: (boardId: string, question: string) =>
    request<{ answer: string; model_used: string }>(`/api/boards/${boardId}/ai-chat`, {
      method: 'POST',
      body: JSON.stringify({ question }),
    }),
  aiReport: (boardId: string, period: 'daily' | 'weekly', send_to_tg = false) =>
    request<{ report: string; model_used: string }>(`/api/boards/${boardId}/ai-report`, {
      method: 'POST',
      body: JSON.stringify({ period, send_to_tg }),
    }),

  getRpgMap: (boardId: string) => request<any>(`/api/boards/${boardId}/rpg-map`),
  aiCardImpact: (cardId: string, save = true) =>
    request<{ impact_notes: string; model_used: string }>(`/api/cards/${cardId}/ai-impact?save=${save}`, {
      method: 'POST',
    }),
};
