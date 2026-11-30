"use client";
import { Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import ToastMessage from '../components/ToastMessage';

interface Moment {
  id: number;
  content: string;
  mood: string;
  weather: string;
  location: string;
  status: string;
  published_at: string | null;
  created_at: string;
}

export default function AdminMomentsPage() {
  const router = useRouter();
  // A page opened before shows its last data at once while it refreshes.
  const [moments, setMoments] = useState<Moment[]>(() => peekAdminData<Moment[]>('/api/admin/moments') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/moments'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;

  const fetchMoments = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Moment[]>('/api/admin/moments');
      if (signal?.aborted) return;
      if (data.ok) setMoments(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载说说列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchMoments(controller.signal);
    return () => controller.abort();
  }, [fetchMoments]);

  const handleDelete = async (id: number) => {
    if (!confirm('确定要删除这条说说吗？')) return;
    try {
      const res = await fetch(`/api/admin/moments/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '说说已删除');
        fetchMoments();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(moments.length / PAGE_SIZE)));
  const displayMoments = moments.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (loading) {
    return (
      <div className="admin-loading"><div className="admin-spinner" /> 加载中...</div>
    );
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header">
        <div className="flex items-center justify-between">
          <div>
            <h1>说说管理</h1>
            <p>管理你的说说内容</p>
          </div>
          <Link href="/admin/moments/new" className="admin-btn admin-btn-primary">
            + 新建说说
          </Link>
        </div>
      </div>

      {displayMoments.length === 0 ? (
        <div className="admin-empty">
          <Inbox className="icon" aria-hidden="true" />
          <p>暂无数据</p>
        </div>
      ) : (
        <div className="admin-stack-mobile" style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '16px' }}>
          {displayMoments.map((moment) => (
            <div key={moment.id} className="admin-card">
              <div style={{ padding: '20px' }}>
                <p style={{
                  display: '-webkit-box',
                  WebkitLineClamp: 3,
                  WebkitBoxOrient: 'vertical',
                  overflow: 'hidden',
                  lineHeight: 1.7,
                  marginBottom: '16px',
                  color: 'var(--admin-text-primary)',
                  fontWeight: 500,
                }}>
                  {moment.content}
                </p>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', marginBottom: '16px' }}>
                  {moment.mood && (
                    <span className="admin-badge badge-default">
                      心情 · {moment.mood}
                    </span>
                  )}
                  {moment.weather && (
                    <span className="admin-badge badge-default">
                      天气 · {moment.weather}
                    </span>
                  )}
                  {moment.location && (
                    <span className="admin-badge badge-default">
                      {moment.location}
                    </span>
                  )}
                  <span className={`admin-badge ${moment.status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                    {moment.status === 'published' ? '已发布' : '草稿'}
                  </span>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', paddingTop: '12px', borderTop: '1px solid var(--admin-border)' }}>
                  <span style={{ fontSize: '12px', color: 'var(--admin-text-secondary)' }}>
                    {moment.status === 'published' ? new Date(moment.published_at || moment.created_at).toLocaleString('zh-CN') : '未发布'}
                  </span>
                  <div style={{ display: 'flex', gap: '4px' }}>
                    <button
                      onClick={() => router.push(`/admin/moments/${moment.id}/edit`)}
                      className="admin-btn-text"
                    >
                      编辑
                    </button>
                    <button
                      onClick={() => handleDelete(moment.id)}
                      className="admin-btn-text danger"
                    >
                      删除
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
      <div style={{ padding: '16px 0' }}>
        <Pagination page={currentPage} total={moments.length} pageSize={PAGE_SIZE} onChange={setPage} />
      </div>
    </div>
  );
}
