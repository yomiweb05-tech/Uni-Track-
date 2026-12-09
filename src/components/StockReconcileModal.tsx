import { CheckCircle2, ClipboardCheck, Search, X } from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { reconcileInventoryStock } from '../firestoreService'
import type { InventoryItem, User } from '../types'

export function StockReconcileModal({
  user,
  items,
  onClose,
  onReconciled,
}: {
  user: User
  items: InventoryItem[]
  onClose: () => void
  onReconciled: (adjustedCount: number) => void
}) {
  const [search, setSearch] = useState('')
  const [counts, setCounts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {}
    for (const item of items) {
      init[item.id] = String(item.quantity)
    }
    return init
  })
  const [reasons, setReasons] = useState<Record<string, string>>({})
  const [defaultReason, setDefaultReason] = useState('Physical cycle count variance')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const shownItems = useMemo(() => {
    const q = search.trim().toLowerCase()
    if (!q) return items
    return items.filter((i) =>
      `${i.name} ${i.sku} ${i.locationName}`.toLowerCase().includes(q),
    )
  }, [items, search])

  const pendingChanges = useMemo(
    () =>
      items
        .map((item) => {
          const parsed = Math.max(0, Math.trunc(Number(counts[item.id] ?? item.quantity)))
          const delta = Number.isNaN(parsed) ? 0 : parsed - item.quantity
          return {
            item,
            countedQty: Number.isNaN(parsed) ? item.quantity : parsed,
            delta,
            reason: (reasons[item.id] ?? defaultReason).trim(),
          }
        })
        .filter((c) => c.delta !== 0),
    [counts, defaultReason, items, reasons],
  )

  const netValueVariance = useMemo(
    () =>
      pendingChanges.reduce(
        (sum, c) => sum + c.delta * (c.item.unitCost ?? 0),
        0,
      ),
    [pendingChanges],
  )

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!pendingChanges.length) {
      onClose()
      return
    }
    setBusy(true)
    setError('')
    try {
      const updated = await reconcileInventoryStock(
        user,
        pendingChanges.map((c) => ({
          item: c.item,
          countedQty: c.countedQty,
          reason: c.reason || defaultReason,
        })),
      )
      onReconciled(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock reconciliation failed.')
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
      <section className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="reconcile-title">
        <div className="modal-heading">
          <div>
            <h2 id="reconcile-title">Physical stock cycle-count reconciliation</h2>
            <div className="detail-subline">
              <ClipboardCheck size={13} />
              <span>Compare physical shelf counts with system records and post verified ledger adjustments</span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <form className="modal-form" onSubmit={submit}>
          <div className="form-grid">
            <div className="search-field" style={{ width: '100%' }}>
              <Search size={15} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter SKUs by name, code, or room"
              />
            </div>
            <label className="field">
              Default variance reason
              <input
                value={defaultReason}
                onChange={(e) => setDefaultReason(e.target.value)}
                required
                minLength={3}
                placeholder="e.g. Q2 physical shelf audit"
              />
            </label>
          </div>

          <div className="audit-checklist" style={{ maxHeight: '320px' }}>
            {shownItems.map((item) => {
              const rawVal = counts[item.id] ?? String(item.quantity)
              const counted = Math.max(0, Math.trunc(Number(rawVal)))
              const delta = Number.isNaN(counted) ? 0 : counted - item.quantity
              return (
                <div className="audit-row" key={item.id}>
                  <div className="audit-row-info">
                    <div className="audit-row-title">
                      <span className="mono audit-tag">{item.sku}</span>
                      <b>{item.name}</b>
                    </div>
                    <div className="audit-row-meta">
                      <span>{item.locationName}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">
                        System expected: <b>{item.quantity} {item.unit}</b>
                      </span>
                      {delta !== 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className={delta > 0 ? 'delta-in' : 'delta-out'}>
                            Variance: {delta > 0 ? `+${delta}` : delta} {item.unit}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="number"
                      min="0"
                      aria-label={`Physical count for ${item.name}`}
                      style={{ width: '88px', minHeight: '36px', padding: '0 10px', border: '1px solid #e4e3ec', borderRadius: '7px' }}
                      value={rawVal}
                      onChange={(e) =>
                        setCounts((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                    />
                    {delta !== 0 && (
                      <input
                        aria-label={`Variance reason for ${item.name}`}
                        style={{ width: '150px', minHeight: '36px', padding: '0 10px', border: '1px solid #e4e3ec', borderRadius: '7px', fontSize: '12px' }}
                        value={reasons[item.id] ?? ''}
                        onChange={(e) =>
                          setReasons((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder="Variance note"
                      />
                    )}
                  </div>
                </div>
              )
            })}
          </div>

          <div className="inventory-summary" style={{ marginBottom: 0 }}>
            <span>
              <CheckCircle2 size={15} style={{ verticalAlign: 'text-bottom', color: '#7664dd' }} />{' '}
              <b>{pendingChanges.length}</b> SKU{pendingChanges.length === 1 ? '' : 's'} with count variance
            </span>
            <span className="tabular-nums">
              Net valuation delta:{' '}
              <b className={netValueVariance >= 0 ? 'delta-in' : 'delta-out'}>
                {netValueVariance >= 0 ? `+$${netValueVariance.toFixed(2)}` : `-$${Math.abs(netValueVariance).toFixed(2)}`}
              </b>
            </span>
          </div>

          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" disabled={busy}>
              {busy
                ? 'Reconciling…'
                : pendingChanges.length
                  ? `Apply ${pendingChanges.length} adjustment${pendingChanges.length === 1 ? '' : 's'}`
                  : 'All counts match'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
