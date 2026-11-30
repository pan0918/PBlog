"use client";

import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useCallback, useRef, type Dispatch, type SetStateAction } from 'react';
import type { SortableTable } from '../../../lib/db/sort-order';

/** The list with one item taken from `from` and put at `to` (0-based). */
export function moveInList<T>(items: T[], from: number, to: number): T[] {
  const next = items.slice();
  const [item] = next.splice(from, 1);
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/**
 * Reorders a hand-sorted list: the change shows at once and is sent to the
 * server in click order, so fast clicks land where they appear. A failure
 * reloads the list from the server.
 */
export function useMoveItem<T extends { id: string | number }>(
  table: SortableTable,
  setItems: Dispatch<SetStateAction<T[]>>,
  onFailure: (message: string) => void,
) {
  const queue = useRef<Promise<void>>(Promise.resolve());
  return useCallback((id: T['id'], from: number, to: number) => {
    if (from === to) return;
    setItems((items) => moveInList(items, from, to));
    queue.current = queue.current.then(async () => {
      try {
        const response = await fetch('/api/admin/sort-order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ table, id: String(id), position: to + 1 }),
        });
        const data = await response.json();
        if (!response.ok || !data.ok) throw new Error(data.message || '调整顺序失败');
      } catch (moveError) {
        onFailure(moveError instanceof Error ? moveError.message : '调整顺序失败');
      }
    });
  }, [onFailure, setItems, table]);
}

interface OrderControlsProps {
  /** 0-based index in the whole list, not just the page shown. */
  index: number;
  total: number;
  onMove: (to: number) => void;
  /** Cards in a grid move left and right; table rows up and down. */
  horizontal?: boolean;
  label?: string;
}

/** The item's number, with buttons to move it; clicking the number moves it to any position. */
export function OrderControls({ index, total, onMove, horizontal = false, label = '序号' }: OrderControlsProps) {
  const position = index + 1;
  const Earlier = horizontal ? ChevronLeft : ChevronUp;
  const Later = horizontal ? ChevronRight : ChevronDown;

  const jump = () => {
    const answer = window.prompt(`移动到第几位？（1–${total}）`, String(position));
    if (answer === null) return;
    const target = Number.parseInt(answer, 10);
    if (!Number.isFinite(target)) return;
    onMove(Math.max(1, Math.min(total, target)) - 1);
  };

  return (
    <span className="admin-order">
      <button type="button" className="admin-order-number" onClick={jump} title="点击输入要移到的位置" aria-label={`${label} ${position}，点击移到指定位置`}>
        {position}
      </button>
      <button type="button" onClick={() => onMove(index - 1)} disabled={index === 0} aria-label={horizontal ? '前移' : '上移'} title={horizontal ? '前移' : '上移'}>
        <Earlier aria-hidden="true" />
      </button>
      <button type="button" onClick={() => onMove(index + 1)} disabled={index >= total - 1} aria-label={horizontal ? '后移' : '下移'} title={horizontal ? '后移' : '下移'}>
        <Later aria-hidden="true" />
      </button>
    </span>
  );
}
