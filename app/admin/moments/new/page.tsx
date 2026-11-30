"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdminToast } from '../../components/useAdminToast';
import ToastMessage from '../../components/ToastMessage';

export default function NewMomentPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const { toast, showToast } = useAdminToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState({
    content: '',
    mood: '',
    weather: '',
    location: '',
    status: 'draft',
  });

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);
    try {
      const res = await fetch('/api/admin/moments', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '说说创建成功');
        // Stay disabled until the redirect, so a second click can't create a copy.
        redirectTimerRef.current = setTimeout(() => router.push('/admin/moments'), 1000);
        return;
      }
      showToast('error', data.message || '创建失败');
    } catch {
      showToast('error', '创建失败');
    }
    setLoading(false);
  };

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header">
        <h1>新建说说</h1>
        <p>发布一条新的说说</p>
      </div>

      <form onSubmit={handleSubmit} style={{ maxWidth: '640px' }}>
        <div className="admin-card">
          <div style={{ padding: '24px' }}>
            <div className="admin-form-group">
              <label className="admin-form-label">内容</label>
              <textarea
                value={form.content}
                onChange={(e) => setForm({ ...form, content: e.target.value })}
                placeholder="说点什么..."
                rows={6}
                className="admin-input"
                style={{ resize: 'vertical' }}
                required
              />
            </div>

            <div className="admin-stack-mobile" style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: '16px' }}>
              <div className="admin-form-group">
                <label className="admin-form-label">心情</label>
                <input
                  type="text"
                  value={form.mood}
                  onChange={(e) => setForm({ ...form, mood: e.target.value })}
                  placeholder="开心、平静..."
                  className="admin-input"
                />
              </div>
              <div className="admin-form-group">
                <label className="admin-form-label">天气</label>
                <input
                  type="text"
                  value={form.weather}
                  onChange={(e) => setForm({ ...form, weather: e.target.value })}
                  placeholder="晴、多云..."
                  className="admin-input"
                />
              </div>
              <div className="admin-form-group">
                <label className="admin-form-label">位置</label>
                <input
                  type="text"
                  value={form.location}
                  onChange={(e) => setForm({ ...form, location: e.target.value })}
                  placeholder="北京、上海..."
                  className="admin-input"
                />
              </div>
            </div>

            <div className="admin-form-group">
              <label className="admin-form-label">状态</label>
              <div style={{ display: 'flex', gap: '12px' }}>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, status: 'draft' })}
                  className={`admin-btn ${form.status === 'draft' ? 'admin-btn-warning' : 'admin-btn-default'}`}
                  style={{ flex: 1 }}
                >
                  草稿
                </button>
                <button
                  type="button"
                  onClick={() => setForm({ ...form, status: 'published' })}
                  className={`admin-btn ${form.status === 'published' ? 'admin-btn-success' : 'admin-btn-default'}`}
                  style={{ flex: 1 }}
                >
                  发布
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={loading}
              className="admin-btn admin-btn-primary"
              style={{ width: '100%', padding: '12px 24px' }}
            >
              {loading ? '创建中...' : '创建说说'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
