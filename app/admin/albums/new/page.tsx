"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAdminToast } from '../../components/useAdminToast';
import ToastMessage from '../../components/ToastMessage';
import { generateSlug } from '../../../../lib/admin/slug';

export default function NewAlbumPage() {
  const router = useRouter();
  const [loading, setLoading] = useState(false);
  const { toast, showToast } = useAdminToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState({
    title: '',
    slug: '',
    description: '',
    cover_url: '',
    location: '',
    status: 'draft',
  });

  const handleTitleChange = (value: string) => {
    setForm((prev) => ({
      ...prev,
      title: value,
      slug: prev.slug === generateSlug(prev.title) || prev.slug === '' ? generateSlug(value) : prev.slug,
    }));
  };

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
      const res = await fetch('/api/admin/albums', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '相册创建成功');
        // Stay disabled until the redirect, so a second click can't create a copy.
        redirectTimerRef.current = setTimeout(() => router.push('/admin/albums'), 1000);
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
        <h1>新建相册</h1>
      </div>

      <form onSubmit={handleSubmit} style={{ maxWidth: '640px' }}>
        <div className="admin-card">
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="admin-form-group">
              <label className="admin-form-label">标题</label>
              <input type="text" value={form.title} onChange={(e) => handleTitleChange(e.target.value)} className="admin-input" required />
            </div>
            <div className="admin-form-group">
              <label className="admin-form-label">Slug</label>
              <input type="text" value={form.slug} onChange={(e) => setForm({ ...form, slug: e.target.value })} className="admin-input" required />
            </div>
          </div>

          <div className="admin-form-group">
            <label className="admin-form-label">描述</label>
            <textarea value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} className="admin-input" />
          </div>

          <div className="admin-form-group">
            <label className="admin-form-label">封面图片 URL</label>
            <input type="text" value={form.cover_url} onChange={(e) => setForm({ ...form, cover_url: e.target.value })} placeholder="https://..." className="admin-input" />
          </div>

          <div className="admin-form-group">
            <label className="admin-form-label">拍摄地点</label>
            <input type="text" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="北京、上海..." className="admin-input" />
          </div>

          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
            <div className="admin-form-group">
              <label className="admin-form-label">状态</label>
              <div style={{ display: 'flex', gap: '8px' }}>
                <button type="button" onClick={() => setForm({ ...form, status: 'draft' })} className={`admin-btn ${form.status === 'draft' ? 'admin-btn-warning' : 'admin-btn-default'}`} style={{ flex: 1 }}>
                  草稿
                </button>
                <button type="button" onClick={() => setForm({ ...form, status: 'published' })} className={`admin-btn ${form.status === 'published' ? 'admin-btn-success' : 'admin-btn-default'}`} style={{ flex: 1 }}>
                  发布
                </button>
              </div>
            </div>
            <div className="admin-form-group">
              <span className="admin-form-label">序号</span>
              <p style={{ fontSize: '13px', lineHeight: '36px', color: 'var(--admin-text-muted)' }}>自动编号，排在最后</p>
            </div>
          </div>

          <button type="submit" disabled={loading} className="admin-btn admin-btn-primary" style={{ width: '100%', height: '42px', marginTop: '8px' }}>
            {loading ? '创建中...' : '创建相册'}
          </button>
        </div>
      </form>
    </div>
  );
}
