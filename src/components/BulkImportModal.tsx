import { ArrowDownRight, Upload, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import { bulkImportAssets, bulkImportInventory } from '../firestoreService'
import type { AssetCondition, Category, Department, Location, User } from '../types'
import { downloadCsv } from '../utils/exportCsv'

function splitCsvLine(line: string): string[] {
  const result: string[] = []
  let current = ''
  let inQuotes = false
  for (let i = 0; i < line.length; i++) {
    const ch = line[i]
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"'
        i += 1
      } else {
        inQuotes = !inQuotes
      }
    } else if (ch === ',' && !inQuotes) {
      result.push(current.trim())
      current = ''
    } else {
      current += ch
    }
  }
  result.push(current.trim())
  return result
}

function parseCsvRows(raw: string): string[][] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .map(splitCsvLine)
}

export function BulkImportModal({
  kind,
  user,
  departments,
  categories,
  locations,
  onClose,
  onImported,
}: {
  kind: 'assets' | 'inventory'
  user: User
  departments: Department[]
  categories: Category[]
  locations: Location[]
  onClose: () => void
  onImported: (count: number) => void
}) {
  const defaultDept = user.departmentId || departments[0]?.id || ''
  const [departmentId, setDepartmentId] = useState(defaultDept)
  const [locationId, setLocationId] = useState(
    locations.find((l) => l.departmentId === defaultDept)?.id ?? locations[0]?.id ?? '',
  )
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  const [csvText, setCsvText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const deptLocations = locations.filter((l) => !departmentId || l.departmentId === departmentId)
  const effectiveLocations = deptLocations.length ? deptLocations : locations

  const parsedPreview = useMemo(() => {
    const rows = parseCsvRows(csvText)
    if (!rows.length) return []
    const first = rows[0].map((c) => c.toLowerCase())
    const hasHeader =
      first.some((c) => c.includes('name')) ||
      first.some((c) => c.includes('tag')) ||
      first.some((c) => c.includes('sku'))
    const dataRows = hasHeader ? rows.slice(1) : rows

    if (kind === 'assets') {
      return dataRows
        .map((cols) => {
          const assetTag = (cols[0] || '').trim()
          const name = (cols[1] || '').trim()
          const rawCond = (cols[2] || 'good').trim().toLowerCase()
          const condition: AssetCondition = (['new', 'good', 'fair', 'poor', 'damaged'].includes(rawCond)
            ? rawCond
            : 'good') as AssetCondition
          const serialNumber = (cols[3] || '').trim() || null
          const costNum = cols[4] ? Number(cols[4]) : null
          const purchaseCost = costNum !== null && !Number.isNaN(costNum) ? costNum : null
          const notes = (cols[5] || '').trim()
          return { assetTag, name, condition, serialNumber, purchaseCost, notes }
        })
        .filter((r) => r.assetTag.length >= 2 && r.name.length >= 2)
    }

    return dataRows
      .map((cols) => {
        const sku = (cols[0] || '').trim()
        const name = (cols[1] || '').trim()
        const quantity = Math.max(0, Math.trunc(Number(cols[2] || 0)))
        const minimumQuantity = Math.max(0, Math.trunc(Number(cols[3] || 5)))
        const unit = (cols[4] || 'units').trim() || 'units'
        const costNum = cols[5] ? Number(cols[5]) : null
        const unitCost = costNum !== null && !Number.isNaN(costNum) ? costNum : null
        const supplier = (cols[6] || '').trim()
        return { sku, name, quantity, minimumQuantity, unit, unitCost, supplier }
      })
      .filter((r) => r.sku.length >= 2 && r.name.length >= 2)
  }, [csvText, kind])

  function handleDownloadTemplate() {
    if (kind === 'assets') {
      downloadCsv(
        'unitrack-assets-import-template.csv',
        ['Asset Tag', 'Equipment Name', 'Condition (new/good/fair/poor/damaged)', 'Serial Number', 'Cost (USD)', 'Notes'],
        [
          ['LASU-CSC-2026-101', 'HP LaserJet Pro M404dn Printer', 'new', 'HP-M404-101', '420', 'Software lab shared printer'],
          ['LASU-CSC-2026-102', 'Logitech Rally Bar Conference Cam', 'good', 'LOG-RB-204', '1850', 'Seminar room unit'],
        ],
      )
    } else {
      downloadCsv(
        'unitrack-inventory-import-template.csv',
        ['SKU', 'Item Name', 'Quantity', 'Minimum Qty', 'Unit', 'Unit Cost (USD)', 'Supplier'],
        [
          ['LASU-PAPER-A4', 'Double A A4 Printing Paper (80gsm)', '30', '10', 'reams', '6.5', 'LASU Central Store'],
          ['LASU-MARKER-WB', 'Dry-Erase Whiteboard Markers (Pack/12)', '16', '8', 'packs', '9', 'Campus Stationery Supply'],
        ],
      )
    }
  }

  function handleFileUpload(file: File | undefined) {
    if (!file) return
    const reader = new FileReader()
    reader.onload = () => {
      setCsvText(String(reader.result || ''))
    }
    reader.readAsText(file)
  }

  async function handleImport() {
    if (!parsedPreview.length) {
      setError('Paste CSV rows or upload a valid CSV file first.')
      return
    }
    const cat = categories.find((c) => c.id === categoryId) ?? categories[0]
    const loc = locations.find((l) => l.id === locationId) ?? effectiveLocations[0]
    const dept = (user.isAdmin ? departmentId : user.departmentId) || loc?.departmentId || defaultDept
    if (!cat || !loc || !dept) {
      setError('Select a valid department, category, and location.')
      return
    }
    setBusy(true)
    setError('')
    try {
      if (kind === 'assets') {
        const rows = parsedPreview as Array<{
          assetTag: string
          name: string
          condition: AssetCondition
          serialNumber: string | null
          purchaseCost: number | null
          notes: string
        }>
        const count = await bulkImportAssets(
          user,
          rows.map((r) => ({
            ...r,
            categoryId: cat.id,
            categoryName: cat.name,
            locationId: loc.id,
            locationName: loc.name,
            departmentId: dept,
            purchaseDate: new Date().toISOString().slice(0, 10),
            warrantyExpiry: null,
          })),
        )
        onImported(count)
      } else {
        const rows = parsedPreview as Array<{
          sku: string
          name: string
          quantity: number
          minimumQuantity: number
          unit: string
          unitCost: number | null
          supplier: string
        }>
        const count = await bulkImportInventory(
          user,
          rows.map((r) => ({
            ...r,
            categoryId: cat.id,
            categoryName: cat.name,
            locationId: loc.id,
            locationName: loc.name,
            departmentId: dept,
          })),
        )
        onImported(count)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Batch import failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="bulk-import-title">
        <div className="modal-heading">
          <div>
            <h2 id="bulk-import-title">
              Digitize {kind === 'assets' ? 'assets' : 'stock supplies'} via CSV import
            </h2>
            <div className="detail-subline">
              <span>Migrate paper ledgers or spreadsheets into Firestore in one batch</span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <div className="modal-form">
          <div className="form-grid">
            {user.isAdmin && (
              <label className="field">
                Target department
                <select
                  value={departmentId}
                  onChange={(e) => {
                    const nextDept = e.target.value
                    setDepartmentId(nextDept)
                    const firstLoc = locations.find((l) => l.departmentId === nextDept)
                    if (firstLoc) setLocationId(firstLoc.id)
                  }}
                >
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="field">
              Default location / room
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                {effectiveLocations.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} {l.room ? `(${l.room})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Default category
              <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px', alignItems: 'center' }}>
            <button
              type="button"
              className="button button-subtle button-small"
              onClick={handleDownloadTemplate}
            >
              <ArrowDownRight size={14} /> Download sample CSV
            </button>
            <label className="button button-subtle button-small" style={{ cursor: 'pointer' }}>
              <Upload size={14} /> Upload .csv file
              <input
                type="file"
                accept=".csv,text/csv"
                style={{ display: 'none' }}
                onChange={(e) => handleFileUpload(e.target.files?.[0])}
              />
            </label>
            <span className="result-count" style={{ marginLeft: 'auto' }}>
              {parsedPreview.length} valid row{parsedPreview.length === 1 ? '' : 's'} detected
            </span>
          </div>

          <label className="field">
            Paste CSV rows ({kind === 'assets' ? 'Asset Tag, Name, Condition, Serial, Cost, Notes' : 'SKU, Name, Qty, Min Qty, Unit, Unit Cost, Supplier'})
            <textarea
              className="mono"
              rows={5}
              value={csvText}
              onChange={(e) => setCsvText(e.target.value)}
              placeholder={
                kind === 'assets'
                  ? 'LASU-CSC-2026-101, HP LaserJet Pro Printer, new, HP-101, 420, Lab 1'
                  : 'LASU-PAPER-A4, Double A A4 Paper, 30, 10, reams, 6.5, Central Store'
              }
            />
          </label>

          {error && <div className="form-error">{error}</div>}

          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="button button-primary"
              disabled={busy || !parsedPreview.length}
              onClick={() => void handleImport()}
            >
              {busy ? 'Importing…' : `Import ${parsedPreview.length} record${parsedPreview.length === 1 ? '' : 's'}`}
            </button>
          </div>
        </div>
      </section>
    </div>
  )
}
