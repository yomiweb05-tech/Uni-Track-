import {
  AlertTriangle,
  ArrowLeftRight,
  CheckCircle2,
  MapPin,
  Printer,
  QrCode,
  Search,
  Wrench,
  X,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { verifyAssetInAudit } from '../firestoreService'
import type { Asset, Location, User } from '../types'
import { getDueState } from '../utils/warranty'
import type { CustodyMode } from './AssetCustodyModal'

export function QuickScanModal({
  user,
  assets,
  locations,
  canEdit,
  onClose,
  onOpenDetail,
  onOpenCustody,
  onPrintTag,
  onRequestAction,
}: {
  user: User
  assets: Asset[]
  locations: Location[]
  canEdit: boolean
  onClose: () => void
  onOpenDetail: (asset: Asset) => void
  onOpenCustody: (asset: Asset, mode: CustodyMode) => void
  onPrintTag: (asset: Asset) => void
  onRequestAction: (asset: Asset, kind: 'asset' | 'return' | 'maintenance') => void
}) {
  const [scanInput, setScanInput] = useState('')
  const [busyVerify, setBusyVerify] = useState(false)
  const [verifiedBanner, setVerifiedBanner] = useState('')
  const [error, setError] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    inputRef.current?.focus()
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const matches = useMemo(() => {
    const q = scanInput.trim().toLowerCase()
    if (!q) return assets.slice(0, 6)
    const exact = assets.filter(
      (a) =>
        a.assetTag.toLowerCase() === q ||
        (a.serialNumber && a.serialNumber.toLowerCase() === q),
    )
    if (exact.length) return exact
    return assets
      .filter((a) =>
        `${a.assetTag} ${a.serialNumber ?? ''} ${a.name} ${a.locationName} ${a.assignedToName ?? ''}`
          .toLowerCase()
          .includes(q),
      )
      .slice(0, 8)
  }, [assets, scanInput])

  const activeMatch = matches.length === 1 || (scanInput.trim() && matches[0]?.assetTag.toLowerCase() === scanInput.trim().toLowerCase())
    ? matches[0]
    : null

  async function handleQuickVerify(asset: Asset) {
    setBusyVerify(true)
    setError('')
    setVerifiedBanner('')
    try {
      await verifyAssetInAudit(user, asset, 'verified', 'Verified via quick tag scan')
      setVerifiedBanner(`Verified ${asset.assetTag} physically present in ${asset.locationName}.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.')
    } finally {
      setBusyVerify(false)
    }
  }

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section className="modal modal-wide" role="dialog" aria-modal="true" aria-labelledby="scan-modal-title">
        <div className="modal-heading">
          <div>
            <h2 id="scan-modal-title">Digital tag scanner & instant locator</h2>
            <div className="detail-subline">
              <QrCode size={13} />
              <span>Scan barcode with a USB scanner or type an asset tag, serial number, or room</span>
            </div>
          </div>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <div className="search-field" style={{ width: '100%' }}>
          <Search size={16} />
          <input
            ref={inputRef}
            className="mono"
            value={scanInput}
            onChange={(e) => {
              setScanInput(e.target.value)
              setVerifiedBanner('')
              setError('')
            }}
            placeholder="Scan or enter Asset Tag (e.g. LASU-CSC-2026-001) or Serial #"
          />
          {scanInput && (
            <button
              type="button"
              className="icon-button"
              style={{ width: '24px', height: '24px', minWidth: '24px', minHeight: '24px' }}
              onClick={() => setScanInput('')}
              aria-label="Clear scan input"
            >
              <X size={13} />
            </button>
          )}
        </div>

        {verifiedBanner && (
          <div className="bootstrap-banner" style={{ marginTop: '12px', marginBottom: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <CheckCircle2 size={16} style={{ color: '#15803d', flexShrink: 0 }} />
              <span style={{ fontSize: '13px', fontWeight: 600, color: '#166534' }}>{verifiedBanner}</span>
            </div>
          </div>
        )}
        {error && <div className="form-error" style={{ marginTop: '12px' }}>{error}</div>}

        {activeMatch ? (
          (() => {
            const locObj = locations.find((l) => l.id === activeMatch.locationId)
            const due = getDueState(activeMatch.status, activeMatch.dueDate)
            return (
              <div className="scan-focus-card" style={{ marginTop: '14px' }}>
                <div className="scan-focus-top">
                  <div>
                    <span className="mono audit-tag">{activeMatch.assetTag}</span>
                    <h3>{activeMatch.name}</h3>
                  </div>
                  <span className={`status-pill status-${activeMatch.status}`}>{activeMatch.status}</span>
                </div>

                <div className="scan-facts-grid">
                  <div>
                    <span>Current location</span>
                    <b>
                      <MapPin size={13} /> {activeMatch.locationName}
                    </b>
                    <small>
                      {[locObj?.building, locObj?.room ? `Room ${locObj.room}` : ''].filter(Boolean).join(' · ') || 'Department facility'}
                    </small>
                  </div>
                  <div>
                    <span>Current custodian</span>
                    <b>{activeMatch.assignedToName || 'In department storage'}</b>
                    <small>{due.label || (activeMatch.serialNumber ? `S/N ${activeMatch.serialNumber}` : 'Ready in pool')}</small>
                  </div>
                  <div>
                    <span>Condition & verification</span>
                    <b style={{ textTransform: 'capitalize' }}>{activeMatch.condition}</b>
                    <small>
                      {activeMatch.lastAuditedAt ? `Verified ${activeMatch.lastAuditedAt}` : 'Not audited yet'}
                    </small>
                  </div>
                </div>

                <div className="row-actions" style={{ marginTop: '14px' }}>
                  {canEdit && activeMatch.status === 'available' && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => onOpenCustody(activeMatch, 'checkout')}
                    >
                      <ArrowLeftRight size={13} /> Check out
                    </button>
                  )}
                  {canEdit && activeMatch.status === 'assigned' && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => onOpenCustody(activeMatch, 'return')}
                    >
                      <ArrowLeftRight size={13} /> Check in
                    </button>
                  )}
                  {canEdit && (activeMatch.status === 'maintenance' || activeMatch.status === 'damaged') && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => onOpenCustody(activeMatch, 'service')}
                    >
                      <Wrench size={13} /> Return to service
                    </button>
                  )}
                  {canEdit && (
                    <button
                      type="button"
                      disabled={busyVerify}
                      className="button button-subtle button-small"
                      onClick={() => void handleQuickVerify(activeMatch)}
                    >
                      <CheckCircle2 size={13} /> {busyVerify ? 'Verifying…' : 'Verify present'}
                    </button>
                  )}
                  {!canEdit && activeMatch.status === 'available' && user.role !== 'auditor' && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => onRequestAction(activeMatch, 'asset')}
                    >
                      Request checkout
                    </button>
                  )}
                  {!canEdit && activeMatch.status === 'assigned' && activeMatch.assignedToId === user.uid && (
                    <button
                      type="button"
                      className="button button-primary button-small"
                      onClick={() => onRequestAction(activeMatch, 'return')}
                    >
                      Request return
                    </button>
                  )}
                  {!canEdit && user.role !== 'auditor' && activeMatch.status !== 'disposed' && (
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => onRequestAction(activeMatch, 'maintenance')}
                    >
                      <AlertTriangle size={13} /> Report issue
                    </button>
                  )}
                  <button
                    type="button"
                    className="button button-subtle button-small"
                    onClick={() => onPrintTag(activeMatch)}
                  >
                    <Printer size={13} /> Print tag
                  </button>
                  <button
                    type="button"
                    className="button button-subtle button-small"
                    onClick={() => onOpenDetail(activeMatch)}
                  >
                    Relocate / Full record
                  </button>
                </div>
              </div>
            )
          })()
        ) : (
          <div className="audit-checklist" style={{ marginTop: '14px', maxHeight: '300px' }}>
            {matches.map((asset) => (
              <div
                key={asset.id}
                className="audit-row clickable-row"
                onClick={() => setScanInput(asset.assetTag)}
              >
                <div className="audit-row-info">
                  <div className="audit-row-title">
                    <span className="mono audit-tag">{asset.assetTag}</span>
                    <b>{asset.name}</b>
                  </div>
                  <div className="audit-row-meta">
                    <span>{asset.locationName}</span>
                    <span aria-hidden="true">·</span>
                    <span>{asset.assignedToName ? `Custodian: ${asset.assignedToName}` : 'Department pool'}</span>
                  </div>
                </div>
                <span className={`status-pill status-${asset.status}`}>{asset.status}</span>
              </div>
            ))}
            {!matches.length && (
              <div className="empty-state">
                <p>No asset matches "{scanInput}". Check the tag or register a new asset.</p>
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  )
}
