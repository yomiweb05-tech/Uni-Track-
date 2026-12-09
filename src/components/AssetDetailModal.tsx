import { Activity, Printer, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { updateAssetRecord } from '../firestoreService'
import type {
  ActivityRecord,
  Asset,
  AssetCondition,
  AssetStatus,
  Category,
  DirectoryUser,
  Location,
  User,
} from '../types'
import { getWarrantyState } from '../utils/warranty'

export function AssetDetailModal({
  asset,
  user,
  canEdit,
  categories,
  locations,
  users,
  activityLogs,
  onClose,
  onSaved,
  onPrintTag,
}: {
  asset: Asset
  user: User
  canEdit: boolean
  categories: Category[]
  locations: Location[]
  users: DirectoryUser[]
  activityLogs: ActivityRecord[]
  onClose: () => void
  onSaved: () => void
  onPrintTag: (asset: Asset) => void
}) {
  const [name, setName] = useState(asset.name)
  const [assetTag, setAssetTag] = useState(asset.assetTag)
  const [categoryId, setCategoryId] = useState(asset.categoryId)
  const [locationId, setLocationId] = useState(asset.locationId)
  const [status, setStatus] = useState<AssetStatus>(asset.status)
  const [condition, setCondition] = useState<AssetCondition>(asset.condition)
  const [assignedToId, setAssignedToId] = useState(asset.assignedToId ?? '')
  const [serialNumber, setSerialNumber] = useState(asset.serialNumber ?? '')
  const [purchaseDate, setPurchaseDate] = useState(asset.purchaseDate ?? '')
  const [purchaseCost, setPurchaseCost] = useState(asset.purchaseCost !== null ? String(asset.purchaseCost) : '')
  const [warrantyExpiry, setWarrantyExpiry] = useState(asset.warrantyExpiry ?? '')
  const [notes, setNotes] = useState(asset.notes ?? '')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const deptLocations = locations.filter((l) => l.departmentId === asset.departmentId)
  const deptUsers = users.filter((u) => u.departmentId === asset.departmentId && u.isActive)
  const assetHistory = activityLogs.filter((l) => l.entityId === asset.id).slice(0, 6)
  const warranty = getWarrantyState(asset.warrantyExpiry)

  async function handleSave(event: FormEvent) {
    event.preventDefault()
    if (!canEdit) return
    if (status === 'assigned' && !assignedToId) {
      setError('Select a custodian when marking an asset as assigned.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const cat = categories.find((c) => c.id === categoryId)
      const loc = locations.find((l) => l.id === locationId)
      const assignee = assignedToId ? deptUsers.find((u) => u.uid === assignedToId) : undefined

      await updateAssetRecord(user, asset, {
        name: name.trim(),
        assetTag: assetTag.trim(),
        categoryId,
        categoryName: cat?.name ?? asset.categoryName,
        locationId,
        locationName: loc?.name ?? asset.locationName,
        status,
        condition,
        assignedToId: status === 'available' ? null : assignedToId || null,
        assignedToName: status === 'available' ? null : assignee?.fullName ?? asset.assignedToName,
        purchaseDate: purchaseDate.trim() || null,
        purchaseCost: purchaseCost.trim() !== '' ? Number(purchaseCost) : null,
        warrantyExpiry: warrantyExpiry.trim() || null,
        serialNumber: serialNumber.trim() || null,
        notes: notes.trim(),
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asset could not be updated.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="asset-detail-title">
        <div className="modal-heading">
          <div>
            <h2 id="asset-detail-title">{asset.name}</h2>
            <div className="detail-subline">
              <span className="mono">{asset.assetTag}</span>
              <span aria-hidden="true">·</span>
              <span>{asset.locationName}</span>
              <span aria-hidden="true">·</span>
              <span className={`warranty-text warranty-${warranty.tone}`}>Warranty: {warranty.label}</span>
            </div>
          </div>
          <div className="modal-heading-actions">
            <button
              type="button"
              className="button button-subtle button-small"
              onClick={() => onPrintTag(asset)}
            >
              <Printer size={14} /> Print tag
            </button>
            <button className="icon-button" onClick={onClose} aria-label="Close dialog">
              <X size={19} />
            </button>
          </div>
        </div>

        <form className="modal-form" onSubmit={handleSave}>
          <div className="form-grid">
            <label className="field">
              Asset name
              <input
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                minLength={2}
                disabled={!canEdit}
              />
            </label>
            <label className="field">
              Asset tag
              <input
                className="mono"
                value={assetTag}
                onChange={(e) => setAssetTag(e.target.value)}
                required
                minLength={2}
                disabled={!canEdit}
              />
            </label>
            <label className="field">
              Category
              <select
                value={categoryId}
                onChange={(e) => setCategoryId(e.target.value)}
                disabled={!canEdit}
              >
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </label>
            <label className="field">
              Location
              <select
                value={locationId}
                onChange={(e) => setLocationId(e.target.value)}
                disabled={!canEdit}
              >
                {(deptLocations.length ? deptLocations : locations).map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}{l.room ? ` (${l.room})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Status
              <select
                value={status}
                onChange={(e) => {
                  const next = e.target.value as AssetStatus
                  setStatus(next)
                  if (next === 'available') setAssignedToId('')
                }}
                disabled={!canEdit}
              >
                <option value="available">Available</option>
                <option value="assigned">Assigned</option>
                <option value="maintenance">Maintenance</option>
                <option value="damaged">Damaged</option>
                <option value="missing">Missing</option>
                <option value="disposed">Disposed</option>
              </select>
            </label>
            <label className="field">
              Condition
              <select
                value={condition}
                onChange={(e) => setCondition(e.target.value as AssetCondition)}
                disabled={!canEdit}
              >
                <option value="new">New</option>
                <option value="good">Good</option>
                <option value="fair">Fair</option>
                <option value="poor">Poor</option>
                <option value="damaged">Damaged</option>
              </select>
            </label>
            <label className="field">
              Serial number
              <input
                className="mono"
                value={serialNumber}
                onChange={(e) => setSerialNumber(e.target.value)}
                placeholder="Manufacturer S/N"
                disabled={!canEdit}
              />
            </label>
            <label className="field">
              Purchase cost (USD)
              <input
                type="number"
                min="0"
                step="0.01"
                value={purchaseCost}
                onChange={(e) => setPurchaseCost(e.target.value)}
                placeholder="0.00"
                disabled={!canEdit}
              />
            </label>
            <label className="field">
              Purchase date
              <input
                type="date"
                value={purchaseDate}
                onChange={(e) => setPurchaseDate(e.target.value)}
                disabled={!canEdit}
              />
            </label>
            <label className="field">
              Warranty expiry
              <input
                type="date"
                value={warrantyExpiry}
                onChange={(e) => setWarrantyExpiry(e.target.value)}
                disabled={!canEdit}
              />
            </label>
          </div>

          {status === 'assigned' && (
            <label className="field">
              Custodian (assigned to)
              <select
                required
                value={assignedToId}
                onChange={(e) => setAssignedToId(e.target.value)}
                disabled={!canEdit}
              >
                <option value="">Select department custodian</option>
                {deptUsers.map((u) => (
                  <option key={u.uid} value={u.uid}>{u.fullName}</option>
                ))}
              </select>
            </label>
          )}

          <label className="field">
            Lifecycle & service notes
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Warranty details, calibration cycle, accessories included..."
              disabled={!canEdit}
            />
          </label>

          {assetHistory.length > 0 && (
            <div className="detail-history">
              <div className="detail-history-title">Recent asset history</div>
              <div className="detail-history-list">
                {assetHistory.map((item) => (
                  <div key={item.id} className="detail-history-row">
                    <Activity size={13} />
                    <span>{item.details}</span>
                    <time className="tabular-nums">{new Date(item.createdAt).toLocaleDateString()}</time>
                  </div>
                ))}
              </div>
            </div>
          )}

          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              {canEdit ? 'Cancel' : 'Close'}
            </button>
            {canEdit && (
              <button className="button button-primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
            )}
          </div>
        </form>
      </section>
    </div>
  )
}
