import {
  Activity,
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  FileCheck2,
  MapPin,
  Printer,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { flagAssetIncident, relocateAsset, updateAssetRecord } from '../firestoreService'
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
import { getDueState, getWarrantyState } from '../utils/warranty'
import type { CustodyMode } from './AssetCustodyModal'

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
  onOpenCustody,
  onOpenReceipt,
  onRequestAction,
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
  onOpenCustody: (asset: Asset, mode: CustodyMode) => void
  onOpenReceipt?: (asset: Asset) => void
  onRequestAction?: (asset: Asset, kind: 'return' | 'maintenance') => void
}) {
  const [name, setName] = useState(asset.name)
  const [assetTag, setAssetTag] = useState(asset.assetTag)
  const [categoryId, setCategoryId] = useState(asset.categoryId)
  const [locationId, setLocationId] = useState(asset.locationId)
  const [status, setStatus] = useState<AssetStatus>(asset.status)
  const [condition, setCondition] = useState<AssetCondition>(asset.condition)
  const [assignedToId, setAssignedToId] = useState(asset.assignedToId ?? '')
  const [dueDate, setDueDate] = useState(asset.dueDate ?? '')
  const [serialNumber, setSerialNumber] = useState(asset.serialNumber ?? '')
  const [purchaseDate, setPurchaseDate] = useState(asset.purchaseDate ?? '')
  const [purchaseCost, setPurchaseCost] = useState(asset.purchaseCost !== null ? String(asset.purchaseCost) : '')
  const [warrantyExpiry, setWarrantyExpiry] = useState(asset.warrantyExpiry ?? '')
  const [notes, setNotes] = useState(asset.notes ?? '')

  const [quickPanel, setQuickPanel] = useState<'none' | 'relocate' | 'incident'>('none')
  const [relocateLocId, setRelocateLocId] = useState(asset.locationId)
  const [relocateReason, setRelocateReason] = useState('')
  const [incidentType, setIncidentType] = useState<'damaged' | 'missing'>('damaged')
  const [incidentReason, setIncidentReason] = useState('')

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
  const selectableLocations = deptLocations.length ? deptLocations : locations
  const deptUsers = users.filter((u) => (u.departmentId === asset.departmentId || u.departmentId === '') && u.isActive)
  const assetHistory = activityLogs.filter((l) => l.entityId === asset.id).slice(0, 10)
  const currentLocationObj = locations.find((l) => l.id === asset.locationId)
  const warranty = getWarrantyState(asset.warrantyExpiry)
  const dueState = getDueState(asset.status, asset.dueDate)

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
        dueDate: status === 'assigned' ? dueDate.trim() || null : null,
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

  async function handleRelocateSubmit(event: FormEvent) {
    event.preventDefault()
    const targetLoc = selectableLocations.find((l) => l.id === relocateLocId)
    if (!targetLoc) {
      setError('Select a valid destination room.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await relocateAsset(user, asset, {
        locationId: targetLoc.id,
        locationName: targetLoc.name,
        reason: relocateReason,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Relocation failed.')
    } finally {
      setBusy(false)
    }
  }

  async function handleIncidentSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await flagAssetIncident(user, asset, {
        status: incidentType,
        condition: incidentType === 'damaged' ? 'damaged' : asset.condition,
        reason: incidentReason,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Incident report failed.')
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
              <span>
                <MapPin size={12} style={{ verticalAlign: 'text-bottom' }} /> {asset.locationName}
                {currentLocationObj?.building ? ` (${currentLocationObj.building}` : ''}
                {currentLocationObj?.room ? ` · Rm ${currentLocationObj.room}` : ''}
                {currentLocationObj?.building ? ')' : ''}
              </span>
              <span aria-hidden="true">·</span>
              <span className={`warranty-text warranty-${warranty.tone}`}>Warranty: {warranty.label}</span>
              {dueState.label && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className={`warranty-text warranty-${dueState.tone === 'overdue' ? 'expired' : dueState.tone}`}>
                    {dueState.label}
                  </span>
                </>
              )}
            </div>
            {asset.lastAuditedAt && (
              <div className="detail-subline" style={{ marginTop: '3px' }}>
                <CheckCircle2 size={12} />
                <span className="tabular-nums">
                  Last physical audit: {asset.lastAuditedAt}
                  {asset.lastAuditedBy ? ` by ${asset.lastAuditedBy}` : ''}
                </span>
              </div>
            )}
          </div>
          <div className="modal-heading-actions">
            {canEdit && asset.status === 'available' && (
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => onOpenCustody(asset, 'checkout')}
              >
                <ArrowLeftRight size={13} /> Check out
              </button>
            )}
            {canEdit && asset.status === 'assigned' && (
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => onOpenCustody(asset, 'return')}
              >
                <ArrowLeftRight size={13} /> Check in
              </button>
            )}
            {canEdit && (asset.status === 'maintenance' || asset.status === 'damaged') && (
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => onOpenCustody(asset, 'service')}
              >
                <Wrench size={13} /> Return to service
              </button>
            )}
            {canEdit && (
              <button
                type="button"
                className="button button-subtle button-small"
                onClick={() => setQuickPanel((p) => (p === 'relocate' ? 'none' : 'relocate'))}
              >
                <MapPin size={13} /> Relocate
              </button>
            )}
            {canEdit && asset.status !== 'disposed' && (
              <button
                type="button"
                className="button button-subtle button-small"
                onClick={() => setQuickPanel((p) => (p === 'incident' ? 'none' : 'incident'))}
              >
                <AlertTriangle size={13} /> Flag incident
              </button>
            )}
            {onOpenReceipt && asset.status === 'assigned' && (
              <button
                type="button"
                className="button button-subtle button-small"
                onClick={() => onOpenReceipt(asset)}
              >
                <FileCheck2 size={13} /> Custody slip
              </button>
            )}
            {!canEdit && onRequestAction && asset.assignedToId === user.uid && asset.status === 'assigned' && (
              <button
                type="button"
                className="button button-primary button-small"
                onClick={() => onRequestAction(asset, 'return')}
              >
                Request return
              </button>
            )}
            {!canEdit && onRequestAction && asset.status !== 'disposed' && asset.status !== 'missing' && user.role !== 'auditor' && (
              <button
                type="button"
                className="button button-subtle button-small"
                onClick={() => onRequestAction(asset, 'maintenance')}
              >
                Report issue
              </button>
            )}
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

        {canEdit && quickPanel === 'relocate' && (
          <form className="inline-action-strip" onSubmit={handleRelocateSubmit}>
            <div className="eyebrow" style={{ marginBottom: '8px' }}>ROOM TRANSFER & LOCATION LOG</div>
            <div className="form-grid">
              <label className="field">
                Destination room / facility
                <select value={relocateLocId} onChange={(e) => setRelocateLocId(e.target.value)}>
                  {selectableLocations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name} {l.room ? `(${l.room})` : ''}
                    </option>
                  ))}
                </select>
              </label>
              <label className="field">
                Transfer reason
                <input
                  required
                  minLength={3}
                  value={relocateReason}
                  onChange={(e) => setRelocateReason(e.target.value)}
                  placeholder="e.g. Moved to Lab B for CSC 402 practicals"
                />
              </label>
            </div>
            <div className="modal-actions" style={{ marginTop: '8px' }}>
              <button type="button" className="button button-subtle button-small" onClick={() => setQuickPanel('none')}>
                Close
              </button>
              <button className="button button-primary button-small" disabled={busy}>
                {busy ? 'Transferring…' : 'Confirm relocation'}
              </button>
            </div>
          </form>
        )}

        {canEdit && quickPanel === 'incident' && (
          <form className="inline-action-strip" onSubmit={handleIncidentSubmit}>
            <div className="eyebrow" style={{ marginBottom: '8px' }}>REPORT DAMAGE OR MISSING PROPERTY</div>
            <div className="form-grid">
              <label className="field">
                Incident type
                <select
                  value={incidentType}
                  onChange={(e) => setIncidentType(e.target.value as 'damaged' | 'missing')}
                >
                  <option value="damaged">Damaged / Out of order</option>
                  <option value="missing">Missing / Unaccounted for</option>
                </select>
              </label>
              <label className="field">
                Accountability & incident details
                <input
                  required
                  minLength={3}
                  value={incidentReason}
                  onChange={(e) => setIncidentReason(e.target.value)}
                  placeholder="e.g. Screen cracked or missing after room check"
                />
              </label>
            </div>
            <div className="modal-actions" style={{ marginTop: '8px' }}>
              <button type="button" className="button button-subtle button-small" onClick={() => setQuickPanel('none')}>
                Close
              </button>
              <button className="button button-primary button-small" disabled={busy}>
                {busy ? 'Logging…' : 'Record incident'}
              </button>
            </div>
          </form>
        )}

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
                {selectableLocations.map((l) => (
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
                  if (next === 'available') {
                    setAssignedToId('')
                    setDueDate('')
                  }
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
            <div className="form-grid">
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
              <label className="field">
                Return due date (optional)
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  disabled={!canEdit}
                />
              </label>
            </div>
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
              <div className="detail-history-title">Chain of custody & audit timeline</div>
              <div className="detail-history-list">
                {assetHistory.map((item) => (
                  <div key={item.id} className="detail-history-row">
                    <Activity size={13} />
                    <span>{item.details} ({item.actorName})</span>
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
