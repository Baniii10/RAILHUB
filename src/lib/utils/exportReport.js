'use client'

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function sanitizeCellText(value) {
  const str = String(value ?? '-')
  if (/^[=+\-@]/.test(str)) {
    return `'${str}`
  }
  return str
}

function getStatusStyle(value) {
  const v = String(value || '').toLowerCase()
  if (
    v.includes('terbayar') || v.includes('paid') || v.includes('selesai') ||
    v.includes('completed') || v.includes('sudah dicek') || v.includes('berhasil') ||
    v === 'ya' || v.includes('aktif') || v.includes('tiba')
  ) {
    return 'background:#DCFCE7;color:#166534;font-weight:700;'
  }
  if (
    v.includes('batal') || v.includes('cancel') || v.includes('gagal') ||
    v.includes('ditolak') || v.includes('belum ditugaskan') || v === 'tidak' ||
    v.includes('belum dicek') || v.includes('expired')
  ) {
    return 'background:#FEE2E2;color:#991B1B;font-weight:700;'
  }
  if (
    v.includes('menunggu') || v.includes('pending') || v.includes('proses') ||
    v.includes('boarding') || v.includes('delay') || v.includes('terlambat') ||
    v.includes('disiapkan') || v.includes('diantar') || v.includes('dikonfirmasi')
  ) {
    return 'background:#FEF3C7;color:#92400E;font-weight:700;'
  }
  return 'background:#F1F5F9;color:#334155;font-weight:600;'
}

function formatWibNow() {
  return new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date()) + ' WIB'
}

/**
 * Generates and downloads a styled Excel (.xls) report with branded title banner,
 * metadata summary, styled table headers, zebra-striped rows, status badges,
 * safe NIK/phone text formatting, currency formatting, and optional total row.
 */
