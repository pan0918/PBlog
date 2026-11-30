"use client";
import { Images, Inbox } from 'lucide-react';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import Pagination from '../components/Pagination';
import { useAdminToast } from '../components/useAdminToast';
import { loadAdminJson, peekAdminData } from '../components/adminData';
import { OrderControls, useMoveItem } from '../components/SortOrder';
import ToastMessage from '../components/ToastMessage';

interface Album {
  id: number;
  title: string;
  slug: string;
  description: string;
  cover_url: string;
  status: string;
  photo_count: number;
}

export default function AdminAlbumsPage() {
  const router = useRouter();
  // A page opened before shows its last data at once while it refreshes.
  const [albums, setAlbums] = useState<Album[]>(() => peekAdminData<Album[]>('/api/admin/albums') ?? []);
  const [loading, setLoading] = useState(() => !peekAdminData('/api/admin/albums'));
  const { toast, showToast } = useAdminToast();
  const [page, setPage] = useState(1);
  // Two full rows of the three-column grid.
  const PAGE_SIZE = 6;

  const fetchAlbums = useCallback(async (signal?: AbortSignal) => {
    try {
      const data = await loadAdminJson<Album[]>('/api/admin/albums');
      if (signal?.aborted) return;
      if (data.ok) setAlbums(data.data || []);
    } catch {
      if (!signal?.aborted) showToast('error', '加载相册列表失败');
    } finally {
      if (!signal?.aborted) setLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    const controller = new AbortController();
    fetchAlbums(controller.signal);
    return () => controller.abort();
  }, [fetchAlbums]);

  const moveAlbum = useMoveItem('albums', setAlbums, useCallback((message: string) => {
    showToast('error', message);
    fetchAlbums();
  }, [fetchAlbums, showToast]));

  const handleDelete = async (id: number, title: string) => {
    if (!confirm(`确定要删除相册「${title}」吗？相册中的照片也将被删除。`)) return;
    try {
      const res = await fetch(`/api/admin/albums/${id}`, { method: 'DELETE' });
      const data = await res.json();
      if (data.ok) {
        showToast('success', '相册已删除');
        fetchAlbums();
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  };

  // A refresh or a delete can leave fewer pages than the one being viewed.
  const currentPage = Math.min(page, Math.max(1, Math.ceil(albums.length / PAGE_SIZE)));
  const displayAlbums = albums.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  if (loading) {
    return (
      <div className="admin-loading"><div className="admin-spinner" /> 加载中...</div>
    );
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>相册管理</h1>
        </div>
        <Link href="/admin/albums/new" className="admin-btn admin-btn-primary">
          新建相册
        </Link>
      </div>

      {displayAlbums.length === 0 ? (
        <div className="admin-card">
          <div className="admin-empty">
            <Inbox className="icon" aria-hidden="true" />
            <p>暂无相册</p>
          </div>
        </div>
      ) : (
        <div className="admin-card-grid">
          {displayAlbums.map((album, i) => {
            const index = (currentPage - 1) * PAGE_SIZE + i;
            return (
            <div key={album.id} className="admin-card" style={{ padding: 0, overflow: 'hidden' }}>
              {/* Cover */}
              <div style={{ position: 'relative', aspectRatio: '16 / 10', background: 'var(--admin-bg-muted)', overflow: 'hidden', borderBottom: '1px solid var(--admin-border)' }}>
                {album.cover_url ? (
                  <img src={album.cover_url} alt={album.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--admin-text-muted)' }}><Images aria-hidden="true" style={{ width: 32, height: 32 }} /></div>
                )}
                <div style={{ position: 'absolute', top: '12px', right: '12px' }}>
                  <span className={`admin-badge ${album.status === 'published' ? 'badge-success' : 'badge-warning'}`}>
                    {album.status === 'published' ? '已发布' : '草稿'}
                  </span>
                </div>
                <div style={{ position: 'absolute', bottom: '12px', left: '12px' }}>
                  <span className="admin-badge admin-badge-overlay">
                    {album.photo_count || 0} 张照片
                  </span>
                </div>
              </div>

              {/* Info */}
              <div style={{ padding: '16px' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginBottom: '4px' }}>
                  <h3 style={{ flex: 1, minWidth: 0, fontSize: '16px', fontWeight: 600, color: 'var(--admin-text-primary)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{album.title}</h3>
                  <OrderControls
                    horizontal
                    index={index}
                    total={albums.length}
                    onMove={(to) => { moveAlbum(album.id, index, to); setPage(Math.floor(to / PAGE_SIZE) + 1); }}
                  />
                </div>
                <p style={{ fontSize: '13px', color: 'var(--admin-text-muted)', marginBottom: '16px', overflow: 'hidden', textOverflow: 'ellipsis', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{album.description || '暂无描述'}</p>
                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                  <button
                    onClick={() => router.push(`/admin/albums/${album.id}/photos`)}
                    className="admin-btn admin-btn-primary admin-btn-sm"
                    style={{ flex: 1 }}
                  >
                    管理照片
                  </button>
                  <button
                    onClick={() => router.push(`/admin/albums/${album.id}/edit`)}
                    className="admin-btn admin-btn-default admin-btn-sm"
                  >
                    编辑
                  </button>
                  <button
                    onClick={() => handleDelete(album.id, album.title)}
                    className="admin-btn admin-btn-danger admin-btn-sm"
                  >
                    删除
                  </button>
                </div>
              </div>
            </div>
            );
          })}
        </div>
      )}
      <div style={{ padding: '16px 0' }}>
        <Pagination page={currentPage} total={albums.length} pageSize={PAGE_SIZE} onChange={setPage} />
      </div>
    </div>
  );
}
