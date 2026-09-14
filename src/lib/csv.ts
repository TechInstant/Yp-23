/** Minimal CSV helpers — no dependency, handles quotes, commas and newlines. */

/** Characters a spreadsheet reads as "this cell is a formula". */
const FORMULA_START = /^[=+\-@\t\r]/

/** A plain number, which must stay a number rather than be quoted as text. */
const PLAIN_NUMBER = /^-?\d+(\.\d+)?$/

function escapeCell(value: unknown): string {
  const s = value === null || value === undefined ? '' : String(value)

  // Excel and Sheets execute any cell opening with =, +, - or @. Parish and
  // pastor names come straight off a public form, so a name typed as
  // =HYPERLINK("http://…","Click") would run the moment an admin opened the
  // export. A leading apostrophe is the spreadsheet's own "treat as text"
  // marker; negative numbers are exempt so the change columns still add up.
  const safe = FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s

  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

export function toCsv<T>(
  rows: T[],
  columns: { key: keyof T & string; header: string }[],
): string {
  const head = columns.map((c) => escapeCell(c.header)).join(',')
  const body = rows.map((r) => columns.map((c) => escapeCell(r[c.key])).join(','))
  // Excel on Windows needs the BOM to read UTF-8 names like "ÀDEOLU" correctly.
  return '﻿' + [head, ...body].join('\r\n')
}

export function downloadCsv(filename: string, csv: string): void {
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}

/** Parses a CSV string into rows keyed by the header line. */
export function parseCsv(text: string): Record<string, string>[] {
  const clean = text.replace(/^﻿/, '')
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false

  for (let i = 0; i < clean.length; i++) {
    const ch = clean[i]
    if (inQuotes) {
      if (ch === '"') {
        if (clean[i + 1] === '"') {
          cell += '"'
          i++
        } else {
          inQuotes = false
        }
      } else {
        cell += ch
      }
      continue
    }
    if (ch === '"') {
      inQuotes = true
    } else if (ch === ',') {
      row.push(cell)
      cell = ''
    } else if (ch === '\n') {
      row.push(cell)
      rows.push(row)
      row = []
      cell = ''
    } else if (ch !== '\r') {
      cell += ch
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(cell)
    rows.push(row)
  }

  const [header, ...body] = rows.filter((r) => r.some((c) => c.trim() !== ''))
  if (!header) return []
  return body.map((r) => {
    const obj: Record<string, string> = {}
    header.forEach((h, i) => {
      obj[h.trim()] = (r[i] ?? '').trim()
    })
    return obj
  })
}
