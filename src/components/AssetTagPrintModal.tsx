import { Printer, X } from 'lucide-react'
import { useEffect } from 'react'
import type { Asset, Department } from '../types'

function buildBarcodeBars(code: string): number[] {
  const bars: number[] = []
  const text = code.trim() || 'UNITRACK'
  for (let i = 0; i < text.length; i++) {
    const ch = text.charCodeAt(i)
    bars.push(((ch >> 4) & 3) + 1)
    bars.push(((ch >> 2) & 3) + 1)
    bars.push((ch & 3) + 1)
  }
  return bars
}

function BarcodeLabelCard({
  asset,
  departmentName,
}: {
  asset: Asset
  departmentName: string
}) {
  const bars = buildBarcodeBars(asset.assetTag)
  let x = 0
  const rects: Array<{ x: number; w: number }> = []
  bars.forEach((width, index) => {
    if (index % 2 === 0) {
      rects.push({ x, w: width * 1.6 })
    }
    x += width * 1.6 + 1.4
  })

  return (
    <div className="asset-label-card">
      <div className="asset-label-header">
        <span className="asset-label-brand">unitrack</span>
        <span className="asset-label-dept">{departmentName || 'University Asset'}</span>
      </div>
      <div className="asset-label-name">{asset.name}</div>
      <div className="asset-label-meta">
        <span>{asset.locationName}</span>
        <span aria-hidden="true">·</span>
        <span>{asset.categoryName}</span>
        {asset.serialNumber && (
          <>
            <span aria-hidden="true">·</span>
            <span className="mono">S/N {asset.serialNumber}</span>
          </>
        )}
      </div>
      <div className="asset-label-barcode-wrap">
        <svg
          viewBox={`0 0 ${Math.max(120, Math.ceil(x))} 38`}
          className="asset-label-barcode"
          role="img"
          aria-label={`Barcode for ${asset.assetTag}`}
        >
          {rects.map((bar, idx) => (
            <rect key={idx} x={bar.x} y={0} width={bar.w} height={38} fill="#1f1e2e" />
          ))}
        </svg>
        <div className="asset-label-tag mono">{asset.assetTag}</div>
      </div>
    </div>
  )
}

export function AssetTagPrintModal({
  assets,
  departments,
  fallbackDepartmentName,
  onClose,
}: {
  assets: Asset[]
  departments: Department[]
  fallbackDepartmentName: string
  onClose: () => void
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  const isBatch = assets.length > 1

  return (
    <div
      className="modal-backdrop print-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section
        className={`modal ${isBatch ? 'modal-wide' : 'print-modal'}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby="print-tag-title"
      >
        <div className="modal-heading no-print">
          <h2 id="print-tag-title">
            {isBatch ? `Printable asset labels (${assets.length})` : 'Printable asset tag'}
          </h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>

        <div
          className={`asset-label-sheet ${isBatch ? 'asset-label-grid' : ''}`}
          id="printable-asset-label"
        >
          {assets.map((asset) => {
            const deptName =
              departments.find((d) => d.id === asset.departmentId)?.name ?? fallbackDepartmentName
            return (
              <BarcodeLabelCard key={asset.id} asset={asset} departmentName={deptName} />
            )
          })}
        </div>

        <div className="modal-actions no-print" style={{ marginTop: '14px' }}>
          <button type="button" className="button button-subtle" onClick={onClose}>
            Close
          </button>
          <button
            type="button"
            className="button button-primary"
            onClick={() => window.print()}
          >
            <Printer size={15} /> {isBatch ? `Print ${assets.length} labels` : 'Print label'}
          </button>
        </div>
      </section>
    </div>
  )
}
