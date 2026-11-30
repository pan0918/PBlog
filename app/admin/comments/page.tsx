"use client";

import { Inbox } from 'lucide-react';
import { FormEvent, useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { adminCommentsUrl, loadAdminJson, peekAdminData } from '../components/adminData';
import ToastMessage from '../components/ToastMessage';

type AdminComment = {
  id: string;
  post_id: string;
  parent_id: string | null;
  content: string;
  status: 'visible' | 'hidden' | 'spam' | 'deleted';
  created_at: string;
  edited_at: string | null;
  author_name: string;
  is_author: number;
  post_title: string | null;
  post_slug: string | null;
};

type CommentsPage = { items: AdminComment[]; total: number };

const STATUS_TEXT: Record<AdminComment['status'], string> = { visible: '显示中', hidden: '已隐藏', spam: '垃圾', deleted: '已删除' };
const STATUS_BADGE: Record<AdminComment['status'], string> = { visible: 'badge-success', hidden: 'badge-warning', spam: 'badge-default', deleted: 'badge-danger' };

export default function AdminCommentsPage() {
  const [page, setPage] = useState(1);
  const [status, setStatus] = useState('all');
  const [queryInput, setQueryInput] = useState('');
  const [query, setQuery] = useState('');
  const url = adminCommentsUrl({ page, query, status });
  // The last list stays on screen (dimmed) while the next one loads.
  const [data, setData] = useState<CommentsPage | undefined>(() => peekAdminData<CommentsPage>(url));
  const [loading, setLoading] = useState(!data);
  const { toast, showToast } = useAdminToast();
  const pageSize = 20;

  const fetchComments = useCallback(async (signal?: AbortSignal) => {
    const cached = peekAdminData<CommentsPage>(url);
    if (cached) setData(cached);
    setLoading(true);
    try {
      const payload = await loadAdminJson<CommentsPage>(url);
      if (signal?.aborted) return;
      if (!payload.ok || !payload.data) throw new Error(payload.message || '加载失败');
      setData(payload.data);
    } catch (requestError) {
      if (!signal?.aborted) showToast('error', requestError instanceof Error ? requestError.message : '加载评论失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast, url]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchComments(controller.signal);
    return () => controller.abort();
  }, [fetchComments]);

  // Moderating the last row of the last page can leave that page empty.
  useEffect(() => {
    if (data && data.items.length === 0 && page > 1) setPage(Math.max(1, Math.ceil(data.total / pageSize)));
  }, [data, page, pageSize]);

  async function updateStatus(id: string, nextStatus: AdminComment['status']) {
    if (nextStatus === 'deleted' && !window.confirm('确定删除这条评论吗？删除后仍可在筛选器中恢复。')) return;
    try {
      const response = await fetch(`/api/admin/comments/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: nextStatus }) });
      const payload = await response.json();
      if (!response.ok || !payload.ok) throw new Error(payload.message || '操作失败');
      showToast('success', '评论状态已更新');
      await fetchComments();
    } catch (updateError) {
      showToast('error', updateError instanceof Error ? updateError.message : '操作失败');
    }
  }

  function search(event: FormEvent) {
    event.preventDefault();
    setPage(1);
    setQuery(queryInput.trim());
  }

  const comments = data?.items ?? [];
  const total = data?.total ?? 0;

  return (
    <div>
      <ToastMessage toast={toast} />
      <div className="admin-page-header"><h1>评论管理</h1><p>搜索文章评论，并管理公开显示状态</p></div>
      <div className="admin-card" style={{ marginBottom: 20 }}>
        <form onSubmit={search} className="admin-toolbar">
          <input className="admin-input" value={queryInput} onChange={(event) => setQueryInput(event.target.value)} placeholder="搜索评论、用户或文章" aria-label="搜索评论" />
          <select className="admin-input" value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} aria-label="评论状态">
            <option value="all">全部状态</option><option value="visible">显示中</option><option value="hidden">已隐藏</option><option value="spam">垃圾</option><option value="deleted">已删除</option>
          </select>
          <button type="submit" className="admin-btn admin-btn-primary">搜索</button>
        </form>
      </div>
      <div className="admin-card">
        <div className="admin-card-header"><h4>评论列表</h4><span className="admin-badge badge-default">共 {total} 条</span></div>
        {!data ? <div className="admin-loading"><div className="admin-spinner" /> 加载中...</div> : (
          <div className="admin-table-wrapper" aria-busy={loading}>
            <table className="admin-table">
              <thead><tr><th>评论者</th><th>文章</th><th>内容</th><th>状态</th><th>时间</th><th style={{ textAlign: 'right' }}>操作</th></tr></thead>
              <tbody>
                {comments.length === 0 ? <tr><td colSpan={6}><div className="admin-empty"><Inbox className="icon" aria-hidden="true" /><p>没有符合条件的评论</p></div></td></tr> : comments.map((comment) => (
                  <tr key={comment.id}>
                    <td><strong>{comment.author_name}</strong>{Boolean(comment.is_author) && <span className="admin-badge badge-default" style={{ marginLeft: 6 }}>作者</span>}<div style={{ fontSize: 11, opacity: 0.55 }}>{comment.parent_id ? '回复' : '主评论'}</div></td>
                    <td style={{ maxWidth: 180 }}>{comment.post_slug ? <Link href={`/posts/${comment.post_slug}`} target="_blank" className="admin-btn-text">{comment.post_title || '查看文章'}</Link> : '文章已删除'}</td>
                    <td style={{ maxWidth: 360 }}><span style={{ display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{comment.content}</span></td>
                    <td><span className={`admin-badge ${STATUS_BADGE[comment.status]}`}>{STATUS_TEXT[comment.status]}</span></td>
                    <td style={{ fontSize: 12, opacity: 0.65 }}>{new Date(comment.created_at).toLocaleString('zh-CN')}</td>
                    <td><div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, flexWrap: 'wrap' }}>
                      {comment.status !== 'visible' && <button className="admin-btn-text" onClick={() => void updateStatus(comment.id, 'visible')}>恢复</button>}
                      {comment.status !== 'hidden' && <button className="admin-btn-text" onClick={() => void updateStatus(comment.id, 'hidden')}>隐藏</button>}
                      {comment.status !== 'spam' && <button className="admin-btn-text" onClick={() => void updateStatus(comment.id, 'spam')}>垃圾</button>}
                      {comment.status !== 'deleted' && <button className="admin-btn-text danger" onClick={() => void updateStatus(comment.id, 'deleted')}>删除</button>}
                    </div></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div style={{ paddingTop: 16 }}><Pagination page={page} total={total} pageSize={pageSize} onChange={setPage} /></div>
      </div>
    </div>
  );
}
