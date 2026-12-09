import { X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { checkoutAsset, completeAssetMaintenance, returnAsset } from '../firestoreService'
import type { Asset, AssetCondition, DirectoryUser, Location, User } from '../types'

export type CustodyMode = 'checkout' | 'return' | 'service'

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

export function AssetCustodyModal({
  mode,
  asset,
  user,
  locations,
  users,
  onClose,
  onCompleted,
}: {
  mode: CustodyMode
  asset: Asset
  user: User
  locations: Location[]
  users: DirectoryUser[]
  onClose: () => void
  onCompleted: () => void
}) {
  const deptLocations = locations.filter((l) => l.departmentId === asset.departmentId)
  const selectableLocations = deptLocations.length ? deptLocations : locations
  const deptUsers = users.filter((u) => (u.departmentId === asset.departmentId || u.departmentId === '') && u.isActive)

  const [custodianId, setCustodianId] = useState(deptUsers[0]?.uid ?? user.uid)
  const [dueDate, setDueDate] = useState(mode === 'checkout' ? addDaysIso(14) : '')
  const [locationId, setLocationId] = useState(asset.locationId)
  const [condition, setCondition] = useState<AssetCondition>(asset.condition)
  const [returnStatus, setReturnStatus] = useState<'available' | 'maintenance' | 'damaged'>('available')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const loc = selectableLocations.find((l) => l.id === locationId) ?? {
        id: asset.locationId,
        name: asset.locationName,
      }

      if (mode === 'checkout') {
        const assignee = deptUsers.find((u) => u.uid === custodianId)
        if (!assignee) {
          setError('Select an active department member as custodian.')
          setBusy(false)
          return
        }
        await checkoutAsset(user, asset, {
          custodianId: assignee.uid,
          custodianName: assignee.fullName,
          dueDate: dueDate.trim() || null,
          locationId: loc.id,
          locationName: loc.name,
          note,
        })
      } else if (mode === 'return') {
        await returnAsset(user, asset, {
          condition,
          nextStatus: returnStatus,
          locationId: loc.id,
          locationName: loc.name,
          note,
        })
      } else {
        await completeAssetMaintenance(user, asset, {
          condition,
          locationId: loc.id,
          locationName: loc.name,
          note,
        })
      }
      onCompleted()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Custody action failed.')
    } finally {
      setBusy(false)
    }
  }

  const title =
    mode === 'checkout'
      ? 'Check out equipment'
      : mode === 'return'
        ? 'Check in returned equipment'
        : 'Return equipment to service'

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="custody-modal-title">
        <div className="modal-heading">
          <div>
            <h2 id="custody-modal-title">{title}</h2>
            <div className="detail-subline">
              <span className="mono">{asset.assetTag}</span>
              <span aria-hidden="true">·</span>
              <span>{asset.name}</span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <form className="modal-form" onSubmit={submit}>
          {mode === 'checkout' && (
            <>
              <label className="field">
                Assign custodian
                <select required value={custodianId} onChange={(e) => setCustodianId(e.target.value)}>
                  {deptUsers.map((u) => (
                    <option key={u.uid} value={u.uid}>
                      {u.fullName}
                    </option>
                  ))}
                  {!deptUsers.some((u) => u.uid === user.uid) && (
                    <option value={user.uid}>{user.fullName}</option>
                  )}
                </select>
              </label>

              <div className="field">
                <span>Expected return date</span>
                <div className="due-presets">
                  {[
                    { label: '7 days', days: 7 },
                    { label: '14 days', days: 14 },
                    { label: '30 days', days: 30 },
                  ].map((preset) => (
                    <button
                      key={preset.days}
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => setDueDate(addDaysIso(preset.days))}
                    >
                      {preset.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="button button-subtle button-small"
                    onClick={() => setDueDate('')}
                  >
                    Long-term
                  </button>
                </div>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                />
              </div>
            </>
          )}

          {mode === 'return' && (
            <>
              <p className="muted modal-intro">
                Currently assigned to <b>{asset.assignedToName || 'Custodian'}</b>
                {asset.dueDate ? ` (due ${asset.dueDate})` : ''}.
              </p>
              <div className="form-grid">
                <label className="field">
                  Condition on return
                  <select value={condition} onChange={(e) => setCondition(e.target.value as AssetCondition)}>
                    <option value="new">New</option>
                    <option value="good">Good</option>
                    <option value="fair">Fair</option>
                    <option value="poor">Poor</option>
                    <option value="damaged">Damaged</option>
                  </select>
                </label>
                <label className="field">
                  Post-return status
                  <select
                    value={returnStatus}
                    onChange={(e) => setReturnStatus(e.target.value as typeof returnStatus)}
                  >
                    <option value="available">Available for checkout</option>
                    <option value="maintenance">Needs maintenance</option>
                    <option value="damaged">Damaged / out of service</option>
                  </select>
                </label>
              </div>
            </>
          )}

          {mode === 'service' && (
            <label className="field">
              Post-service condition
              <select value={condition} onChange={(e) => setCondition(e.target.value as AssetCondition)}>
                <option value="good">Good — tested & ready</option>
                <option value="fair">Fair — operational</option>
                <option value="new">Like new</option>
                <option value="poor">Poor — limited use</option>
              </select>
            </label>
          )}

          <label className="field">
            {mode === 'checkout' ? 'Operating location / room' : 'Storage location / room'}
            <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
              {selectableLocations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                  {l.room ? ` (${l.room})` : ''}
                </option>
              ))}
            </select>
          </label>

          <label className="field">
            {mode === 'checkout' ? 'Checkout note (optional)' : mode === 'return' ? 'Inspection note (optional)' : 'Repair / calibration summary'}
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'checkout'
                  ? 'e.g. Issued with charger and carrying sleeve for CS-402 lab'
                  : mode === 'return'
                    ? 'e.g. All accessories verified, battery healthy'
                    : 'e.g. Replaced lamp module and recalibrated optics'
              }
            />
          </label>

          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" disabled={busy}>
              {busy
                ? 'Saving…'
                : mode === 'checkout'
                  ? 'Confirm check-out'
                  : mode === 'return'
                    ? 'Confirm check-in'
                    : 'Return to service'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
