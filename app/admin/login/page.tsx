"use client";

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CircleAlert, LoaderCircle } from 'lucide-react';
import { siteConfig } from '../../../siteConfig';

export default function AdminLoginPage() {
  const router = useRouter();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);

    try {
      const res = await fetch('/api/admin/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (data.ok) {
        router.push('/admin');
      } else {
        setError(data.message || '登录失败');
      }
    } catch {
      setError('网络错误，请重试');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-root admin-login">
      <div style={{ width: '100%', maxWidth: 400 }}>
        <div className="admin-card admin-login-card">
          <div className="admin-login-brand">
            <img src={siteConfig.avatarUrl} alt="" />
            <h1>登录后台</h1>
            <p>{siteConfig.title} · 博客管理</p>
          </div>

          <form onSubmit={handleSubmit}>
            <div className="admin-form-group">
              <label className="admin-form-label" htmlFor="admin-username">用户名</label>
              <input
                id="admin-username"
                type="text"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入用户名"
                className="admin-input"
                required
                autoComplete="username"
                autoFocus
              />
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label" htmlFor="admin-password">密码</label>
              <input
                id="admin-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="请输入密码"
                className="admin-input"
                required
                autoComplete="current-password"
              />
            </div>

            {error && (
              <div className="admin-alert admin-alert-danger" role="alert">
                <CircleAlert aria-hidden="true" />
                <span>{error}</span>
              </div>
            )}

            <button type="submit" disabled={loading} className="admin-btn admin-btn-primary" style={{ width: '100%' }}>
              {loading && <LoaderCircle className="admin-spin" aria-hidden="true" />}
              {loading ? '登录中…' : '登录'}
            </button>
          </form>
        </div>

        <p style={{ textAlign: 'center', marginTop: 20 }}>
          <Link href="/" className="admin-btn-text"><ArrowLeft aria-hidden="true" style={{ width: 14, height: 14 }} />返回博客</Link>
        </p>
      </div>
    </div>
  );
}
