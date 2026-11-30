"use client";

import { useEffect, useRef, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useAdminToast } from '../../../components/useAdminToast';
import ToastMessage from '../../../components/ToastMessage';

export default function EditFriendPage() {
  const router = useRouter();
  const params = useParams();
  const id = params.id as string;
  const [loading, setLoading] = useState(false);
  const [fetching, setFetching] = useState(true);
  // Without the record there is nothing to edit, so the form isn't shown.
  const [loadError, setLoadError] = useState('');
  const { toast, showToast } = useAdminToast();
  const redirectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [form, setForm] = useState({
    name: '',
    url: '',
    avatar_url: '',
    description: '',
    site_title: '',
  });

  useEffect(() => {
    return () => {
      if (redirectTimerRef.current) clearTimeout(redirectTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const fetchFriend = async () => {
      try {
        const res = await fetch(`/api/admin/friends/${id}`, { signal: controller.signal });
        const data = await res.json();
        if (controller.signal.aborted) return;
        if (data.ok && data.data) {
          const f = data.data;
          setForm({
            name: f.name || '',
            url: f.url || '',
            avatar_url: f.avatar_url || '',
            description: f.description || '',
            site_title: f.site_title || '',
          });
        } else {
          setLoadError('友链不存在');
        }
      } catch {
        if (!controller.signal.aborted) setLoadError('加载友链失败');
      } finally {
        if (!controller.signal.aborted) setFetching(false);
      }
    };
    fetchFriend();
    return () => controller.abort();
  }, [id]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const res = await fetch(`/api/admin/friends/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '友链更新成功');
        redirectTimerRef.current = setTimeout(() => router.push('/admin/friends'), 1000);
      } else {
        showToast('error', data.message || '更新失败');
      }
    } catch {
      showToast('error', '更新失败');
    } finally {
      setLoading(false);
    }
  };

  if (fetching) {
    return (
      <div className="admin-loading">
        <div className="admin-spinner" /> 加载中...
      </div>
    );
  }

  if (loadError) {
    return <div className="admin-card" style={{ color: 'var(--admin-danger)' }}>{loadError}</div>;
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header">
        <h1>编辑友链</h1>
        <p>修改友链信息</p>
      </div>

      <form onSubmit={handleSubmit} className="admin-card" style={{ maxWidth: '640px' }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px' }}>
          <div className="admin-form-group">
            <label className="admin-form-label">名称</label>
            <input type="text" className="admin-input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} required />
          </div>
          <div className="admin-form-group">
            <label className="admin-form-label">网站地址</label>
            <input type="url" className="admin-input" value={form.url} onChange={(e) => setForm({ ...form, url: e.target.value })} required />
          </div>
        </div>
        <div className="admin-form-group">
          <label className="admin-form-label">头像 URL</label>
          <input type="text" className="admin-input" value={form.avatar_url} onChange={(e) => setForm({ ...form, avatar_url: e.target.value })} />
        </div>
        <div className="admin-form-group">
          <label className="admin-form-label">网站标题</label>
          <input type="text" className="admin-input" value={form.site_title} onChange={(e) => setForm({ ...form, site_title: e.target.value })} />
        </div>
        <div className="admin-form-group">
          <label className="admin-form-label">描述</label>
          <textarea className="admin-input" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} rows={3} style={{ resize: 'none' }} />
        </div>
        <div className="admin-form-group">
          <span className="admin-form-label">序号</span>
          <p style={{ fontSize: '13px', lineHeight: '36px', color: 'var(--admin-text-muted)' }}>在列表里用箭头调整</p>
        </div>
        <button type="submit" disabled={loading} className="admin-btn admin-btn-primary" style={{ width: '100%', marginTop: '8px' }}>
          {loading ? '更新中...' : '更新友链'}
        </button>
      </form>
    </div>
  );
}
