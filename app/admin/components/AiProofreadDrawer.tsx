"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import AdminDrawer from './AdminDrawer';
import { applySuggestion, type ProofreadResult, type ProofreadSuggestion } from '../../../lib/ai/proofread';

interface AiProofreadDrawerProps {
  open: boolean;
  onClose: () => void;
  getContent: () => string;
  applyContent: (content: string) => void;
}

type ItemState = 'pending' | 'applied' | 'ignored' | 'missing';

const KIND_COLORS: Record<string, string> = {
  错别字: '#ff4d4f',
  语病: '#d48806',
  标点: '#5D87FF',
  用词: '#13a8a8',
  其他: '#7987a1',
};

export default function AiProofreadDrawer({ open, onClose, getContent, applyContent }: AiProofreadDrawerProps) {
  const [loading, setLoading] = useState(false);
  const [message, setMessage] = useState('');
  const [result, setResult] = useState<ProofreadResult | null>(null);
  const [states, setStates] = useState<Record<string, ItemState>>({});
  const abortRef = useRef<AbortController | null>(null);

  const run = useCallback(async () => {
    const content = getContent();
    abortRef.current?.abort();
    setResult(null);
    setStates({});
    if (!content.trim()) {
      setMessage('正文为空，没有可以校对的内容');
      return;
    }
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setMessage('');
    try {
      const res = await fetch('/api/admin/ai/proofread', {
        method: 'POST',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content }),
      });
      const data = await res.json();
      if (!data.ok) {
        setMessage(data.message || 'AI 校对失败');
        return;
      }
      setResult(data.data as ProofreadResult);
    } catch {
      if (!controller.signal.aborted) setMessage('AI 校对失败，请稍后再试');
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }, [getContent]);

  // Check the article each time the drawer opens (and only then, even if the
  // parent passes a new getContent).
  const runRef = useRef(run);
  useEffect(() => { runRef.current = run; }, [run]);
  useEffect(() => {
    if (open) void runRef.current();
    return () => abortRef.current?.abort();
  }, [open]);

  const accept = (items: ProofreadSuggestion[]) => {
    let content = getContent();
    const next: Record<string, ItemState> = {};
    for (const item of items) {
      const updated = applySuggestion(content, item.original, item.replacement);
      if (updated === null) {
        next[item.id] = 'missing';
      } else {
        content = updated;
        next[item.id] = 'applied';
      }
    }
    if (Object.values(next).includes('applied')) applyContent(content);
    setStates((current) => ({ ...current, ...next }));
  };

  const suggestions = result?.suggestions ?? [];
  const pending = suggestions.filter((item) => (states[item.id] ?? 'pending') === 'pending');

  return (
    <AdminDrawer
      open={open}
      title="AI 校对"
      onClose={onClose}
      footer={(
        <>
          <button type="button" onClick={run} disabled={loading} className="admin-btn admin-btn-default">重新校对</button>
          <button type="button" onClick={() => accept(pending)} disabled={loading || pending.length === 0} className="admin-btn admin-btn-primary">
            全部采纳{pending.length ? `（${pending.length}）` : ''}
          </button>
        </>
      )}
    >
      <p style={{ margin: '0 0 14px', fontSize: 12, lineHeight: 1.7, color: 'var(--admin-text-secondary)' }}>
        只找确定的错别字、病句和标点问题，不改你的写法；代码和公式不检查。每条都要你点「采纳」才会改，改完可以在编辑器里撤销。
      </p>

      {loading && (
        <div className="admin-loading" style={{ padding: '40px 0' }}><div className="admin-spinner" /> 正在校对，长文章可能要半分钟…</div>
      )}
      {message && <p style={{ fontSize: 13, color: 'var(--admin-danger)' }}>{message}</p>}

      {result && !loading && (
        <>
          {(result.truncated || result.failedChunks > 0) && (
            <p style={{ margin: '0 0 12px', fontSize: 12, color: '#d48806' }}>
              {result.truncated ? '文章太长，只校对了前 20000 字。' : ''}
              {result.failedChunks > 0 ? `有 ${result.failedChunks} 段没校对成功，可以点「重新校对」。` : ''}
            </p>
          )}
          {suggestions.length === 0 ? (
            <div className="admin-empty" style={{ padding: '40px 0' }}><div className="icon">✅</div><p>没发现明显的错误</p></div>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {suggestions.map((item) => {
                const state = states[item.id] ?? 'pending';
                return (
                  <div key={item.id} style={{
                    padding: 12, borderRadius: 'var(--admin-radius)',
                    border: '1px solid var(--admin-border)',
                    background: state === 'pending' ? 'var(--admin-bg-box)' : 'var(--admin-bg)',
                    opacity: state === 'pending' ? 1 : 0.7,
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <span style={{ fontSize: 11, fontWeight: 600, padding: '1px 6px', borderRadius: 4, color: KIND_COLORS[item.kind], background: `${KIND_COLORS[item.kind]}1a` }}>{item.kind}</span>
                      {item.reason && <span style={{ fontSize: 12, color: 'var(--admin-text-secondary)' }}>{item.reason}</span>}
                    </div>
                    <div style={{ fontSize: 14, lineHeight: 1.7, wordBreak: 'break-word' }}>
                      <del style={{ color: '#cf1322', background: '#fff1f0', textDecorationColor: '#cf132299' }}>{item.original}</del>
                      <span style={{ margin: '0 6px', color: 'var(--admin-text-muted)' }}>→</span>
                      <ins style={{ color: '#237804', background: '#f6ffed', textDecoration: 'none' }}>{item.replacement}</ins>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 6, marginTop: 8 }}>
                      {state === 'pending' ? (
                        <>
                          <button type="button" onClick={() => setStates((current) => ({ ...current, [item.id]: 'ignored' }))} className="admin-btn admin-btn-default admin-btn-sm">忽略</button>
                          <button type="button" onClick={() => accept([item])} className="admin-btn admin-btn-primary admin-btn-sm">采纳</button>
                        </>
                      ) : (
                        <span style={{ fontSize: 12, color: state === 'missing' ? 'var(--admin-danger)' : 'var(--admin-text-muted)' }}>
                          {state === 'applied' ? '已采纳' : state === 'ignored' ? '已忽略' : '原文已经改过，找不到这段了'}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </>
      )}
    </AdminDrawer>
  );
}
