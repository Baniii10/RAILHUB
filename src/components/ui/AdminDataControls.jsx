'use client'

import { useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, RotateCcw, Search, SlidersHorizontal, X } from 'lucide-react'

/**
 * Pure client-side pagination hook that avoids effect-driven setState cascades
 * (React Compiler / React 19 friendly).
 */
export function usePagination(items, defaultPageSize = 15) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSizeState] = useState(defaultPageSize)

  const totalItems = Array.isArray(items) ? items.length : 0
  const totalPages = Math.max(1, Math.ceil(totalItems / pageSize))
  const currentPage = Math.min(Math.max(1, page), totalPages)

  const pageItems = useMemo(() => {
    if (!Array.isArray(items) || items.length === 0) return []
    const start = (currentPage - 1) * pageSize
    return items.slice(start, start + pageSize)
  }, [items, currentPage, pageSize])

  const startIndex = totalItems === 0 ? 0 : (currentPage - 1) * pageSize + 1
  const endIndex = Math.min(currentPage * pageSize, totalItems)

  const setPageSize = (nextSize) => {
    setPageSizeState(nextSize)
    setPage(1)
  }

  return {
    pageItems,
    currentPage,
    setPage,
    pageSize,
    setPageSize,
    totalItems,
    totalPages,
    startIndex,
    endIndex,
  }
}

/**
 * Compact segmented filter group styled via aria-pressed="true|false"
 * so visual and accessible state never diverge.
 */
