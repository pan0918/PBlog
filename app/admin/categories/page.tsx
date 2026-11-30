"use client";
import { Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import { OrderControls, useMoveItem } from '../components/SortOrder';
import ToastMessage from '../components/ToastMessage';

interface Category {
  id: number;
  name: string;
  slug: string;
  description: string;
}

export default function AdminCategoriesPage() {
  // A page opened before shows its last data at once while it refreshes.
  const [categories, setCategories] = useState<Category[]>(() => peekAdminData<Category[]>('/api/admin/categories') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/categories'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 5;
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState({ name: '', slug: '', description: '' });

  const fetchCategories = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Category[]>('/api/admin/categories');
      if (signal?.aborted) return;
      if (data.ok) setCategories(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载分类列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchCategories(controller.signal);
    return () => controller.abort();
  }, [fetchCategories]);

  const moveCategory = useMoveItem('categories', setCategories, useCallback((message: string) => {
    showToast('error', message);
    fetchCategories();
  }, [fetchCategories, showToast]));

  const resetForm = () => {
    setForm({ name: '', slug: '', description: '' });
    setShowForm(false);
    setEditingId(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    try {
      const url = editingId ? `/api/admin/categories/${editingId}` : '/api/admin/categories';
      const method = editingId ? 'PUT' : 'POST';
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await res.json();
      if (data.ok) {
        showToast('success', editingId ? '分类已更新' : '分类已创建');
        resetForm();
        fetchCategories();
      } else {
        showToast('error', data.message || '操作失败');
      }
    } catch {
      showToast('error', '操作失败');
    }
    setSaving(false);
  };

  const handleEdit = (cat: Category) => {
    setForm({ name: cat.name, slug: cat.slug, description: cat.description || '' });
    setEditingId(cat.id);
    setShowForm(true);
  };

  const handleDelete = async (id: number, name: string) => {
    if (!confirm(`确定要删除分类「${name}」吗？`)) return;
    try {
      const res = await fetch(`/api/admin/categories/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '分类已删除');
        fetchCategories();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(categories.length / PAGE_SIZE)));
  const displayCategories = categories.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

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
        <h1>分类管理</h1>
        <p>管理博客文章分类</p>
      </div>

      {/* Inline Add/Edit Form */}
      {showForm && (
        <div className="admin-card" style={{ marginBottom: '24px' }}>
          <div className="admin-card-header">
            <h4>{editingId ? '编辑分类' : '新建分类'}</h4>
          </div>
          <form onSubmit={handleSubmit} style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '16px', padding: '24px' }}>
            <div className="admin-form-group">
              <label className="admin-form-label">名称</label>
              <input
                type="text"
                value={form.name}
                onChange={(e) => setForm({ ...form, name: e.target.value })}
                className="admin-input"
                required
              />
            </div>
            <div className="admin-form-group">
              <label className="admin-form-label">Slug</label>
              <input
                type="text"
                value={form.slug}
                onChange={(e) => setForm({ ...form, slug: e.target.value })}
                className="admin-input"
                required
              />
            </div>
            <div className="admin-form-group">
              <label className="admin-form-label">描述</label>
              <input
                type="text"
                value={form.description}
                onChange={(e) => setForm({ ...form, description: e.target.value })}
                className="admin-input"
              />
            </div>
            <div className="admin-form-group">
              <span className="admin-form-label">序号</span>
              <p style={{ fontSize: '13px', lineHeight: '36px', color: 'var(--admin-text-muted)' }}>
                {editingId ? '在列表里用箭头调整' : '自动编号，排在最后'}
              </p>
            </div>
            <div style={{ gridColumn: '1 / -1', display: 'flex', justifyContent: 'flex-end', gap: '12px', paddingTop: '8px' }}>
              <button
                type="button"
                onClick={resetForm}
                className="admin-btn admin-btn-default"
              >
                取消
              </button>
              <button
                type="submit"
                disabled={saving}
                className="admin-btn admin-btn-primary"
              >
                {editingId ? '更新' : '创建'}
              </button>
            </div>
          </form>
        </div>
      )}

      <div className="admin-card">
        <div className="admin-card-header">
          <h4>分类列表</h4>
          <button
            onClick={() => { resetForm(); setShowForm(true); }}
            className="admin-btn admin-btn-primary admin-btn-sm"
          >
            + 新建分类
          </button>
        </div>
        <div className="admin-table-wrapper">
          <table className="admin-table">
            <thead>
              <tr>
                <th>名称</th>
                <th>Slug</th>
                <th>描述</th>
                <th>序号</th>
                <th style={{ textAlign: 'right' }}>操作</th>
              </tr>
            </thead>
            <tbody>
              {displayCategories.length === 0 ? (
                <tr>
                  <td colSpan={5}>
                    <div className="admin-empty">
                      <Inbox className="icon" aria-hidden="true" />
                      <p>暂无分类</p>
                    </div>
                  </td>
                </tr>
              ) : displayCategories.map((cat, i) => {
                const index = (currentPage - 1) * PAGE_SIZE + i;
                return (
                <tr key={cat.id}>
                  <td><strong>{cat.name}</strong></td>
                  <td style={{ fontFamily: 'monospace', fontSize: '12px' }}>{cat.slug}</td>
                  <td style={{ opacity: 0.6 }}>{cat.description || '-'}</td>
                  <td>
                    <OrderControls
                      index={index}
                      total={categories.length}
                      onMove={(to) => { moveCategory(cat.id, index, to); setPage(Math.floor(to / PAGE_SIZE) + 1); }}
                    />
                  </td>
                  <td>
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'flex-end', gap: '8px' }}>
                      <button
                        onClick={() => handleEdit(cat)}
                        className="admin-btn-text"
                      >
                        编辑
                      </button>
                      <button
                        onClick={() => handleDelete(cat.id, cat.name)}
                        className="admin-btn-text danger"
                      >
                        删除
                      </button>
                    </div>
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div style={{ padding: '16px 0' }}>
          <Pagination page={currentPage} total={categories.length} pageSize={PAGE_SIZE} onChange={setPage} />
        </div>
      </div>
    </div>
  );
}
