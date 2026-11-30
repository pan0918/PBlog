"use client";
import { Inbox, Sparkles } from 'lucide-react';
import '../../../admin.css';

import { memo, useCallback, useEffect, useRef, useState } from 'react';
import Image from 'next/image';
import { useParams } from 'next/navigation';
import { toBrowserSafeUrl } from '../../../../../lib/utils';
import { useAdminToast } from '../../../components/useAdminToast';
import ToastMessage from '../../../components/ToastMessage';

interface Album {
  id: string;
  title: string;
  slug: string;
}

interface Photo {
  id: string;
  image_url: string;
  thumbnail_url: string | null;
  title: string | null;
  description: string | null;
  sort_order: number;
}

interface PhotoDraft {
  title: string;
  description: string;
  sort_order: number;
}

interface PhotoCaption {
  title: string;
  description: string;
}

/** Two at a time keeps a batch quick without flooding DeepSeek. */
const CAPTION_CONCURRENCY = 2;

async function requestCaption(photoId: string, signal?: AbortSignal): Promise<PhotoCaption> {
  const response = await fetch('/api/admin/ai/photo-caption', {
    method: 'POST',
    signal,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ photoId }),
  });
  const data = await response.json();
  if (!data.ok) throw new Error(data.message || 'AI 配文失败');
  return data.data as PhotoCaption;
}

interface PhotoCardProps {
  photo: Photo;
  index: number;
  isEditing: boolean;
  isSaving: boolean;
  isCaptioning: boolean;
  /** An AI caption to put into the edit form for review. */
  suggestion?: PhotoCaption;
  onAiCaption: (photoId: string) => void;
  onStartEdit: (photoId: string) => void;
  onCancelEdit: () => void;
  onSave: (photoId: string, draft: PhotoDraft) => Promise<void>;
  onDelete: (photoId: string) => Promise<void>;
}

