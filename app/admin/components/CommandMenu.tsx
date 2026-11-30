"use client";
import { useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { CornerDownLeft, Search, type LucideIcon } from 'lucide-react';

export interface CommandItem {
  name: string;
  href: string;
  icon: LucideIcon;
  group: string;
  /** Extra words that should also match, e.g. the English name. */
  keywords?: string;
  external?: boolean;
}

interface CommandMenuProps {
  open: boolean;
  onClose: () => void;
  items: CommandItem[];
}

/** ⌘K navigation. Only mounted while open, so it costs nothing the rest of the time. */
export default function CommandMenu({ open, onClose, items }: CommandMenuProps) {
  if (!open) return null;
  return <CommandDialog onClose={onClose} items={items} />;
}

function CommandDialog({ onClose, items }: Omit<CommandMenuProps, 'open'>) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement>(null);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => `${item.name} ${item.keywords ?? ''} ${item.href}`.toLowerCase().includes(q));
  }, [items, query]);

  useEffect(() => { setActive(0); }, [query]);

  useEffect(() => {
    listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  const run = (item: CommandItem | undefined) => {
    if (!item) return;
    onClose();
    if (item.external) window.open(item.href, '_blank', 'noopener');
    else router.push(item.href);
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setActive((current) => (results.length ? (current + 1) % results.length : 0));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setActive((current) => (results.length ? (current - 1 + results.length) % results.length : 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      run(results[active]);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    }
  };

  return (
    <div className="admin-command" role="dialog" aria-modal="true" aria-label="快速跳转">
      <div className="admin-command-overlay" onClick={onClose} />
      <div className="admin-command-dialog">
        <div className="admin-command-input">
          <Search aria-hidden="true" />
          <input
            autoFocus
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder="搜索页面或操作…"
            aria-label="搜索页面或操作"
            role="combobox"
            aria-expanded="true"
            aria-controls="admin-command-list"
          />
          <kbd className="admin-kbd">Esc</kbd>
        </div>
        <div className="admin-command-list" id="admin-command-list" role="listbox" ref={listRef}>
          {results.length === 0 && <div className="admin-command-empty">没有找到「{query}」</div>}
          {results.map((item, index) => {
            // A group heading goes above the first result of each group.
            const heading = index === 0 || results[index - 1].group !== item.group ? item.group : null;
            const Icon = item.icon;
            return (
              <div key={`${item.group}-${item.href}`}>
                {heading && <div className="admin-command-group">{heading}</div>}
                <div
                  role="option"
                  aria-selected={index === active}
                  className="admin-command-item"
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(item)}
                >
                  <Icon aria-hidden="true" />
                  {item.name}
                </div>
              </div>
            );
          })}
        </div>
        <div className="admin-command-footer">
          <span><kbd className="admin-kbd">↑</kbd><kbd className="admin-kbd">↓</kbd> 选择</span>
          <span><kbd className="admin-kbd"><CornerDownLeft style={{ width: 11, height: 11 }} /></kbd> 打开</span>
        </div>
      </div>
    </div>
  );
}
