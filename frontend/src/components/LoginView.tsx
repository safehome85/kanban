import React, { useState } from 'react';
import { api } from '../api';
import type { User } from '../types';

interface Props {
  onSuccess: (user: User) => void;
}

export const LoginView: React.FC<Props> = ({ onSuccess }) => {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await api.login(username, password);
      onSuccess(res.user);
    } catch (err: any) {
      setError(err?.message || 'Ошибка входа');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="login-page">
      <form className="login-card" onSubmit={handleSubmit}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 18 }}>
          <div className="brand-mark">K</div>
          <div>
            <div style={{ fontWeight: 700, fontSize: 16 }}>Kanban L1</div>
            <div style={{ color: 'var(--text-muted)', fontSize: 12 }}>Вход в кастомную доску</div>
          </div>
        </div>
        {error && (
          <div style={{ padding: '8px 10px', borderRadius: 7, background: 'var(--danger-soft)', color: 'var(--danger)', marginBottom: 12, fontSize: 12 }}>
            {error}
          </div>
        )}
        <div className="prop-row">
          <label>Логин или Email</label>
          <input
            className="input"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="misha8585"
            autoFocus
            required
          />
        </div>
        <div className="prop-row" style={{ marginBottom: 16 }}>
          <label>Пароль</label>
          <input
            className="input"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="••••••••"
            required
          />
        </div>
        <button className="btn btn-primary" style={{ width: '100%', justifyContent: 'center', padding: '9px 12px' }} disabled={loading}>
          {loading ? 'Вход...' : 'Войти'}
        </button>
      </form>
    </div>
  );
};
