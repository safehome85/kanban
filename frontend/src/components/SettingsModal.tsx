import React, { useEffect, useState } from 'react';
import { Plus, Trash2, X } from 'lucide-react';
import { api } from '../api';
import type {
  ApiKeyItem,
  AppSettings,
  AutomationRule,
  Column,
  CustomField,
  IntegrationItem,
  Label,
  User,
} from '../types';
import { useToast } from './Toast';

interface Props {
  boardId: string;
  columns: Column[];
  labels: Label[];
  customFields: CustomField[];
  rules: AutomationRule[];
  users: User[];
  currentUser: User;
  onClose: () => void;
  onChanged: () => void;
}

type Tab = 'columns' | 'labels' | 'fields' | 'automations' | 'integrations' | 'ai' | 'apikeys' | 'users';

export const SettingsModal: React.FC<Props> = ({
  boardId,
  columns,
  labels,
  customFields,
  rules,
  users,
  currentUser,
  onClose,
  onChanged,
}) => {
  const [tab, setTab] = useState<Tab>('columns');
  const { toast } = useToast();
  const [integrations, setIntegrations] = useState<IntegrationItem[]>([]);
  const [apiKeys, setApiKeys] = useState<ApiKeyItem[]>([]);
  const [newRawKey, setNewRawKey] = useState('');

  // Draft states
  const [colName, setColName] = useState('');
  const [colColor, setColColor] = useState('#3b82f6');
  const [colWip, setColWip] = useState('');
  const [colDone, setColDone] = useState(false);

  const [lblName, setLblName] = useState('');
  const [lblColor, setLblColor] = useState('#6366f1');

  const [cfName, setCfName] = useState('');
  const [cfType, setCfType] = useState<'text' | 'number' | 'date' | 'select' | 'checkbox' | 'url'>('text');
  const [cfOptions, setCfOptions] = useState('');
  const [cfShow, setCfShow] = useState(true);

  const [ruleName, setRuleName] = useState('');
  const [ruleColId, setRuleColId] = useState(columns[0]?.id || '');
  const [ruleAction, setRuleAction] = useState('mark_due_completed');

  const [tgName, setTgName] = useState('Telegram уведомления');
  const [tgToken, setTgToken] = useState('');
  const [tgChat, setTgChat] = useState('');

  const [keyName, setKeyName] = useState('');

  const [uUsername, setUUsername] = useState('');
  const [uName, setUName] = useState('');
  const [uPass, setUPass] = useState('');
  const [uRole, setURole] = useState<'member' | 'admin' | 'supervisor'>('member');

  const [appSettings, setAppSettings] = useState<AppSettings | null>(null);
  const [orKey, setOrKey] = useState('');
  const [orModels, setOrModels] = useState('');
  const [botToken, setBotToken] = useState('');
  const [digestChat, setDigestChat] = useState('');
  const [stagDays, setStagDays] = useState('3');

  useEffect(() => {
    api.getIntegrations().then(setIntegrations).catch(() => {});
    api.getApiKeys().then(setApiKeys).catch(() => {});
    api.getSettings().then((s) => {
      setAppSettings(s);
      setOrModels(s.openrouter_models.join('\n'));
      setDigestChat(s.tg_digest_chat_id);
      setStagDays(String(s.stagnation_days));
    }).catch(() => {});
  }, []);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-panel" onClick={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <b>Настройки доски и интеграций</b>
          <button className="btn-icon" onClick={onClose}>
            <X size={18} />
          </button>
        </div>

        <div style={{ display: 'flex', gap: 6, padding: '8px 16px', borderBottom: '1px solid var(--border)', flexWrap: 'wrap' }}>
          {(
            [
              ['columns', 'Колонки'],
              ['labels', 'Метки'],
              ['fields', 'Кастомные поля'],
              ['automations', 'Автоматизации'],
              ['integrations', 'Telegram / Webhook'],
              ['ai', 'AI & Бот / Дайджесты'],
              ['apikeys', 'API-ключи'],
              ...(currentUser.role === 'admin' ? [['users', 'Пользователи']] : []),
            ] as Array<[Tab, string]>
          ).map(([k, label]) => (
            <button
              key={k}
              className={`btn btn-sm ${tab === k ? 'btn-primary' : ''}`}
              onClick={() => setTab(k)}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="modal-body">
          {tab === 'columns' && (
            <div>
              {columns.map((c) => (
                <div key={c.id} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                  <input
                    type="color"
                    value={c.color}
                    onChange={async (e) => {
                      await api.patchColumn(c.id, { color: e.target.value });
                      onChanged();
                    }}
                  />
                  <input
                    className="input"
                    defaultValue={c.name}
                    onBlur={async (e) => {
                      if (e.target.value.trim() && e.target.value.trim() !== c.name) {
                        await api.patchColumn(c.id, { name: e.target.value.trim() });
                        onChanged();
                      }
                    }}
                  />
                  <input
                    className="input"
                    style={{ width: 90 }}
                    type="number"
                    placeholder="WIP"
                    defaultValue={c.wip_limit ?? ''}
                    onBlur={async (e) => {
                      const val = e.target.value ? parseInt(e.target.value, 10) : null;
                      if (val !== c.wip_limit) {
                        await api.patchColumn(c.id, { wip_limit: val });
                        onChanged();
                      }
                    }}
                  />
                  <label style={{ display: 'flex', alignItems: 'center', gap: 4, whiteSpace: 'nowrap', fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(c.is_done_column)}
                      onChange={async (e) => {
                        await api.patchColumn(c.id, { is_done_column: e.target.checked });
                        onChanged();
                      }}
                    />
                    Финал
                  </label>
                  <button
                    className="btn-icon"
                    onClick={async () => {
                      try {
                        await api.deleteColumn(c.id);
                        onChanged();
                      } catch (err: any) {
                        toast(err.message, 'error');
                      }
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <input type="color" value={colColor} onChange={(e) => setColColor(e.target.value)} />
                <input className="input" style={{ flex: 1 }} placeholder="Новая колонка..." value={colName} onChange={(e) => setColName(e.target.value)} />
                <input className="input" style={{ width: 90 }} type="number" placeholder="WIP" value={colWip} onChange={(e) => setColWip(e.target.value)} />
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={colDone} onChange={(e) => setColDone(e.target.checked)} /> Финал
                </label>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!colName.trim()) return;
                    await api.createColumn(boardId, {
                      name: colName.trim(),
                      color: colColor,
                      wip_limit: colWip ? parseInt(colWip, 10) : null,
                      is_done_column: colDone,
                    });
                    setColName('');
                    setColWip('');
                    setColDone(false);
                    onChanged();
                  }}
                >
                  <Plus size={14} /> Добавить
                </button>
              </div>
            </div>
          )}

          {tab === 'labels' && (
            <div>
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
                {labels.map((lb) => (
                  <div key={lb.id} className="label-pill" style={{ background: lb.color, padding: '4px 10px' }}>
                    {lb.name}
                    <button
                      style={{ color: '#fff', marginLeft: 4 }}
                      onClick={async () => {
                        await api.deleteLabel(lb.id);
                        onChanged();
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input type="color" value={lblColor} onChange={(e) => setLblColor(e.target.value)} />
                <input className="input" placeholder="Название метки..." value={lblName} onChange={(e) => setLblName(e.target.value)} />
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!lblName.trim()) return;
                    await api.createLabel(boardId, lblName.trim(), lblColor);
                    setLblName('');
                    onChanged();
                  }}
                >
                  Добавить
                </button>
              </div>
            </div>
          )}

          {tab === 'fields' && (
            <div>
              {customFields.map((cf) => (
                <div key={cf.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 8, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 6 }}>
                  <div>
                    <b>{cf.name}</b> <span style={{ color: 'var(--text-muted)' }}>({cf.field_type})</span>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <label style={{ fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(cf.show_on_card)}
                        onChange={async (e) => {
                          await api.patchCustomField(cf.id, { show_on_card: e.target.checked });
                          onChanged();
                        }}
                      />{' '}
                      Показывать на карточке
                    </label>
                    <button
                      className="btn-icon"
                      onClick={async () => {
                        await api.deleteCustomField(cf.id);
                        onChanged();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <input className="input" style={{ flex: 1 }} placeholder="Название поля (напр. Клиент, Ссылка)" value={cfName} onChange={(e) => setCfName(e.target.value)} />
                <select className="select" style={{ width: 140 }} value={cfType} onChange={(e) => setCfType(e.target.value as any)}>
                  <option value="text">Текст</option>
                  <option value="number">Число</option>
                  <option value="date">Дата</option>
                  <option value="select">Список</option>
                  <option value="checkbox">Чекбокс</option>
                  <option value="url">Ссылка</option>
                </select>
                {cfType === 'select' && (
                  <input className="input" style={{ flex: 1 }} placeholder="Варианты через запятую" value={cfOptions} onChange={(e) => setCfOptions(e.target.value)} />
                )}
                <label style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <input type="checkbox" checked={cfShow} onChange={(e) => setCfShow(e.target.checked)} /> На карточке
                </label>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!cfName.trim()) return;
                    await api.createCustomField(boardId, {
                      name: cfName.trim(),
                      field_type: cfType,
                      options: cfOptions.split(',').map((s) => s.trim()).filter(Boolean),
                      show_on_card: cfShow,
                    });
                    setCfName('');
                    setCfOptions('');
                    onChanged();
                  }}
                >
                  Создать поле
                </button>
              </div>
            </div>
          )}

          {tab === 'automations' && (
            <div>
              {rules.map((r) => (
                <div key={r.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 8, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 6 }}>
                  <div>
                    <b>{r.name}</b>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      Триггер: {r.trigger_type} → Действие: {r.action_type}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input
                      type="checkbox"
                      checked={Boolean(r.is_enabled)}
                      onChange={async (e) => {
                        await api.toggleAutomation(r.id, e.target.checked);
                        onChanged();
                      }}
                    />
                    <button
                      className="btn-icon"
                      onClick={async () => {
                        await api.deleteAutomation(r.id);
                        onChanged();
                      }}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <input className="input" style={{ flex: 1 }} placeholder="Название правила..." value={ruleName} onChange={(e) => setRuleName(e.target.value)} />
                <select className="select" style={{ width: 170 }} value={ruleColId} onChange={(e) => setRuleColId(e.target.value)}>
                  {columns.map((c) => (
                    <option key={c.id} value={c.id}>При переносе в «{c.name}»</option>
                  ))}
                </select>
                <select className="select" style={{ width: 180 }} value={ruleAction} onChange={(e) => setRuleAction(e.target.value)}>
                  <option value="mark_due_completed">Закрыть дедлайн</option>
                  <option value="set_priority">Сбросить приоритет</option>
                </select>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!ruleName.trim()) return;
                    await api.createAutomation({
                      board_id: boardId,
                      name: ruleName.trim(),
                      trigger_type: 'card_moved_to_column',
                      trigger_config: { column_id: ruleColId },
                      action_type: ruleAction,
                      action_config: ruleAction === 'set_priority' ? { priority: 'none' } : {},
                    });
                    setRuleName('');
                    onChanged();
                  }}
                >
                  Создать правило
                </button>
              </div>
            </div>
          )}

          {tab === 'integrations' && (
            <div>
              {integrations.map((ig) => (
                <div key={ig.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: 8, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 6 }}>
                  <div>
                    <b>{ig.name}</b> <span style={{ color: 'var(--text-muted)' }}>({ig.type})</span>
                  </div>
                  <button
                    className="btn-icon"
                    onClick={async () => {
                      await api.deleteIntegration(ig.id);
                      setIntegrations(await api.getIntegrations());
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div style={{ borderTop: '1px solid var(--border)', paddingTop: 12, marginTop: 12 }}>
                <div className="section-label">Добавить Telegram-уведомления</div>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <input className="input" style={{ flex: 1 }} placeholder="Название" value={tgName} onChange={(e) => setTgName(e.target.value)} />
                  <input className="input" style={{ flex: 1 }} placeholder="Bot Token" value={tgToken} onChange={(e) => setTgToken(e.target.value)} />
                  <input className="input" style={{ width: 140 }} placeholder="Chat ID" value={tgChat} onChange={(e) => setTgChat(e.target.value)} />
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      try {
                        await api.testTelegram(tgToken, tgChat);
                        toast('Тестовое сообщение отправлено!', 'success');
                      } catch (e: any) {
                        toast(e.message, 'error');
                      }
                    }}
                  >
                    Тест
                  </button>
                  <button
                    className="btn btn-primary btn-sm"
                    onClick={async () => {
                      if (!tgToken || !tgChat) return;
                      await api.createIntegration({
                        board_id: boardId,
                        type: 'telegram',
                        name: tgName,
                        config: { bot_token: tgToken, chat_id: tgChat, events: ['card_created', 'card_moved', 'due_overdue'] },
                      });
                      setTgToken('');
                      setTgChat('');
                      setIntegrations(await api.getIntegrations());
                    }}
                  >
                    Сохранить
                  </button>
                </div>
                <div style={{ marginTop: 10 }}>
                  <button
                    className="btn btn-sm"
                    onClick={async () => {
                      const res = await api.checkOverdue();
                      toast(`Просроченных задач: ${res.overdue_count}`, 'info');
                    }}
                  >
                    Проверить просроченные дедлайны сейчас
                  </button>
                </div>
              </div>
            </div>
          )}

          {tab === 'ai' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div className="prop-row">
                <label>
                  OpenRouter API Key {appSettings?.has_openrouter_key ? '(установлен — оставьте пустым, чтобы не менять)' : '(не задан — работает локальный fallback)'}
                </label>
                <input
                  className="input"
                  type="password"
                  placeholder="sk-or-v1-..."
                  value={orKey}
                  onChange={(e) => setOrKey(e.target.value)}
                />
              </div>
              <div className="prop-row">
                <label>Бесплатные модели OpenRouter (по одной на строку, fallback сверху вниз)</label>
                <textarea
                  className="textarea"
                  value={orModels}
                  onChange={(e) => setOrModels(e.target.value)}
                />
              </div>
              <div className="prop-row">
                <label>
                  Telegram Bot Token для приёма задач и дайджестов {appSettings?.has_tg_bot_token ? '(установлен)' : '(не задан)'}
                </label>
                <input
                  className="input"
                  type="password"
                  placeholder="123456:ABC..."
                  value={botToken}
                  onChange={(e) => setBotToken(e.target.value)}
                />
              </div>
              <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                <div className="prop-row" style={{ flex: 1 }}>
                  <label>Chat ID для утреннего/вечернего дайджеста</label>
                  <input className="input" placeholder="-100..." value={digestChat} onChange={(e) => setDigestChat(e.target.value)} />
                </div>
                <div className="prop-row" style={{ width: 160 }}>
                  <label>Порог застоя (дней)</label>
                  <input className="input" type="number" min={1} value={stagDays} onChange={(e) => setStagDays(e.target.value)} />
                </div>
              </div>
              <button
                className="btn btn-primary"
                style={{ alignSelf: 'flex-start' }}
                onClick={async () => {
                  const payload: any = {
                    openrouter_models: orModels.split('\n').map((s) => s.trim()).filter(Boolean),
                    tg_digest_chat_id: digestChat,
                    stagnation_days: parseInt(stagDays, 10) || 3,
                  };
                  if (orKey.trim()) payload.openrouter_api_key = orKey.trim();
                  if (botToken.trim()) payload.tg_bot_token = botToken.trim();
                  await api.updateSettings(payload);
                  setOrKey('');
                  setBotToken('');
                  setAppSettings(await api.getSettings());
                  onChanged();
                  toast('Настройки AI и бота сохранены!', 'success');
                }}
              >
                Сохранить настройки
              </button>
            </div>
          )}

          {tab === 'apikeys' && (
            <div>
              {newRawKey && (
                <div style={{ padding: 10, borderRadius: 8, background: 'var(--success-soft)', color: 'var(--success)', marginBottom: 12 }}>
                  Скопируйте ключ (он показывается один раз): <code>{newRawKey}</code>
                </div>
              )}
              {apiKeys.map((k) => (
                <div key={k.id} style={{ display: 'flex', justifyContent: 'space-between', padding: 8, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 6 }}>
                  <div>
                    <b>{k.name}</b> <code>{k.key_prefix}...</code>
                  </div>
                  <button
                    className="btn-icon"
                    onClick={async () => {
                      await api.deleteApiKey(k.id);
                      setApiKeys(await api.getApiKeys());
                    }}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
                <input className="input" placeholder="Название ключа (напр. TG Bot)" value={keyName} onChange={(e) => setKeyName(e.target.value)} />
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!keyName.trim()) return;
                    const res = await api.createApiKey(keyName.trim());
                    setNewRawKey(res.key);
                    setKeyName('');
                    setApiKeys(await api.getApiKeys());
                  }}
                >
                  Создать ключ
                </button>
              </div>
            </div>
          )}

          {tab === 'users' && currentUser.role === 'admin' && (
            <div>
              {users.map((u) => (
                <div key={u.id} style={{ display: 'flex', justifyContent: 'space-between', padding: 8, border: '1px solid var(--border)', borderRadius: 7, marginBottom: 6 }}>
                  <div>
                    <b>{u.name}</b> (@{u.username}) — {u.role}
                  </div>
                  <span style={{ color: u.is_active ? 'var(--success)' : 'var(--danger)' }}>
                    {u.is_active ? 'Активен' : 'Отключён'}
                  </span>
                </div>
              ))}
              <div style={{ display: 'flex', gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                <input className="input" style={{ width: 120 }} placeholder="Логин" value={uUsername} onChange={(e) => setUUsername(e.target.value)} />
                <input className="input" style={{ flex: 1 }} placeholder="Имя" value={uName} onChange={(e) => setUName(e.target.value)} />
                <input className="input" style={{ width: 130 }} type="password" placeholder="Пароль" value={uPass} onChange={(e) => setUPass(e.target.value)} />
                <select className="select" style={{ width: 130 }} value={uRole} onChange={(e) => setURole(e.target.value as any)}>
                  <option value="member">Участник</option>
                  <option value="supervisor">Супервайзер</option>
                  <option value="admin">Админ</option>
                </select>
                <button
                  className="btn btn-primary btn-sm"
                  onClick={async () => {
                    if (!uUsername || !uName || !uPass) return;
                    await api.createUser({ username: uUsername, name: uName, password: uPass, role: uRole });
                    setUUsername('');
                    setUName('');
                    setUPass('');
                    onChanged();
                  }}
                >
                  Добавить
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
