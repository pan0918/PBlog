"use client";
import { Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import { OrderControls, useMoveItem } from '../components/SortOrder';
import ToastMessage from '../components/ToastMessage';

interface Project {
  id: number;
  title: string;
  slug: string;
  description: string;
  status: string;
  github_url: string;
}

export default function AdminProjectsPage() {
  const router = useRouter();
  // A page opened before shows its last data at once while it refreshes.
  const [projects, setProjects] = useState<Project[]>(() => peekAdminData<Project[]>('/api/admin/projects') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/projects'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;

  const fetchProjects = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Project[]>('/api/admin/projects');
      if (signal?.aborted) return;
      if (data.ok) setProjects(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载项目列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchProjects(controller.signal);
    return () => controller.abort();
  }, [fetchProjects]);

  const moveProject = useMoveItem('projects', setProjects, useCallback((message: string) => {
    showToast('error', message);
    fetchProjects();
  }, [fetchProjects, showToast]));

  const handleDelete = async (id: number, title: string) => {
    if (!confirm(`确定要删除项目「${title}」吗？`)) return;
    try {
      const res = await fetch(`/api/admin/projects/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '项目已删除');
        fetchProjects();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(projects.length / PAGE_SIZE)));
  const displayProjects = projects.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (loading) {
    return (
      <div className="admin-loading"><div className="admin-spinner" /> 加载中...</div>
    );
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header">
        <h1>项目管理</h1>
        <p>管理所有项目信息</p>
      </div>

      <div className="admin-card">
        <div className="admin-card-header">
          <h4>项目列表</h4>
          <button className="admin-btn admin-btn-primary" onClick={() => router.push('/admin/projects/new')}>
            + 新建项目
          </button>
        </div>

        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>序号</th>
                <th>标题</th>
                <th>Slug</th>
                <th>描述</th>
                <th>状态</th>
                <th>GitHub</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {displayProjects.length === 0 ? (
                <tr>
                  <td colSpan={7}>
                    <div className="admin-empty"><Inbox className="icon" aria-hidden="true" /><p>暂无项目</p></div>
                  </td>
                </tr>
              ) : displayProjects.map((project, i) => {
                const index = (currentPage - 1) * PAGE_SIZE + i;
                return (
                <tr key={project.id}>
                  <td>
                    <OrderControls
                      index={index}
                      total={projects.length}
                      onMove={(to) => { moveProject(project.id, index, to); setPage(Math.floor(to / PAGE_SIZE) + 1); }}
                    />
                  </td>
                  <td style={{ fontWeight: 'bold' }}>{project.title}</td>
                  <td style={{ fontFamily: 'monospace', fontSize: '0.85em' }}>{project.slug}</td>
                  <td style={{ maxWidth: '200px', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{project.description || '-'}</td>
                  <td>
                    <span className={`admin-badge ${project.status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                      {project.status === 'published' ? '已发布' : '草稿'}
                    </span>
                  </td>
                  <td>
                    {project.github_url ? (
                      <a href={project.github_url} target="_blank" rel="noopener noreferrer" className="admin-btn-text" style={{ fontSize: '0.85em' }}>
                        查看
                      </a>
                    ) : (
                      <span style={{ color: 'var(--admin-text-muted)' }}>-</span>
                    )}
                  </td>
                  <td>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '8px' }}>
                      <button onClick={() => router.push(`/admin/projects/${project.id}/edit`)} className="admin-btn-text">编辑</button>
                      <button onClick={() => handleDelete(project.id, project.title)} className="admin-btn-text danger">删除</button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '16px 0' }}>
          <Pagination page={currentPage} total={projects.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </div>
      </div>
    </div>
  );
}