export function AdminSegmentedFilter({
  label,
  options,
  value,
  onChange,
  compact = false,
}) {
  return (
    <div
      className={`rh-admin-seg ${compact ? 'is-compact' : ''}`}
      role="group"
      aria-label={label}
    >
      {options.map((opt) => {
        const active = value === opt.value
        return (
          <button
            key={opt.value}
            type="button"
            className="rh-admin-seg-btn"
            aria-pressed={active}
            onClick={() => onChange(opt.value)}
          >
            <span>{opt.label}</span>
            {typeof opt.count === 'number' && (
              <span className="rh-admin-seg-count">{opt.count}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

/**
 * Clean, calm, non-cluttered filter bar for admin/staff lists.
 * Keeps primary search + 1-2 filters on one sleek row, and tucks
 * secondary filters inside an on-demand <details> disclosure.
 */
export function AdminFilterBar({
  searchValue,
  onSearchChange,
  searchPlaceholder = 'Cari data...',
  searchLabel = 'Cari data',
  children,
  advancedFilters = null,
  advancedLabel = 'Filter Lanjutan',
  advancedActiveCount = 0,
  activeFilterCount = 0,
  onReset = null,
  resultText = '',
}) {
  return (
    <div className="rh-admin-filterbar">
      <div className="rh-admin-filterbar-row">
        {typeof onSearchChange === 'function' && (
          <div className="rh-admin-search-wrap">
            <Search size={14} className="rh-admin-search-icon" aria-hidden="true" />
            <input
              type="search"
              className="rh-admin-search-input"
              aria-label={searchLabel}
              placeholder={searchPlaceholder}
              value={searchValue}
              onChange={(e) => onSearchChange(e.target.value)}
            />
            {searchValue && (
              <button
                type="button"
                className="rh-admin-search-clear"
                aria-label="Hapus pencarian"
                title="Hapus pencarian"
                onClick={() => onSearchChange('')}
              >
                <X size={13} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {children && (
          <div className="rh-admin-filter-controls">
            {children}
          </div>
        )}

        <div className="rh-admin-filter-tail">
          {resultText && (
            <span className="rh-admin-result-count">{resultText}</span>
          )}
          {onReset && activeFilterCount > 0 && (
            <button
              type="button"
              className="rh-admin-reset-btn"
              onClick={onReset}
              title="Reset semua filter aktif"
            >
              <RotateCcw size={13} aria-hidden="true" />
              <span>Reset{activeFilterCount > 1 ? ` (${activeFilterCount})` : ''}</span>
            </button>
          )}
        </div>
      </div>

      {advancedFilters && (
        <details className="rh-admin-disclosure">
          <summary className="rh-admin-disclosure-summary">
            <SlidersHorizontal size={13} aria-hidden="true" />
            <span>{advancedLabel}</span>
            {advancedActiveCount > 0 && (
              <span className="rh-admin-disclosure-badge">{advancedActiveCount} aktif</span>
            )}
          </summary>
          <div className="rh-admin-disclosure-body">
            {advancedFilters}
          </div>
        </details>
      )}
    </div>
  )
}

/**
 * Keyboard-scrollable table container with sticky header support.
 */
export function AdminTableRegion({ label, children, maxHeight }) {
  return (
    <div
      tabIndex={0}
      role="region"
      aria-label={label}
      className="rh-admin-table-region"
      style={maxHeight ? { maxBlockSize: maxHeight } : undefined}
    >
      {children}
    </div>
  )
}

function getVisiblePages(currentPage, totalPages) {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1)
  }
  const pages = [1]
  const left = Math.max(2, currentPage - 1)
  const right = Math.min(totalPages - 1, currentPage + 1)

  if (left > 2) pages.push('ellipsis-left')
  for (let p = left; p <= right; p += 1) pages.push(p)
  if (right < totalPages - 1) pages.push('ellipsis-right')
  pages.push(totalPages)
  return pages
}

/**
 * Clean, accessible pagination bar with page-size selector and range counter.
 */
export function AdminPagination({
  currentPage,
  totalPages,
  totalItems,
  pageSize,
  startIndex,
  endIndex,
  onPageChange,
  onPageSizeChange,
  pageSizeOptions = [10, 15, 25, 50],
  itemLabel = 'data',
}) {
  if (totalItems === 0) return null

  const pages = getVisiblePages(currentPage, totalPages)

  return (
    <nav className="rh-admin-pagination" aria-label={`Paginasi ${itemLabel}`}>
      <div className="rh-admin-pagination-info">
        <span>
          Menampilkan <strong>{startIndex}–{endIndex}</strong> dari <strong>{totalItems}</strong> {itemLabel}
        </span>

        {typeof onPageSizeChange === 'function' && (
          <label className="rh-admin-pagesize">
            <span>Baris:</span>
            <select
              className="rh-admin-compact-select"
              aria-label="Jumlah baris per halaman"
              value={pageSize}
              onChange={(e) => onPageSizeChange(Number(e.target.value))}
            >
              {pageSizeOptions.map((opt) => (
                <option key={opt} value={opt}>{opt}</option>
              ))}
            </select>
          </label>
        )}
      </div>

      {totalPages > 1 && (
        <div className="rh-admin-pagination-controls">
          <button
            type="button"
            className="rh-admin-page-btn"
            aria-label="Halaman sebelumnya"
            disabled={currentPage <= 1}
            onClick={() => onPageChange(Math.max(1, currentPage - 1))}
          >
            <ChevronLeft size={15} aria-hidden="true" />
          </button>

          {pages.map((p) => {
            if (typeof p === 'string') {
              return (
                <span key={p} className="rh-admin-page-ellipsis" aria-hidden="true">
                  …
                </span>
              )
            }
            const isCurrent = p === currentPage
            return (
              <button
                key={p}
                type="button"
                className="rh-admin-page-btn"
                aria-current={isCurrent ? 'page' : undefined}
                onClick={() => onPageChange(p)}
              >
                {p}
              </button>
            )
          })}

          <button
            type="button"
            className="rh-admin-page-btn"
            aria-label="Halaman berikutnya"
            disabled={currentPage >= totalPages}
            onClick={() => onPageChange(Math.min(totalPages, currentPage + 1))}
          >
            <ChevronRight size={15} aria-hidden="true" />
          </button>
        </div>
      )}
    </nav>
  )
}
