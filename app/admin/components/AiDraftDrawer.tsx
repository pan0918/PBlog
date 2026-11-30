"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import AdminDrawer from './AdminDrawer';
import { DRAFT_FAILED_MARKER, MAX_INSTRUCTION_LENGTH, MAX_MATERIAL_LENGTH, splitDraft } from '../../../lib/ai/drafting';

interface AiDraftDrawerProps {
  open: boolean;
  onClose: () => void;
  /** The title already typed in the editor, which the draft keeps. */
  currentTitle: string;
  hasContent: boolean;
  onApply: (draft: { title: string; body: string; mode: 'replace' | 'append' }) => void;
}

type Status = 'idle' | 'running' | 'done' | 'error';

export default function AiDraftDrawer({ open, onClose, currentTitle, hasContent, onApply }: AiDraftDrawerProps) {
  const [material, setMaterial] = useState('');
  const [instruction, setInstruction] = useState('');
  const [output, setOutput] = useState('');
  const [status, setStatus] = useState<Status>('idle');
  const [message, setMessage] = useState('');
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const close = useCallback(() => {
    abortRef.current?.abort();
    onClose();
  }, [onClose]);

  const generate = useCallback(async () => {
    if (!material.trim() || status === 'running') return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setOutput('');
    setMessage('');
    setStatus('running');

    let text = '';
    try {
      const res = await fetch('/api/admin/ai/draft', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ material, instruction, title: currentTitle }),
      });
      if (res.headers.get('content-type')?.includes('application/json')) {
        const data = await res.json();
        setMessage(data.message || 'AI 起草失败');
        setStatus('error');
        return;
      }
      if (!res.body) throw new Error('empty body');
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        text += decoder.decode(value, { stream: true });
        const failedAt = text.indexOf(DRAFT_FAILED_MARKER);
        if (failedAt !== -1) {
          // The server hit an error part-way; handled like a dropped connection below.
          text = text.slice(0, failedAt);
          setOutput(text);
          throw new Error('draft stream failed');
        }
        setOutput(text);
      }
      text += decoder.decode();
      setOutput(text);
      setStatus(text.trim() ? 'done' : 'error');
      if (!text.trim()) setMessage('AI 没有返回内容，请再试一次');
    } catch {
      if (controller.signal.aborted) {
        // Closed mid-generation: don't leave the button stuck on 起草中.
        setStatus(text.trim() ? 'done' : 'idle');
        if (text.trim()) setMessage('已停止生成，草稿可能不完整');
        return;
      }
      // Keep whatever arrived; the author can still use or regenerate it.
      setStatus(text.trim() ? 'done' : 'error');
      setMessage(text.trim() ? '连接中断了，草稿可能不完整' : 'AI 起草失败，请稍后再试');
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [currentTitle, instruction, material, status]);

  const draft = splitDraft(output);
  const apply = (mode: 'replace' | 'append') => {
    if (mode === 'replace' && hasContent && !confirm('用草稿替换现在的正文吗？替换后可以在编辑器里撤销（Ctrl/Cmd + Z）。')) return;
    onApply({ title: draft.title, body: draft.body, mode });
    close();
  };

  return (
    <AdminDrawer
      open={open}
      title="从素材起草"
      onClose={close}
      width={640}
      footer={status === 'done' ? (
        <>
          <button type="button" onClick={generate} className="admin-btn admin-btn-default">重新生成</button>
          <button type="button" onClick={() => apply('append')} className="admin-btn admin-btn-default">追加到正文末尾</button>
          <button type="button" onClick={() => apply('replace')} className="admin-btn admin-btn-primary">用草稿替换正文</button>
        </>
      ) : (
        <button type="button" onClick={generate} disabled={!material.trim() || status === 'running'} className="admin-btn admin-btn-primary">
          {status === 'running' ? '起草中...' : '生成草稿'}
        </button>
      )}
    >
      <p style={{ margin: '0 0 14px', fontSize: 12, lineHeight: 1.7, color: 'var(--admin-text-secondary)' }}>
        把笔记、要点、聊天记录、论文摘录之类的素材贴进来，AI 会整理成一篇 Markdown 初稿。它只用素材里有的内容，缺的地方会标成「【待补充：…】」留给你写。
      </p>

      <div className="admin-form-group">
        <label className="admin-form-label" style={{ display: 'flex', justifyContent: 'space-between' }}>
          <span>素材</span>
          <span style={{ fontSize: 12, fontWeight: 400, color: 'var(--admin-text-muted)' }}>{material.length} / {MAX_MATERIAL_LENGTH}</span>
        </label>
        <textarea
          value={material}
          onChange={(event) => setMaterial(event.target.value)}
          maxLength={MAX_MATERIAL_LENGTH}
          rows={10}
          placeholder="贴上你的素材..."
          className="admin-input"
          style={{ resize: 'vertical', lineHeight: 1.6 }}
        />
      </div>

      <div className="admin-form-group">
        <label className="admin-form-label">想写成什么样（可选）</label>
        <input
          type="text"
          value={instruction}
          onChange={(event) => setInstruction(event.target.value)}
          maxLength={MAX_INSTRUCTION_LENGTH}
          placeholder="例如：写成论文阅读笔记，重点讲方法部分"
          className="admin-input"
        />
      </div>

      {message && (
        <p style={{ margin: '0 0 12px', fontSize: 13, color: status === 'error' ? 'var(--admin-danger)' : 'var(--admin-warning)' }}>{message}</p>
      )}

      {(output || status === 'running') && (
        <div>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 6 }}>
            <span className="admin-form-label" style={{ marginBottom: 0 }}>草稿预览</span>
            <span style={{ fontSize: 12, color: 'var(--admin-text-muted)' }}>{status === 'running' ? '生成中…' : `${draft.body.length} 字`}</span>
          </div>
          {draft.title && (
            <p style={{ margin: '0 0 6px', fontSize: 13, color: 'var(--admin-text-secondary)' }}>
              建议标题：<strong style={{ color: 'var(--admin-text-primary)' }}>{draft.title}</strong>
              {!currentTitle.trim() && '（标题还空着，用草稿时会自动填上）'}
            </p>
          )}
          <pre style={{
            margin: 0, padding: 14, maxHeight: 420, overflowY: 'auto',
            whiteSpace: 'pre-wrap', wordBreak: 'break-word',
            fontFamily: 'inherit', fontSize: 13, lineHeight: 1.75,
            color: 'var(--admin-text-primary)', background: 'var(--admin-bg)',
            border: '1px solid var(--admin-border)', borderRadius: 'var(--admin-radius)',
          }}>
            {draft.body || '…'}
          </pre>
        </div>
      )}
    </AdminDrawer>
  );
}
