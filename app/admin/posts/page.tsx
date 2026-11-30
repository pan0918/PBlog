"use client";
import { Inbox } from 'lucide-react';
import '../admin.css';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData, prefetchPostEditor } from '../components/adminData';
import ToastMessage from '../components/ToastMessage';

interface Post {
  id: number;
  title: string;
  slug: string;
  category_name: string;
  status: string;
  is_pinned: number;
  published_at: string;
}

export default function AdminPostsPage() {
  // A page opened before shows its last data at once while it refreshes.
  const [posts, setPosts] = useState<Post[]>(() => peekAdminData<Post[]>('/api/admin/posts') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/posts'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;

  const fetchPosts = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Post[]>('/api/admin/posts');
      if (signal?.aborted) return;
      if (data.ok) setPosts(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载文章列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchPosts(controller.signal);
    return () => controller.abort();
  }, [fetchPosts]);

  const handleDelete = async (id: number, title: string) => {
    if (!confirm(`确定要删除文章「${title}」吗？`)) return;
    try {
      const res = await fetch(`/api/admin/posts/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '文章已删除');
        fetchPosts();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(posts.length / PAGE_SIZE)));
  const displayPosts = posts.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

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
        <h1>文章管理</h1>
      </div>

      <div className="admin-card">
        <div className="admin-card-header">
          <h4>全部文章</h4>
          <Link href="/admin/posts/new" className="admin-btn admin-btn-primary" onMouseEnter={() => prefetchPostEditor()} onFocus={() => prefetchPostEditor()}>
            + 新建文章
          </Link>
        </div>

        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>标题</th>
                <th>分类</th>
                <th>状态</th>
                <th>置顶</th>
                <th>发布时间</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {displayPosts.length === 0 ? (
                <tr>
                  <td colSpan={6}>
                    <div className="admin-empty">
                      <Inbox className="icon" aria-hidden="true" />
                      <p>暂无文章</p>
                    </div>
                  </td>
                </tr>
              ) : displayPosts.map((post) => (
                <tr key={post.id}>
                  <td>
                    <span style={{ fontWeight: 600 }}>{post.title}</span>
                  </td>
                  <td>{post.category_name || '-'}</td>
                  <td>
                    <span className={`admin-badge ${post.status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                      {post.status === 'published' ? '已发布' : '草稿'}
                    </span>
                  </td>
                  <td>
                    {post.is_pinned ? (
                      <span className="admin-badge badge-info">置顶</span>
                    ) : (
                      <span>-</span>
                    )}
                  </td>
                  <td>
                    {post.published_at ? new Date(post.published_at).toLocaleDateString('zh-CN') : '-'}
                  </td>
                  <td style={{ textAlign: 'right' }}>
                    <Link
                      href={`/admin/posts/${post.id}/edit`}
                      className="admin-btn-text"
                      onMouseEnter={() => prefetchPostEditor(post.id)}
                      onFocus={() => prefetchPostEditor(post.id)}
                    >
                      编辑
                    </Link>
                    <button
                      onClick={() => handleDelete(post.id, post.title)}
                      className="admin-btn-text danger"
                    >
                      删除
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '16px 0' }}>
          <Pagination page={currentPage} total={posts.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </div>
      </div>
    </div>
  );
}
