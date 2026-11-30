"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { FileSearch, LoaderCircle, PenLine, Sparkles } from 'lucide-react';
import VditorEditor, { type VditorEditorHandle } from './VditorEditor';
import { generateSlug } from '../../../lib/admin/slug';
import AiDraftDrawer from './AiDraftDrawer';
import AiProofreadDrawer from './AiProofreadDrawer';
import { useAdminToast } from './useAdminToast';
import ToastMessage from './ToastMessage';

export interface PostEditorCategory {
  id: string;
  name: string;
  slug: string;
}

export interface PostEditorTag {
  id: string;
  name: string;
  slug: string;
}

export interface PostEditorForm {
  title: string;
  slug: string;
  summary: string;
  cover_url: string;
  category_id: string;
  status: 'draft' | 'published';
  is_pinned: number;
  content: string;
}

interface PostEditorWorkspaceProps {
  mode: 'create' | 'edit';
  initialForm: PostEditorForm;
  categories: PostEditorCategory[];
  initialTags: PostEditorTag[];
  initialSelectedTagIds?: string[];
  submitUrl: string;
  submitMethod: 'POST' | 'PUT';
  submitLabel: string;
  loadingLabel: string;
  successMessage: string;
  failureMessage: string;
  cacheId: string;
  autoSlug?: boolean;
}

function getWritingStats(content: string) {
  const wordCount = content.replace(/\s/g, '').length;
  const charCount = content.length;
  const headingCount = (content.match(/^#{1,6}\s/gm) || []).length;
  const imageCount = (content.match(/!\[[^\]]*]\([^)]+\)/g) || []).length;
  const linkCount = (content.match(/(^|[^!])\[[^\]]+]\([^)]+\)/g) || []).length;
  const paragraphCount = content.split(/\n\n+/).filter((paragraph) => paragraph.trim()).length;

  return { wordCount, charCount, headingCount, imageCount, linkCount, paragraphCount };
}