const PhotoCard = memo(function PhotoCard({
  photo,
  index,
  isEditing,
  isSaving,
  isCaptioning,
  suggestion,
  onAiCaption,
  onStartEdit,
  onCancelEdit,
  onSave,
  onDelete,
}: PhotoCardProps) {
  const [draft, setDraft] = useState<PhotoDraft>({
    title: photo.title || '',
    description: photo.description || '',
    sort_order: photo.sort_order,
  });

  useEffect(() => {
    if (!suggestion) return;
    setDraft(current => ({ ...current, title: suggestion.title, description: suggestion.description, sort_order: photo.sort_order }));
  }, [suggestion, photo.sort_order]);

  const beginEdit = () => {
    setDraft({
      title: photo.title || '',
      description: photo.description || '',
      sort_order: photo.sort_order,
    });
    onStartEdit(photo.id);
  };

  return (
    <div
      className="admin-card"
      style={{
        padding: 0,
        overflow: 'hidden',
        contentVisibility: 'auto',
        containIntrinsicSize: '360px',
      }}
    >
      <div style={{ aspectRatio: '4/3', background: 'var(--admin-bg-muted)', overflow: 'hidden', position: 'relative' }}>
        <Image
          src={toBrowserSafeUrl(photo.thumbnail_url || photo.image_url)}
          alt={photo.title || ''}
          fill
          sizes="(max-width: 768px) 100vw, (max-width: 1200px) 33vw, 280px"
          quality={75}
          unoptimized
          loading={index < 4 ? 'eager' : 'lazy'}
          decoding="async"
          style={{ objectFit: 'cover' }}
        />
      </div>

      {isEditing ? (
        <div style={{ padding: 12 }}>
          <div className="admin-form-group" style={{ marginBottom: 8 }}>
            <label className="admin-form-label" style={{ fontSize: 12 }}>标题</label>
            <input
              type="text"
              value={draft.title}
              onChange={(event) => setDraft(current => ({ ...current, title: event.target.value }))}
              className="admin-input"
              style={{ height: 32, fontSize: 13 }}
            />
          </div>
          <div className="admin-form-group" style={{ marginBottom: 8 }}>
            <label className="admin-form-label" style={{ fontSize: 12 }}>描述</label>
            <input
              type="text"
              value={draft.description}
              onChange={(event) => setDraft(current => ({ ...current, description: event.target.value }))}
              className="admin-input"
              style={{ height: 32, fontSize: 13 }}
            />
          </div>
          <div className="admin-form-group" style={{ marginBottom: 8 }}>
            <label className="admin-form-label" style={{ fontSize: 12 }}>排序</label>
            <input
              type="number"
              value={draft.sort_order}
              onChange={(event) => setDraft(current => ({
                ...current,
                sort_order: Number.parseInt(event.target.value, 10) || 0,
              }))}
              className="admin-input"
              style={{ height: 32, fontSize: 13 }}
            />
          </div>
          <button
            type="button"
            onClick={() => onAiCaption(photo.id)}
            disabled={isCaptioning}
            className="admin-btn-text"
            style={{ fontSize: 12, padding: '0 0 8px' }}
          >
            {!isCaptioning && <Sparkles aria-hidden="true" style={{ width: 12, height: 12 }} />}
            {isCaptioning ? 'AI 配文中…' : 'AI 重新配文'}
          </button>
          <div style={{ display: 'flex', gap: 6 }}>
            <button onClick={onCancelEdit} className="admin-btn admin-btn-default admin-btn-sm" style={{ flex: 1 }}>
              取消
            </button>
            <button
              onClick={() => onSave(photo.id, draft)}
              disabled={isSaving}
              className="admin-btn admin-btn-primary admin-btn-sm"
              style={{ flex: 1 }}
            >
              {isSaving ? '保存中...' : '保存'}
            </button>
          </div>
        </div>
      ) : (
        <div style={{ padding: 12 }}>
          <p style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {photo.title || '(无标题)'}
          </p>
          <p style={{ fontSize: 12, color: 'var(--admin-text-muted)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {photo.description || '(无描述)'}
          </p>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 8 }}>
            <span style={{ fontSize: 12, color: 'var(--admin-text-muted)' }}>排序: {photo.sort_order}</span>
            <div style={{ display: 'flex', gap: 4 }}>
              <button onClick={() => onAiCaption(photo.id)} disabled={isCaptioning} className="admin-btn-text" style={{ fontSize: 12, padding: '0 6px' }}>
                {isCaptioning ? '配文中…' : 'AI 配文'}
              </button>
              <button onClick={beginEdit} className="admin-btn-text" style={{ fontSize: 12, padding: '0 6px' }}>编辑</button>
              <button onClick={() => onDelete(photo.id)} className="admin-btn-text danger" style={{ fontSize: 12, padding: '0 6px' }}>删除</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});

export default function AlbumPhotosPage() {
  const params = useParams();
  const albumId = params.id as string;
  const [album, setAlbum] = useState<Album | null>(null);
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [loading, setLoading] = useState(true);
  const { toast, showToast } = useAdminToast();
  const [showAdd, setShowAdd] = useState(false);
  const [addLoading, setAddLoading] = useState(false);
  const [form, setForm] = useState({ image_url: '', title: '', description: '', sort_order: 0 });
  const [editingId, setEditingId] = useState<string | null>(null);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [captioningId, setCaptioningId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, PhotoCaption>>({});
  const [batch, setBatch] = useState<{ done: number; total: number } | null>(null);
  const batchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => () => batchAbortRef.current?.abort(), []);

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    async function fetchData() {
      try {
        const [albumRes, photosRes] = await Promise.all([
          fetch(`/api/admin/albums/${albumId}`, { signal: controller.signal }),
          fetch(`/api/admin/albums/${albumId}/photos`, { signal: controller.signal }),
        ]);
        const [albumData, photosData] = await Promise.all([
          albumRes.json(),
          photosRes.json(),
        ]);
        if (cancelled) return;
        if (albumData.ok) setAlbum(albumData.data);
        if (photosData.ok) setPhotos(photosData.data || []);
      } catch {
        if (cancelled || controller.signal.aborted) return;
        if (!cancelled) showToast('error', '加载数据失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchData();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [albumId, showToast]);

  const handleAdd = async (event: React.FormEvent) => {
    event.preventDefault();
    setAddLoading(true);
    try {
      const response = await fetch(`/api/admin/albums/${albumId}/photos`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(form),
      });
      const data = await response.json();
      if (data.ok) {
        setPhotos(current => [...current, data.data]);
        showToast('success', '照片添加成功');
        setForm({ image_url: '', title: '', description: '', sort_order: 0 });
        setShowAdd(false);
      } else {
        showToast('error', data.message || '添加失败');
      }
    } catch {
      showToast('error', '添加失败');
    } finally {
      setAddLoading(false);
    }
  };

  const handleSaveEdit = useCallback(async (photoId: string, draft: PhotoDraft) => {
    setSavingId(photoId);
    try {
      const response = await fetch(`/api/admin/photos/${photoId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      const data = await response.json();
      if (data.ok) {
        setPhotos(current => current.map(photo => photo.id === photoId ? data.data : photo));
        setEditingId(null);
        showToast('success', '照片已更新');
      } else {
        showToast('error', data.message || '更新失败');
      }
    } catch {
      showToast('error', '更新失败');
    } finally {
      setSavingId(null);
    }
  }, [showToast]);

  const handleDelete = useCallback(async (photoId: string) => {
    if (!window.confirm('确定要删除这张照片吗？')) return;
    try {
      const response = await fetch(`/api/admin/photos/${photoId}`, { method: 'DELETE' });
      const data = await response.json();
      if (data.ok) {
        setPhotos(current => current.filter(photo => photo.id !== photoId));
        setEditingId(current => current === photoId ? null : current);
        showToast('success', '照片已删除');
      } else {
        showToast('error', data.message || '删除失败');
      }
    } catch {
      showToast('error', '删除失败');
    }
  }, [showToast]);

  // One photo: the caption goes into the edit form, and nothing is saved until the author clicks 保存.
  const handleAiCaption = useCallback(async (photoId: string) => {
    setCaptioningId(photoId);
    try {
      const caption = await requestCaption(photoId);
      setSuggestions(current => ({ ...current, [photoId]: caption }));
      setEditingId(photoId);
      showToast('success', 'AI 配好了，看看合不合适再保存');
    } catch (err) {
      showToast('error', err instanceof Error ? err.message : 'AI 配文失败');
    } finally {
      setCaptioningId(current => current === photoId ? null : current);
    }
  }, [showToast]);

  // Every photo without any text: captions are saved straight away, and photos
  // that already have a title or description are left alone.
  const handleBatchCaption = async () => {
    const targets = photos.filter(photo => !photo.title?.trim() && !photo.description?.trim());
    if (targets.length === 0) {
      showToast('success', '每张照片都已经有标题或描述了');
      return;
    }
    if (!window.confirm(`给 ${targets.length} 张还没有标题和描述的照片配文？配好会直接保存，已有文字的照片不会动。`)) return;

    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatch({ done: 0, total: targets.length });
    let next = 0;
    let failed = 0;
    const worker = async () => {
      while (next < targets.length && !controller.signal.aborted) {
        const photo = targets[next++];
        try {
          const caption = await requestCaption(photo.id, controller.signal);
          const response = await fetch(`/api/admin/photos/${photo.id}`, {
            method: 'PUT',
            signal: controller.signal,
            headers: { 'Content-Type': 'application/json' },
            // sort_order goes along because the update schema would otherwise reset it to its default.
            body: JSON.stringify({ title: caption.title, description: caption.description, sort_order: photo.sort_order }),
          });
          const data = await response.json();
          if (!data.ok) throw new Error(data.message);
          setPhotos(current => current.map(item => item.id === photo.id ? data.data : item));
        } catch {
          if (!controller.signal.aborted) failed += 1;
        }
        if (!controller.signal.aborted) setBatch(current => current && { ...current, done: current.done + 1 });
      }
    };
    await Promise.all(Array.from({ length: CAPTION_CONCURRENCY }, worker));

    if (batchAbortRef.current === controller) batchAbortRef.current = null;
    setBatch(null);
    if (controller.signal.aborted) {
      showToast('success', '已停止批量配文，已经配好的照片保留了');
    } else if (failed > 0) {
      showToast('error', `有 ${failed} 张没配成功，可以再点一次「AI 批量配文」重试`);
    } else {
      showToast('success', `${targets.length} 张照片都配好了`);
    }
  };

  const handleStartEdit = useCallback((photoId: string) => setEditingId(photoId), []);
  const handleCancelEdit = useCallback(() => setEditingId(null), []);

  if (loading) {
    return <div className="admin-loading"><div className="admin-spinner" /> 加载中...</div>;
  }

  return (
    <div>
      <ToastMessage toast={toast} />

      <div className="admin-page-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h1>照片管理</h1>
          {album && <p>相册: {album.title}</p>}
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {batch ? (
            <button onClick={() => batchAbortRef.current?.abort()} className="admin-btn admin-btn-default">
              配文中 {batch.done}/{batch.total} · 停止
            </button>
          ) : (
            <button onClick={handleBatchCaption} disabled={photos.length === 0} className="admin-btn admin-btn-default" title="只给还没有标题和描述的照片配文">
              <Sparkles aria-hidden="true" />AI 批量配文
            </button>
          )}
          <button onClick={() => setShowAdd(current => !current)} className="admin-btn admin-btn-primary">
            {showAdd ? '取消' : '添加照片'}
          </button>
        </div>
      </div>

      {showAdd && (
        <div className="admin-card" style={{ marginBottom: 16 }}>
          <div className="admin-card-header"><h4>添加照片</h4></div>
          <form onSubmit={handleAdd}>
            <div className="admin-form-group">
              <label className="admin-form-label">图片 URL</label>
              <input type="url" value={form.image_url} onChange={(event) => setForm(current => ({ ...current, image_url: event.target.value }))} placeholder="https://..." className="admin-input" required />
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 16 }}>
              <div className="admin-form-group">
                <label className="admin-form-label">标题</label>
                <input type="text" value={form.title} onChange={(event) => setForm(current => ({ ...current, title: event.target.value }))} className="admin-input" />
              </div>
              <div className="admin-form-group">
                <label className="admin-form-label">描述</label>
                <input type="text" value={form.description} onChange={(event) => setForm(current => ({ ...current, description: event.target.value }))} className="admin-input" />
              </div>
              <div className="admin-form-group">
                <label className="admin-form-label">排序</label>
                <input type="number" value={form.sort_order} onChange={(event) => setForm(current => ({ ...current, sort_order: Number.parseInt(event.target.value, 10) || 0 }))} className="admin-input" />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
              <button type="button" onClick={() => setShowAdd(false)} className="admin-btn admin-btn-default">取消</button>
              <button type="submit" disabled={addLoading} className="admin-btn admin-btn-primary">{addLoading ? '添加中...' : '添加'}</button>
            </div>
          </form>
        </div>
      )}

      {photos.length === 0 ? (
        <div className="admin-card">
          <div className="admin-empty"><Inbox className="icon" aria-hidden="true" /><p>暂无照片，点击上方按钮添加</p></div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 16 }}>
          {photos.map((photo, index) => (
            <PhotoCard
              key={photo.id}
              photo={photo}
              index={index}
              isEditing={editingId === photo.id}
              isSaving={savingId === photo.id}
              isCaptioning={captioningId === photo.id}
              suggestion={suggestions[photo.id]}
              onAiCaption={handleAiCaption}
              onStartEdit={handleStartEdit}
              onCancelEdit={handleCancelEdit}
              onSave={handleSaveEdit}
              onDelete={handleDelete}
            />
          ))}
        </div>
      )}
    </div>
  );
}
