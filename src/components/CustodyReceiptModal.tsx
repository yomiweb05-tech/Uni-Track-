import { Printer, ShieldCheck, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import type { Asset } from '../types'

export function CustodyReceiptModal({
  asset,
  departmentName,
  issuedByName,
  actionLabel,
  onClose,
}: {
  asset: Asset
  departmentName: string
  issuedByName: string
  actionLabel: string
  onClose: () => void
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const [timestamp] = useState(() =>
    new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date()),
  )

  return (
    <div
      className="modal-backdrop print-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <section className="modal print-modal" role="dialog" aria-modal="true" aria-labelledby="receipt-title">
        <div className="modal-heading no-print">
          <h2 id="receipt-title">Digital custody handover receipt</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <div className="custody-receipt-sheet" id="printable-asset-label">
          <div className="receipt-top">
            <div>
              <div className="asset-label-brand">unitrack</div>
              <div className="asset-label-dept">{departmentName || 'Lagos State University'}</div>
            </div>
            <span className="status-pill status-approved">
              <ShieldCheck size={14} style={{ marginRight: '4px' }} /> {actionLabel}
            </span>
          </div>

          <div className="receipt-grid">
            <div>
              <span>Asset Tag</span>
              <b className="mono">{asset.assetTag}</b>
            </div>
            <div>
              <span>Equipment</span>
              <b>{asset.name}</b>
            </div>
            <div>
              <span>Serial Number</span>
              <b className="mono">{asset.serialNumber || 'N/A'}</b>
            </div>
            <div>
              <span>Stationed Location</span>
              <b>{asset.locationName}</b>
            </div>
            <div>
              <span>Custodian</span>
              <b>{asset.assignedToName || 'Department Pool'}</b>
            </div>
            <div>
              <span>Expected Return</span>
              <b className="tabular-nums">{asset.dueDate || 'Long-term / Returned'}</b>
            </div>
            <div>
              <span>Recorded Condition</span>
              <b style={{ textTransform: 'capitalize' }}>{asset.condition}</b>
            </div>
            <div>
              <span>Authorized Officer</span>
              <b>{issuedByName}</b>
            </div>
          </div>

          <div className="receipt-footer">
            <span>Recorded: {timestamp}</span>
            <span>Custodian accepts accountability for safe custody & timely return.</span>
          </div>
        </div>

        <div className="modal-actions no-print" style={{ marginTop: '14px' }}>
          <button type="button" className="button button-subtle" onClick={onClose}>
            Done
          </button>
          <button type="button" className="button button-primary" onClick={() => window.print()}>
            <Printer size={15} /> Print / Save receipt
          </button>
        </div>
      </section>
    </div>
  )
}
