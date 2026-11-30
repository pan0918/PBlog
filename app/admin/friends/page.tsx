"use client";
import { Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import { OrderControls, useMoveItem } from '../components/SortOrder';
import ToastMessage from '../components/ToastMessage';

interface Friend {
  id: string;
  name: string;
  url: string;
  avatar_url?: string | null;
  description: string;
}

export default function AdminFriendsPage() {
  const router = useRouter();
  // A page opened before shows its last data at once while it refreshes.
  const [friends, setFriends] = useState<Friend[]>(() => peekAdminData<Friend[]>('/api/admin/friends') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/friends'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;

  const fetchFriends = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Friend[]>('/api/admin/friends');
      if (signal?.aborted) return;
      if (data.ok) setFriends(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载友链列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchFriends(controller.signal);
    return () => controller.abort();
  }, [fetchFriends]);

  const moveFriend = useMoveItem('friends', setFriends, useCallback((message: string) => {
    showToast('error', message);
    fetchFriends();
  }, [fetchFriends, showToast]));

  const handleDelete = async (id: string, name: string) => {
    if (!confirm(`确定要删除友链「${name}」吗？`)) return;
    try {
      const res = await fetch(`/api/admin/friends/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '友链已删除');
        fetchFriends();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(friends.length / PAGE_SIZE)));
  const displayFriends = friends.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (loading) {
    return (
      <div className="admin-loading">
        <div className="admin-spinner" /> 加载中...
      </div>
    );
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header">
        <h1>友链管理</h1>
        <p>管理博客展示的友情链接</p>
      </div>

      <div className="admin-card">
        <div className="admin-card-header">
          <h4>友链列表</h4>
          <button className="admin-btn admin-btn-primary" onClick={() => router.push('/admin/friends/new')}>新建友链</button>
        </div>

        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>序号</th>
                <th>名称</th>
                <th>链接</th>
                <th>头像</th>
                <th>描述</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {displayFriends.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="admin-empty">
                      <Inbox className="icon" aria-hidden="true" />
                      <p>暂无友链</p>
                    </div>
                  </td>
                </tr>
              ) : displayFriends.map((friend, i) => {
                const index = (currentPage - 1) * PAGE_SIZE + i;
                return (
                <tr key={friend.id}>
                  <td>
                    <OrderControls
                      index={index}
                      total={friends.length}
                      onMove={(to) => { moveFriend(friend.id, index, to); setPage(Math.floor(to / PAGE_SIZE) + 1); }}
                    />
                  </td>
                  <td style={{ fontWeight: 600 }}>{friend.name}</td>
                  <td>
                    <a href={friend.url} target="_blank" rel="noopener noreferrer" className="admin-btn-text" style={{ fontSize: '12px', maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', display: 'block' }}>
                      {friend.url}
                    </a>
                  </td>
                  <td>
                    {friend.avatar_url ? (
                      <img src={friend.avatar_url} alt={friend.name} style={{ width: '32px', height: '32px', borderRadius: '50%', objectFit: 'cover' }} />
                    ) : (
                      <div style={{ width: '32px', height: '32px', borderRadius: '50%', backgroundColor: 'var(--admin-bg-muted)' }} />
                    )}
                  </td>
                  <td style={{ maxWidth: '150px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{friend.description || '-'}</td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                      <button className="admin-btn-text" onClick={() => router.push(`/admin/friends/${friend.id}/edit`)}>编辑</button>
                      <button className="admin-btn-text danger" onClick={() => handleDelete(friend.id, friend.name)}>删除</button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '16px 0' }}>
          <Pagination page={currentPage} total={friends.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </div>
      </div>
    </div>
  );
}