export default function PostEditorWorkspace({
  mode,
  initialForm,
  categories,
  initialTags,
  initialSelectedTagIds = [],
  submitUrl,
  submitMethod,
  submitLabel,
  loadingLabel,
  successMessage,
  failureMessage,
  cacheId,
  autoSlug = mode === 'create',
}: PostEditorWorkspaceProps) {
  const router = useRouter();
  const editorRef = useRef<VditorEditorHandle>(null);
  const [form, setForm] = useState<PostEditorForm>(initialForm);
  const [tags, setTags] = useState<PostEditorTag[]>(initialTags);
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>(initialSelectedTagIds);
  const [newTagName, setNewTagName] = useState('');
  const [newTagSlug, setNewTagSlug] = useState('');
  const [showTagInput, setShowTagInput] = useState(false);
  const [loading, setLoading] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [proofreadOpen, setProofreadOpen] = useState(false);
  // AI-suggested tag names that don't exist yet; created only when clicked.
  const [suggestedTags, setSuggestedTags] = useState<string[]>([]);
  const { toast, showToast } = useAdminToast();
  const [isDirty, setIsDirty] = useState(false);
  // The body came from this browser's unsaved draft rather than the saved post.
  const [draftRestored, setDraftRestored] = useState(false);

  const updateForm = useCallback((patch: Partial<PostEditorForm>) => {
    setForm((current) => ({ ...current, ...patch }));
    setIsDirty(true);
  }, []);

  const handleTitleChange = useCallback((value: string) => {
    setForm((current) => {
      const previousAutoSlug = generateSlug(current.title);
      const nextAutoSlug = generateSlug(value);
      return {
        ...current,
        title: value,
        slug: autoSlug && (current.slug === '' || current.slug === previousAutoSlug)
          ? nextAutoSlug
          : current.slug,
      };
    });
    setIsDirty(true);
  }, [autoSlug]);

  useEffect(() => {
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      if (!isDirty) return;
      event.preventDefault();
      event.returnValue = '';
    };

    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  // Links inside the app don't unload the page, so beforeunload never asks;
  // check them before the router takes over (capture runs ahead of <Link>).
  useEffect(() => {
    if (!isDirty) return;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === '_blank' || link.origin !== window.location.origin) return;
      if (link.pathname === window.location.pathname) return;
      if (window.confirm('还有没保存的修改，离开后会丢失。确定离开吗？')) return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener('click', onClick, true);
    return () => window.removeEventListener('click', onClick, true);
  }, [isDirty]);

  const handleDraftRestored = useCallback((draft: string) => {
    updateForm({ content: draft });
    setDraftRestored(true);
  }, [updateForm]);

  const discardRestoredDraft = useCallback(() => {
    editorRef.current?.setContent(initialForm.content);
    editorRef.current?.clearCache();
    setForm((current) => ({ ...current, content: initialForm.content }));
    setDraftRestored(false);
    setIsDirty(false);
  }, [initialForm.content]);

  const selectedTags = useMemo(
    () => tags.filter((tag) => selectedTagIds.includes(tag.id)),
    [tags, selectedTagIds],
  );

  const availableTags = useMemo(
    () => tags.filter((tag) => !selectedTagIds.includes(tag.id)),
    [tags, selectedTagIds],
  );

  const stats = useMemo(() => getWritingStats(form.content), [form.content]);

  const toggleTag = useCallback((id: string) => {
    setSelectedTagIds((current) => current.includes(id) ? current.filter((tagId) => tagId !== id) : [...current, id]);
    setIsDirty(true);
  }, []);

  // The slug follows the name until it is edited by hand.
  const handleNewTagNameChange = useCallback((value: string) => {
    setNewTagSlug((current) => (!current || current === generateSlug(newTagName) ? generateSlug(value) : current));
    setNewTagName(value);
  }, [newTagName]);

  /** Creates a tag and selects it. Returns whether it succeeded. */
  const createTag = useCallback(async (name: string, slug: string) => {
    try {
      const res = await fetch('/api/admin/tags', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, slug }),
      });
      const data = await res.json();
      if (data.ok) {
        setTags((current) => [...current, data.data]);
        setSelectedTagIds((current) => [...current, data.data.id]);
        setIsDirty(true);
        showToast('success', '标签已创建');
        return true;
      }
      showToast('error', data.message || '创建标签失败');
    } catch {
      showToast('error', '创建标签失败');
    }
    return false;
  }, [showToast]);

  const handleAddTag = useCallback(async () => {
    const name = newTagName.trim();
    const slug = newTagSlug.trim();
    if (!name || !slug) return;

    if (await createTag(name, slug)) {
      setNewTagName('');
      setNewTagSlug('');
      setShowTagInput(false);
    }
  }, [createTag, newTagName, newTagSlug]);

  const handleCreateSuggestedTag = useCallback(async (name: string) => {
    // Names like "C++" leave nothing after slugging; fall back to a unique slug.
    if (await createTag(name, generateSlug(name) || `tag-${Date.now().toString(36)}`)) {
      setSuggestedTags((current) => current.filter((tag) => tag !== name));
    }
  }, [createTag]);

  const handleGenerateMeta = useCallback(async () => {
    if (aiLoading) return;
    const content = editorRef.current?.getContent() || form.content;
    if (!content.trim()) {
      showToast('error', '正文为空，先写点内容再生成');
      return;
    }
    if (form.summary.trim() && !confirm('已经有摘要了，要用 AI 生成的内容替换吗？')) return;

    setAiLoading(true);
    try {
      const res = await fetch('/api/admin/ai/post-meta', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title: form.title, content }),
      });
      const data = await res.json();
      if (!data.ok) {
        showToast('error', data.message || 'AI 生成失败');
        return;
      }

      const { summary, summaryLength, tags: names } = data.data as { summary: string; summaryLength: number; tags: string[] };
      updateForm({ summary });
      const byName = new Map(tags.map((tag) => [tag.name.toLowerCase(), tag.id]));
      const matchedIds = names.flatMap((name) => byName.get(name.toLowerCase()) ?? []);
      setSelectedTagIds((current) => [...new Set([...current, ...matchedIds])]);
      setSuggestedTags(names.filter((name) => !byName.has(name.toLowerCase())));
      showToast('success', `已生成摘要（${summaryLength} 字）和标签，记得检查一下再保存`);
    } catch {
      showToast('error', 'AI 生成失败');
    } finally {
      setAiLoading(false);
    }
  }, [aiLoading, form.content, form.summary, form.title, showToast, tags, updateForm]);

  const getEditorContent = useCallback(() => editorRef.current?.getContent() ?? '', []);

  /** Replaces the whole article, keeping the editor and the form in step. */
  const applyContent = useCallback((content: string) => {
    editorRef.current?.setContent(content);
    updateForm({ content });
  }, [updateForm]);

  const handleApplyDraft = useCallback(({ title, body, mode }: { title: string; body: string; mode: 'replace' | 'append' }) => {
    const current = editorRef.current?.getContent() || form.content;
    applyContent(mode === 'append' && current.trim() ? `${current.trimEnd()}\n\n${body}` : body);
    if (title && !form.title.trim()) handleTitleChange(title);
    showToast('success', '草稿已放进编辑器，记得把「待补充」的地方补上');
  }, [applyContent, form.content, form.title, handleTitleChange, showToast]);

  const handleSubmit = useCallback(async () => {
    if (loading) return;
    if (editorRef.current?.isUploading()) {
      showToast('error', '图片还在上传，请稍后保存');
      return;
    }

    const content = editorRef.current?.getContent() || form.content;
    setLoading(true);

    try {
      const res = await fetch(submitUrl, {
        method: submitMethod,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...form,
          content,
          category_id: form.category_id || null,
          tag_ids: selectedTagIds,
        }),
      });
      const data = await res.json();

      if (data.ok) {
        editorRef.current?.clearCache();
        setForm((current) => ({ ...current, content }));
        setIsDirty(false);
        setDraftRestored(false);
        showToast('success', successMessage);
        if (mode === 'create' && data.data?.id) {
          router.replace(`/admin/posts/${data.data.id}/edit`);
        }
      } else {
        showToast('error', data.message || failureMessage);
      }
    } catch {
      showToast('error', failureMessage);
    } finally {
      setLoading(false);
    }
  }, [failureMessage, form, loading, mode, router, selectedTagIds, showToast, submitMethod, submitUrl, successMessage]);

  return (
    <div style={{ maxWidth: 1240, margin: '0 auto' }}>
      <ToastMessage toast={toast} />

      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 16 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: 'var(--admin-text-primary)' }}>
            {mode === 'create' ? '写新文章' : '编辑文章'}
          </h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--admin-text-secondary)' }}>
            支持拖拽/粘贴图片、实时草稿缓存、全屏写作和快捷保存。
          </p>
        </div>
        <Link href="/admin/posts" className="admin-btn admin-btn-default">
          返回文章列表
        </Link>
      </div>

      <div className="admin-card" style={{ marginBottom: 16 }}>
        <div className="admin-stack-mobile" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>
          <div className="admin-form-group" style={{ marginBottom: 0 }}>
            <label className="admin-form-label">封面图 URL</label>
            <input
              type="text"
              value={form.cover_url}
              onChange={(event) => updateForm({ cover_url: event.target.value })}
              placeholder="https://...（完整图片地址）"
              className="admin-input"
            />
          </div>

          <div className="admin-form-group" style={{ marginBottom: 0 }}>
            <label className="admin-form-label">标签</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', minHeight: 36 }}>
              {selectedTags.map((tag) => (
                <span key={tag.id} className="admin-chip">
                  {tag.name}
                  <button type="button" onClick={() => toggleTag(tag.id)} aria-label={`移除标签 ${tag.name}`}>×</button>
                </span>
              ))}

              {showTagInput ? (
                <div style={{ display: 'flex', gap: 4, alignItems: 'center' }}>
                  <input type="text" value={newTagName} onChange={(event) => handleNewTagNameChange(event.target.value)} placeholder="名称" className="admin-input" style={{ width: 88, height: 28, fontSize: 12 }} />
                  <input type="text" value={newTagSlug} onChange={(event) => setNewTagSlug(event.target.value)} placeholder="slug" className="admin-input" style={{ width: 96, height: 28, fontSize: 12 }} />
                  <button type="button" onClick={handleAddTag} className="admin-btn admin-btn-primary admin-btn-sm" style={{ height: 28, fontSize: 12 }}>确定</button>
                  <button type="button" onClick={() => setShowTagInput(false)} className="admin-btn admin-btn-default admin-btn-sm" style={{ height: 28, fontSize: 12 }}>取消</button>
                </div>
              ) : (
                <button type="button" onClick={() => setShowTagInput(true)} className="admin-chip admin-chip-dashed">
                  + 添加标签
                </button>
              )}

              {suggestedTags.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 4, marginTop: 4, width: '100%' }}>
                  <span style={{ fontSize: 12, color: 'var(--admin-text-secondary)' }}>AI 建议新建：</span>
                  {suggestedTags.map((name) => (
                    <button key={name} type="button" onClick={() => handleCreateSuggestedTag(name)} className="admin-chip admin-chip-suggest">
                      + {name}
                    </button>
                  ))}
                  <button type="button" onClick={() => setSuggestedTags([])} className="admin-btn-text" style={{ height: 24, fontSize: 12 }}>
                    忽略
                  </button>
                </div>
              )}

              {!showTagInput && availableTags.length > 0 && (
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginTop: 4, width: '100%' }}>
                  {availableTags.map((tag) => (
                    <button key={tag.id} type="button" onClick={() => toggleTag(tag.id)} className="admin-chip admin-chip-outline">
                      + {tag.name}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="admin-card" style={{ marginBottom: 16, padding: '16px 24px' }}>
        <div className="admin-stack-mobile" style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
          <div className="admin-form-group" style={{ marginBottom: 0 }}>
            <label className="admin-form-label">标题</label>
            <input
              type="text"
              value={form.title}
              onChange={(event) => handleTitleChange(event.target.value)}
              placeholder="文章标题"
              className="admin-input"
              required
              style={{ fontSize: 18, height: 44, fontWeight: 600 }}
            />
          </div>
          <div className="admin-form-group" style={{ marginBottom: 0 }}>
            <label className="admin-form-label">Slug</label>
            <input
              type="text"
              value={form.slug}
              onChange={(event) => updateForm({ slug: event.target.value })}
              placeholder="article-slug"
              className="admin-input"
              required
              style={{ height: 44 }}
            />
          </div>
        </div>
      </div>

      <div className="admin-card" style={{ marginBottom: 16, padding: '16px 24px' }}>
        <div className="admin-form-group" style={{ marginBottom: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
            <label className="admin-form-label">摘要</label>
            <button
              type="button"
              onClick={handleGenerateMeta}
              disabled={aiLoading}
              className="admin-btn admin-btn-default admin-btn-sm"
              style={{ height: 26, fontSize: 12, marginBottom: 8 }}
              title="根据正文生成摘要（同时用作搜索引擎描述）和标签"
            >
              {aiLoading ? <LoaderCircle className="admin-spin" aria-hidden="true" /> : <Sparkles aria-hidden="true" />}
              {aiLoading ? 'AI 生成中…' : 'AI 生成摘要和标签'}
            </button>
          </div>
          <textarea
            value={form.summary}
            onChange={(event) => updateForm({ summary: event.target.value })}
            placeholder="文章摘要..."
            rows={2}
            className="admin-input"
          />
        </div>
      </div>

      <div className="admin-stack-mobile" style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1fr) 268px', gap: 16, alignItems: 'start', marginBottom: 20 }}>
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {draftRestored && (
            <div className="admin-alert admin-alert-warning" role="status" style={{ marginBottom: 12, alignItems: 'center', justifyContent: 'space-between' }}>
              <span>编辑器里是这台电脑上次没保存的正文，和已保存的版本不同。</span>
              <button type="button" className="admin-btn-text" onClick={discardRestoredDraft}>用回已保存的版本</button>
            </div>
          )}
          <VditorEditor
            ref={editorRef}
            value={form.content}
            cacheId={cacheId}
            uploadUrl="/api/admin/uploads"
            onChange={(content) => updateForm({ content })}
            onSaveShortcut={handleSubmit}
            onDraftRestored={handleDraftRestored}
          />
          <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 16 }}>
            <button type="button" onClick={handleSubmit} disabled={loading} className="admin-btn admin-btn-primary" style={{ height: 48, padding: '0 48px', fontSize: 15, fontWeight: 600, borderRadius: 10 }}>
              {loading ? loadingLabel : submitLabel}
            </button>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, position: 'sticky', top: 80 }}>
          <div className="admin-card" style={{ padding: 16 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 12 }}>发布设置</h4>
            <div className="admin-form-group" style={{ marginBottom: 10 }}>
              <label className="admin-form-label" style={{ fontSize: 12 }}>分类</label>
              <select value={form.category_id} onChange={(event) => updateForm({ category_id: event.target.value })} className="admin-input" style={{ height: 32, fontSize: 13 }}>
                <option value="">未分类</option>
                {categories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
            </div>

            <div className="admin-form-group" style={{ marginBottom: 10 }}>
              <label className="admin-form-label" style={{ fontSize: 12 }}>状态</label>
              <div style={{ display: 'flex', gap: 6 }}>
                <button type="button" onClick={() => updateForm({ status: 'draft' })} className={`admin-btn admin-btn-sm ${form.status === 'draft' ? 'admin-btn-warning' : 'admin-btn-default'}`} style={{ flex: 1 }}>
                  草稿
                </button>
                <button type="button" onClick={() => updateForm({ status: 'published' })} className={`admin-btn admin-btn-sm ${form.status === 'published' ? 'admin-btn-success' : 'admin-btn-default'}`} style={{ flex: 1 }}>
                  发布
                </button>
              </div>
            </div>

            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 13, color: 'var(--admin-text-secondary)' }}>置顶文章</span>
              <input type="checkbox" checked={form.is_pinned === 1} onChange={() => updateForm({ is_pinned: form.is_pinned ? 0 : 1 })} style={{ width: 16, height: 16 }} />
            </div>
          </div>

          <div className="admin-card" style={{ padding: 16 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 10 }}>AI 写作助手</h4>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              <button type="button" onClick={() => setDraftOpen(true)} className="admin-btn admin-btn-default admin-btn-sm" style={{ justifyContent: 'flex-start' }}>
                <PenLine aria-hidden="true" />从素材起草
              </button>
              <button type="button" onClick={() => setProofreadOpen(true)} className="admin-btn admin-btn-default admin-btn-sm" style={{ justifyContent: 'flex-start' }}>
                <FileSearch aria-hidden="true" />AI 校对全文
              </button>
            </div>
            <p style={{ margin: '8px 0 0', fontSize: 12, lineHeight: 1.6, color: 'var(--admin-text-muted)' }}>
              起草只用你给的素材；校对只改确定的错字和病句，每条都要你点采纳。
            </p>
          </div>

          <div className="admin-card" style={{ padding: 16 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 10 }}>写作辅助</h4>
            <div style={{ fontSize: 12, color: 'var(--admin-text-secondary)', lineHeight: 1.65 }}>
              <p style={{ fontWeight: 600, marginBottom: 4 }}>已启用</p>
              <ul style={{ margin: 0, paddingLeft: 16 }}>
                <li>拖拽/粘贴图片自动上传</li>
                <li>本地草稿缓存，保存后自动清理</li>
                <li>Ctrl/Cmd + Enter 快速保存</li>
                <li>{isDirty ? '当前有未保存修改' : '当前内容已保存或未修改'}</li>
              </ul>
            </div>
          </div>

          <div className="admin-card" style={{ padding: 16 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 10 }}>快捷键</h4>
            <div style={{ fontSize: 12, color: 'var(--admin-text-secondary)', display: 'flex', flexDirection: 'column', gap: 6 }}>
              {[
                ['Ctrl/Cmd + Enter', '保存文章'],
                ['Ctrl/Cmd + B', '加粗'],
                ['Ctrl/Cmd + I', '斜体'],
                ['Ctrl/Cmd + K', '插入链接'],
                ['拖拽/粘贴', '上传图片'],
              ].map(([key, desc]) => (
                <div key={key} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <kbd className="admin-kbd">{key}</kbd>
                  <span>{desc}</span>
                </div>
              ))}
            </div>
          </div>

          <div className="admin-card" style={{ padding: 16 }}>
            <h4 style={{ fontSize: 14, fontWeight: 600, color: 'var(--admin-text-primary)', marginBottom: 10 }}>字数统计</h4>
            <div style={{ fontSize: 12, color: 'var(--admin-text-secondary)', display: 'flex', flexDirection: 'column', gap: 4 }}>
              {[
                ['字数（预估）', stats.wordCount],
                ['字符数', stats.charCount.toLocaleString()],
                ['段落数', stats.paragraphCount],
                ['标题数', stats.headingCount],
                ['图片数', stats.imageCount],
                ['链接数', stats.linkCount],
              ].map(([label, value]) => (
                <div key={label as string} style={{ display: 'flex', justifyContent: 'space-between' }}>
                  <span>{label}</span>
                  <span style={{ fontWeight: 600, color: 'var(--admin-text-primary)' }}>{value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
      <AiDraftDrawer
        open={draftOpen}
        onClose={() => setDraftOpen(false)}
        currentTitle={form.title}
        hasContent={Boolean(form.content.trim())}
        onApply={handleApplyDraft}
      />
      <AiProofreadDrawer
        open={proofreadOpen}
        onClose={() => setProofreadOpen(false)}
        getContent={getEditorContent}
        applyContent={applyContent}
      />
    </div>
  );
}
