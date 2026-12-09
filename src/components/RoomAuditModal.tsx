import { AlertTriangle, CheckCircle2, HelpCircle, MapPin, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { verifyAssetInAudit } from '../firestoreService'
import type { Asset, Location, User } from '../types'

export function RoomAuditModal({
  location,
  assets,
  user,
  onClose,
}: {
  location: Location
  assets: Asset[]
  user: User
  onClose: () => void
}) {
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')
  const [today] = useState(() => new Date().toISOString().slice(0, 10))

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const roomAssets = useMemo(
    () => assets.filter((a) => a.locationId === location.id && a.status !== 'disposed'),
    [assets, location.id],
  )

  const verifiedTodayCount = roomAssets.filter((a) => a.lastAuditedAt === today).length

  async function handleOutcome(asset: Asset, outcome: 'verified' | 'missing' | 'damaged') {
    setBusyId(asset.id)
    setError('')
    try {
      await verifyAssetInAudit(user, asset, outcome)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Audit update failed.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="room-audit-title">
        <div className="modal-heading">
          <div>
            <h2 id="room-audit-title">Physical cycle count · {location.name}</h2>
            <div className="detail-subline">
              <MapPin size={13} />
              <span>{[location.building, location.room ? `Room ${location.room}` : ''].filter(Boolean).join(' · ') || 'Department facility'}</span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {verifiedTodayCount} of {roomAssets.length} verified today
              </span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        {error && <div className="form-error" style={{ marginBottom: '12px' }}>{error}</div>}

        <div className="audit-checklist">
          {roomAssets.map((asset) => {
            const isVerifiedToday = asset.lastAuditedAt === today
            const isBusy = busyId === asset.id
            return (
              <div className="audit-row" key={asset.id}>
                <div className="audit-row-info">
                  <div className="audit-row-title">
                    <span className="mono audit-tag">{asset.assetTag}</span>
                    <b>{asset.name}</b>
                  </div>
                  <div className="audit-row-meta">
                    <span>Status: {asset.status}</span>
                    {asset.assignedToName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>Custodian: {asset.assignedToName}</span>
                      </>
                    )}
                    <span aria-hidden="true">·</span>
                    <span className="tabular-nums">
                      {asset.lastAuditedAt
                        ? `Last verified ${asset.lastAuditedAt}${asset.lastAuditedBy ? ` by ${asset.lastAuditedBy}` : ''}`
                        : 'Never audited'}
                    </span>
                  </div>
                </div>
                <div className="row-actions">
                  <button
                    type="button"
                    disabled={isBusy}
                    className={`button button-small ${isVerifiedToday ? 'button-verified' : 'button-primary'}`}
                    onClick={() => void handleOutcome(asset, 'verified')}
                  >
                    <CheckCircle2 size={13} />
                    {isVerifiedToday ? 'Verified' : 'Verify present'}
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    title="Flag as damaged"
                    className="button button-subtle button-small"
                    onClick={() => void handleOutcome(asset, 'damaged')}
                  >
                    <AlertTriangle size={13} /> Damaged
                  </button>
                  <button
                    type="button"
                    disabled={isBusy}
                    title="Flag as missing"
                    className="button button-subtle button-small"
                    onClick={() => void handleOutcome(asset, 'missing')}
                  >
                    <HelpCircle size={13} /> Missing
                  </button>
                </div>
              </div>
            )
          })}
          {!roomAssets.length && (
            <div className="empty-state">
              <p>No active assets are assigned to this location yet.</p>
            </div>
          )}
        </div>

        <div className="modal-actions" style={{ marginTop: '14px' }}>
          <button type="button" className="button button-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </section>
    </div>
  )
}
