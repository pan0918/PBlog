"use client";

import { useEffect, useRef, useCallback, useImperativeHandle, forwardRef } from 'react';
import type VditorType from 'vditor';
import 'vditor/dist/index.css';
import { useTheme } from '../../../components/ThemeProvider';

/** Editor chrome, preview content and code highlighting for the site's light or dark theme. */
function vditorTheme(dark: boolean) {
  return dark
    ? { editor: 'dark' as const, content: 'dark', code: 'github-dark' }
    : { editor: 'classic' as const, content: 'light', code: 'github' };
}

interface VditorEditorProps {
  value: string;
  onChange: (value: string) => void;
  cacheId?: string;
  uploadUrl?: string;
  onSaveShortcut?: () => void;
  /** The editor opened an unsaved draft from this browser instead of `value`. */
  onDraftRestored?: (draft: string) => void;
}

export interface VditorEditorHandle {
  getContent: () => string;
  /** Forgets the local draft, e.g. once it has been saved. */
  clearCache: () => void;
  isUploading: () => boolean;
  /** Replaces the whole document; the change can still be undone in the editor. */
  setContent: (markdown: string) => void;
}

/**
 * Vditor keeps the document in localStorage under the cache id, but it also
 * writes it there right after opening, so a copy alone doesn't mean the
 * author typed anything. This flag marks a real edit; without it the copy is
 * dropped and the editor opens what the server has (which may be newer).
 */
const editedKey = (cacheId: string) => `${cacheId}:edited`;

function storage(): Storage | null {
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

const VditorEditor = forwardRef<VditorEditorHandle, VditorEditorProps>(
  function VditorEditor({
    value,
    onChange,
    cacheId,
    uploadUrl,
    onSaveShortcut,
    onDraftRestored,
  }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const editorRef = useRef<VditorType | null>(null);
    const onChangeRef = useRef(onChange);
    const onSaveShortcutRef = useRef(onSaveShortcut);
    const onDraftRestoredRef = useRef(onDraftRestored);
    const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const readyRef = useRef(false);
    const { isDark } = useTheme();

    onChangeRef.current = onChange;
    onSaveShortcutRef.current = onSaveShortcut;
    onDraftRestoredRef.current = onDraftRestored;

    const markEdited = useCallback(() => {
      if (cacheId) storage()?.setItem(editedKey(cacheId), '1');
    }, [cacheId]);

    const debouncedOnChange = useCallback((val: string) => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
      debounceTimerRef.current = setTimeout(() => {
        onChangeRef.current(val);
      }, 120);
    }, []);

    useImperativeHandle(ref, () => ({
      getContent: () => editorRef.current?.getValue() || '',
      clearCache: () => {
        editorRef.current?.clearCache();
        if (cacheId) storage()?.removeItem(editedKey(cacheId));
      },
      isUploading: () => Boolean(editorRef.current?.isUploading()),
      setContent: (markdown: string) => {
        editorRef.current?.setValue(markdown);
        markEdited();
      },
    }), [cacheId, markEdited]);

    useEffect(() => {
      if (!containerRef.current) return;
      let cancelled = false;

      import('vditor').then(({ default: Vditor }) => {
        if (cancelled || editorRef.current) return;
        // ThemeProvider syncs isDark after mount, so read the class the head script set.
        const theme = vditorTheme(document.documentElement.classList.contains('dark'));

        // Keep a local copy only if the author edited it and it differs from the server.
        const local = cacheId ? storage() : null;
        const cached = local?.getItem(cacheId!) ?? null;
        const edited = local?.getItem(editedKey(cacheId!)) === '1';
        if (local && cached !== null && (!edited || cached === value)) {
          local.removeItem(cacheId!);
          local.removeItem(editedKey(cacheId!));
        }
        const restoredDraft = edited && cached !== null && cached !== value;

        const editor = new Vditor(containerRef.current!, {
          mode: 'ir',
          theme: theme.editor,
          height: '100%',
          placeholder: '请输入 Markdown 内容...',
          value,
          toolbar: [
            'emoji', 'headings', 'bold', 'italic', 'strike', '|',
            'link', 'list', 'ordered-list', 'check', 'outdent', 'indent', '|',
            'line', 'quote', 'code', 'inline-code', 'table', 'upload', '|',
            'undo', 'redo', '|',
            'preview', 'both', 'fullscreen', 'edit-mode', '|',
            {
              name: 'more',
              toolbar: ['code-theme', 'content-theme', 'outline', 'export', 'info', 'help'],
            },
          ],
          toolbarConfig: {
            pin: true,
          },
          outline: {
            enable: true,
            position: 'right',
          },
          cache: {
            enable: Boolean(cacheId),
            id: cacheId,
          },
          counter: {
            enable: true,
            type: 'text',
          },
          tab: '    ',
          preview: {
            theme: { current: theme.content },
            markdown: {
              toc: true,
              footnotes: true,
            },
            hljs: {
              enable: true,
              style: theme.code,
              lineNumber: true,
            },
            math: {
              engine: 'KaTeX',
            },
            render: {
              media: {
                enable: true,
              },
            },
          },
          hint: {
            emoji: {
              '+1': '👍',
              'heart': '❤️',
              'smile': '😊',
            },
          },
          upload: {
            url: uploadUrl || '',
            accept: 'image/*',
            fieldName: 'file[]',
            multiple: true,
            max: 8 * 1024 * 1024,
            filename: (name: string) => name.replace(/[^\w.\-\u4e00-\u9fa5]/g, '_'),
            format: (files: File[], responseText: string) => {
              try {
                const parsed = JSON.parse(responseText) as {
                  code?: number;
                  msg?: string;
                  data?: { succMap?: Record<string, string>; errFiles?: string[] };
                };
                return JSON.stringify({
                  msg: parsed.msg || '',
                  code: parsed.code ?? 0,
                  data: {
                    errFiles: parsed.data?.errFiles || [],
                    succMap: parsed.data?.succMap || Object.fromEntries(files.map((file) => [file.name, ''])),
                  },
                });
              } catch {
                return responseText;
              }
            },
          },
          input: (val: string) => {
            markEdited();
            debouncedOnChange(val);
          },
          ctrlEnter: () => {
            onSaveShortcutRef.current?.();
          },
          after: () => {
            readyRef.current = true;
            if (restoredDraft) onDraftRestoredRef.current?.(editor.getValue());
          },
        });

        editorRef.current = editor;
      });

      return () => {
        cancelled = true;
        if (debounceTimerRef.current) clearTimeout(debounceTimerRef.current);
        if (editorRef.current) {
          // destroy() also deletes the local copy; the page asks before leaving unsaved work.
          try { editorRef.current.destroy(); } catch {}
          editorRef.current = null;
          if (cacheId) storage()?.removeItem(editedKey(cacheId));
        }
        readyRef.current = false;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Follow the theme toggle once the editor is up.
    useEffect(() => {
      if (!readyRef.current || !editorRef.current) return;
      const theme = vditorTheme(isDark);
      editorRef.current.setTheme(theme.editor, theme.content, theme.code);
    }, [isDark]);

    return (
      <div style={{
        border: '1px solid var(--admin-border)',
        borderRadius: 'var(--admin-radius)',
        overflow: 'hidden',
        height: '720px',
      }}>
        <div ref={containerRef} style={{ height: '100%' }} />
      </div>
    );
  }
);

export default VditorEditor;
