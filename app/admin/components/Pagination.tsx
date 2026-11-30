"use client";
import { ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight } from 'lucide-react';

interface PaginationProps {
  page: number;
  total: number;
  pageSize: number;
  onChange: (page: number) => void;
  /** Shows a "rows per page" select when set. */
  pageSizeOptions?: readonly number[];
  onPageSizeChange?: (pageSize: number) => void;
}

export default function Pagination({ page, total, pageSize, onChange, pageSizeOptions, onPageSizeChange }: PaginationProps) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  const pages: (number | string)[] = [];
  for (let i = 1; i <= totalPages; i++) {
    if (i === 1 || i === totalPages || (i >= page - 1 && i <= page + 1)) {
      pages.push(i);
    } else if (pages[pages.length - 1] !== '...') {
      pages.push('...');
    }
  }
  const withJumps = Boolean(pageSizeOptions && onPageSizeChange);

  return (
    <div className="admin-pagination">
      <span className="admin-pagination-total">共 {total} 条 · 第 {Math.min(page, totalPages)} / {totalPages} 页</span>
      {pageSizeOptions && onPageSizeChange && (
        <label className="admin-pagination-size">
          每页
          <select
            className="admin-input"
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
            aria-label="每页显示条数"
          >
            {pageSizeOptions.map((size) => <option key={size} value={size}>{size}</option>)}
          </select>
          条
        </label>
      )}
      {withJumps && (
        <button disabled={page <= 1} onClick={() => onChange(1)} aria-label="第一页">
          <ChevronsLeft aria-hidden="true" />
        </button>
      )}
      <button disabled={page <= 1} onClick={() => onChange(page - 1)} aria-label="上一页">
        <ChevronLeft aria-hidden="true" />
      </button>
      {pages.map((p, i) =>
        typeof p === 'string' ? (
          <span key={`ellipsis-${i}`} className="admin-pagination-ellipsis">…</span>
        ) : (
          <button
            key={p}
            className={p === page ? 'active' : ''}
            aria-current={p === page ? 'page' : undefined}
            onClick={() => onChange(p)}
          >
            {p}
          </button>
        )
      )}
      <button disabled={page >= totalPages} onClick={() => onChange(page + 1)} aria-label="下一页">
        <ChevronRight aria-hidden="true" />
      </button>
      {withJumps && (
        <button disabled={page >= totalPages} onClick={() => onChange(totalPages)} aria-label="最后一页">
          <ChevronsRight aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
