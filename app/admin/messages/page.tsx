"use client";
import { Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import ToastMessage from '../components/ToastMessage';

interface Message {
  id: number;
  author: string;
  content: string;
  status: string;
  created_at: string;
}

/** Each status has its own endpoint; 垃圾 must not fall through to 拒绝. */
const STATUS_ACTIONS = { approved: 'approve', rejected: 'reject', spam: 'spam' } as const;

export default function AdminMessagesPage() {
  // A page opened before shows its last data at once while it refreshes.
  const [messages, setMessages] = useState<Message[]>(() => peekAdminData<Message[]>('/api/admin/messages') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/messages'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;
  const [filter, setFilter] = useState('all');

  const fetchMessages = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Message[]>('/api/admin/messages');
      if (signal?.aborted) return;
      if (data.ok) setMessages(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载留言列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchMessages(controller.signal);
    return () => controller.abort();
  }, [fetchMessages]);

  const handleStatus = async (id: number, status: 'approved' | 'rejected' | 'spam') => {
    try {
      const action = STATUS_ACTIONS[status];
      const res = await fetch(`/api/admin/messages/${id}/${action}`, {
        method: 'PATCH',
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '状态已更新');
        fetchMessages();
      } else {
        showToast('error', data.message || '操作失败');
      }
    } catch {
      showToast('error', '操作失败');
    }
  };

  const handleDelete = async (id: number) => {
    if (!confirm('确定要删除这条留言吗？')) return;
    try {
      const res = await fetch(`/api/admin/messages/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '留言已删除');
        fetchMessages();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  const statusBadge = (status: string) => {
    switch (status) {
      case 'approved': return 'badge-success';
      case 'pending': return 'badge-warning';
      case 'rejected': return 'badge-danger';
      case 'spam': return 'badge-default';
      default: return 'badge-default';
    }
  };

  const statusText = (status: string) => {
    switch (status) {
      case 'approved': return '已通过';
      case 'pending': return '待审核';
      case 'rejected': return '已拒绝';
      case 'spam': return '垃圾';
      default: return status;
    }
  };

  const filtered = filter === 'all' ? messages : messages.filter((m) => m.status === filter);
  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(filtered.length / PAGE_SIZE)));
  const displayMessages = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  useEffect(() => { setPage(1); }, [filter]);

  const tabs = [
    { key: 'all', label: '全部' },
    { key: 'pending', label: '待审核' },
    { key: 'approved', label: '已通过' },
    { key: 'rejected', label: '已拒绝' },
    { key: 'spam', label: '垃圾' },
  ];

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
        <h1>留言审核</h1>
        <p>审核和管理用户留言</p>
      </div>

      {/* Filter Tabs */}
      <div style={{ display: 'flex', gap: '8px', marginBottom: '24px', flexWrap: 'wrap' }}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            onClick={() => setFilter(tab.key)}
            className={`admin-btn ${filter === tab.key ? 'admin-btn-primary' : 'admin-btn-default'}`}
          >
            {tab.label}
            {tab.key !== 'all' && (
              <span style={{ marginLeft: '6px', opacity: 0.7, fontSize: '12px' }}>
                ({messages.filter((m) => tab.key === 'all' || m.status === tab.key).length})
              </span>
            )}
          </button>
        ))}
      </div>

      <div className="admin-card">
        <div className="admin-card-header">
          <h4>留言列表</h4>
        </div>
        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>作者</th>
                <th>内容</th>
                <th>状态</th>
                <th>时间</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {displayMessages.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="admin-empty">
                      <Inbox className="icon" aria-hidden="true" />
                      <p>暂无留言</p>
                    </div>
                  </td>
                </tr>
              ) : displayMessages.map((msg) => (
                <tr key={msg.id}>
                  <td><strong>{msg.author}</strong></td>
                  <td style={{ maxWidth: '300px' }}><span style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{msg.content}</span></td>
                  <td>
                    <span className={`admin-badge ${statusBadge(msg.status)}`}>
                      {statusText(msg.status)}
                    </span>
                  </td>
                  <td style={{ fontSize: '12px', opacity: 0.6 }}>
                    {new Date(msg.created_at).toLocaleString('zh-CN')}
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                      {msg.status !== 'approved' && (
                        <button onClick={() => handleStatus(msg.id, 'approved')} className="admin-btn-text">通过</button>
                      )}
                      {msg.status !== 'rejected' && (
                        <button onClick={() => handleStatus(msg.id, 'rejected')} className="admin-btn-text danger">拒绝</button>
                      )}
                      {msg.status !== 'spam' && (
                        <button onClick={() => handleStatus(msg.id, 'spam')} className="admin-btn-text">垃圾</button>
                      )}
                      <button onClick={() => handleDelete(msg.id)} className="admin-btn-text danger">删除</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '16px 0' }}>
          <Pagination page={currentPage} total={filtered.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </div>
      </div>
    </div>
  );
}