export function exportStyledExcel({
  filename = 'laporan_railhub',
  sheetName = 'Laporan RAILHUB',
  title = 'Laporan Operasional RAILHUB',
  subtitle = 'Sistem Manajemen Perjalanan & Layanan Kereta Api',
  exportedBy = 'Sistem RAILHUB',
  metadata = [],
  columns = [],
  rows = [],
  summaryRow = null,
}) {
  const colCount = Math.max(1, columns.length)
  const cleanFilename = filename.replace(/\.(csv|xls|xlsx)$/i, '') + '.xls'
  const safeSheet = String(sheetName || 'Laporan').replace(/[\\/?*[\]:]/g, '').slice(0, 31)

  const allMeta = [
    ['Tanggal Cetak', formatWibNow()],
    ['Dicetak Oleh', exportedBy || 'Sistem RAILHUB'],
    ['Jumlah Data', `${rows.length} baris`],
    ...metadata,
  ]

  const metaRowsHtml = allMeta
    .map(([label, val]) => {
      const valueColSpan = Math.max(1, colCount - 1)
      return `
        <tr>
          <td style="background:#F8FAFC;color:#475569;font-weight:700;font-size:10pt;padding:6px 10px;border:1px solid #CBD5E1;mso-number-format:'\\@';">${escapeHtml(label)}</td>
          <td colspan="${valueColSpan}" style="background:#FFFFFF;color:#0F172A;font-size:10pt;padding:6px 10px;border:1px solid #CBD5E1;mso-number-format:'\\@';">${escapeHtml(val)}</td>
        </tr>
      `
    })
    .join('')

  const headerCellsHtml = columns
    .map((col) => {
      const align = col.align || (col.format === 'currency' || col.format === 'number' ? 'right' : 'left')
      return `<th style="background:#1A428A;color:#FFFFFF;font-weight:700;font-size:10pt;text-align:${align};padding:9px 10px;border:1px solid #0F2D66;white-space:nowrap;">${escapeHtml(col.label)}</th>`
    })
    .join('')

  const bodyRowsHtml = rows
    .map((row, rowIdx) => {
      const rowBg = rowIdx % 2 === 0 ? '#FFFFFF' : '#F8FAFC'
      const cellsHtml = columns
        .map((col, colIdx) => {
          const rawVal = row[colIdx]
          const align = col.align || (col.format === 'currency' || col.format === 'number' ? 'right' : 'left')

          if (col.format === 'currency') {
            const num = Number(rawVal || 0)
            return `<td style="background:${rowBg};color:#0F172A;font-size:10pt;text-align:${align};padding:7px 10px;border:1px solid #CBD5E1;mso-number-format:'&quot;Rp &quot;#,##0';">${Number.isFinite(num) ? num : 0}</td>`
          }

          if (col.format === 'number') {
            const num = Number(rawVal || 0)
            return `<td style="background:${rowBg};color:#0F172A;font-size:10pt;text-align:${align};padding:7px 10px;border:1px solid #CBD5E1;mso-number-format:'#,##0';">${Number.isFinite(num) ? num : 0}</td>`
          }

          if (col.format === 'status') {
            const safeVal = sanitizeCellText(rawVal)
            return `<td style="${getStatusStyle(safeVal)}font-size:9.5pt;text-align:center;padding:7px 10px;border:1px solid #CBD5E1;mso-number-format:'\\@';">${escapeHtml(safeVal)}</td>`
          }

          const safeVal = sanitizeCellText(rawVal)
          return `<td style="background:${rowBg};color:#0F172A;font-size:10pt;text-align:${align};padding:7px 10px;border:1px solid #CBD5E1;mso-number-format:'\\@';">${escapeHtml(safeVal)}</td>`
        })
        .join('')

      return `<tr>${cellsHtml}</tr>`
    })
    .join('')

  const summaryHtml = summaryRow
    ? `
      <tr>
        ${columns
          .map((col, idx) => {
            const rawVal = summaryRow[idx] ?? ''
            const align = col.align || (col.format === 'currency' || col.format === 'number' ? 'right' : 'left')
            if (col.format === 'currency' && rawVal !== '') {
              const num = Number(rawVal || 0)
              return `<td style="background:#DBEAFE;color:#1E3A8A;font-weight:800;font-size:10.5pt;text-align:${align};padding:9px 10px;border:1px solid #93C5FD;border-top:2px solid #1A428A;mso-number-format:'&quot;Rp &quot;#,##0';">${Number.isFinite(num) ? num : 0}</td>`
            }
            if (col.format === 'number' && rawVal !== '') {
              const num = Number(rawVal || 0)
              return `<td style="background:#DBEAFE;color:#1E3A8A;font-weight:800;font-size:10.5pt;text-align:${align};padding:9px 10px;border:1px solid #93C5FD;border-top:2px solid #1A428A;mso-number-format:'#,##0';">${Number.isFinite(num) ? num : 0}</td>`
            }
            return `<td style="background:#DBEAFE;color:#1E3A8A;font-weight:800;font-size:10.5pt;text-align:${align};padding:9px 10px;border:1px solid #93C5FD;border-top:2px solid #1A428A;mso-number-format:'\\@';">${escapeHtml(rawVal)}</td>`
          })
          .join('')}
      </tr>
    `
    : ''

  const html = `<!DOCTYPE html>
<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
<head>
  <meta charset="UTF-8" />
  <!--[if gte mso 9]>
  <xml>
    <x:ExcelWorkbook>
      <x:ExcelWorksheets>
        <x:ExcelWorksheet>
          <x:Name>${escapeHtml(safeSheet)}</x:Name>
          <x:WorksheetOptions>
            <x:DisplayGridlines/>
            <x:FitToPage/>
          </x:WorksheetOptions>
        </x:ExcelWorksheet>
      </x:ExcelWorksheets>
    </x:ExcelWorkbook>
  </xml>
  <![endif]-->
  <style>
    body { font-family: Calibri, Arial, sans-serif; color: #0F172A; }
    table { border-collapse: collapse; width: 100%; }
  </style>
</head>
<body>
  <table>
    <tr>
      <td colspan="${colCount}" style="background:#1A428A;color:#FFFFFF;font-size:15pt;font-weight:800;padding:12px 14px;text-align:left;border:1px solid #0F2D66;">
        RAILHUB — ${escapeHtml(title)}
      </td>
    </tr>
    <tr>
      <td colspan="${colCount}" style="background:#EFF6FF;color:#1E3A8A;font-size:10pt;font-weight:600;padding:7px 14px;text-align:left;border:1px solid #BFDBFE;">
        ${escapeHtml(subtitle)}
      </td>
    </tr>
    ${metaRowsHtml}
    <tr><td colspan="${colCount}" style="height:10px;border:none;"></td></tr>
    <thead>
      <tr>${headerCellsHtml}</tr>
    </thead>
    <tbody>
      ${bodyRowsHtml}
      ${summaryHtml}
    </tbody>
    <tr><td colspan="${colCount}" style="height:10px;border:none;"></td></tr>
    <tr>
      <td colspan="${colCount}" style="font-size:9pt;color:#64748B;font-style:italic;border:none;padding:4px 2px;">
        Dokumen ini dihasilkan otomatis oleh Sistem Operasional RAILHUB.
      </td>
    </tr>
  </table>
</body>
</html>`

  const blob = new Blob(['\uFEFF', html], {
    type: 'application/vnd.ms-excel;charset=utf-8;',
  })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = cleanFilename
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
