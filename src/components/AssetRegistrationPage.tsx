import {
  ArrowLeftRight,
  CheckCircle2,
  Printer,
  QrCode,
  Sparkles,
  Tag,
  Upload,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { createAsset } from '../firestoreService'
import type {
  Asset,
  AssetCondition,
  Category,
  Department,
  Location,
  User,
} from '../types'
import { BulkImportModal } from './BulkImportModal'

function suggestNextTag(
  departmentId: string,
  departments: Department[],
  assets: Asset[],
): string {
  const deptCode =
    departments.find((d) => d.id === departmentId)?.code?.toUpperCase() || 'LASU'
  const year = new Date().getFullYear()
  const prefix = `LASU-${deptCode}-${year}-`
  let maxSeq = 0
  for (const a of assets) {
    if (a.assetTag.toUpperCase().startsWith(prefix)) {
      const tail = Number(a.assetTag.slice(prefix.length))
      if (!Number.isNaN(tail) && tail > maxSeq) {
        maxSeq = tail
      }
    }
  }
  const fallbackSeq = assets.filter((a) => a.departmentId === departmentId).length + 1
  const next = Math.max(maxSeq + 1, fallbackSeq)
  return `${prefix}${String(next).padStart(3, '0')}`
}

export function AssetRegistrationPage({
  user,
  assets,
  categories,
  locations,
  departments,
  onInspectAsset,
  onPrintTag,
  onOpenAllocation,
  onRefresh,
}: {
  user: User
  assets: Asset[]
  categories: Category[]
  locations: Location[]
  departments: Department[]
  onInspectAsset: (asset: Asset) => void
  onPrintTag: (asset: Asset) => void
  onOpenAllocation: (asset: Asset) => void
  onRefresh: () => void
}) {
  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)
  const defaultDept = user.departmentId || departments[0]?.id || ''

  const [departmentId, setDepartmentId] = useState(defaultDept)
  const [name, setName] = useState('')
  const [assetTag, setAssetTag] = useState(() =>
    suggestNextTag(defaultDept, departments, assets),
  )
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '')
  const [locationId, setLocationId] = useState(
    () =>
      locations.find((l) => l.departmentId === defaultDept)?.id ??
      locations[0]?.id ??
      '',
  )
  const [condition, setCondition] = useState<AssetCondition>('new')
  const [serialNumber, setSerialNumber] = useState('')
  const [purchaseDate, setPurchaseDate] = useState(() =>
    new Date().toISOString().slice(0, 10),
  )
  const [purchaseCost, setPurchaseCost] = useState('')
  const [warrantyExpiry, setWarrantyExpiry] = useState('')
  const [notes, setNotes] = useState('')

  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [lastRegistered, setLastRegistered] = useState<Asset | null>(null)
  const [importOpen, setImportOpen] = useState(false)

  const effectiveDeptId = user.isAdmin ? departmentId || defaultDept : user.departmentId || defaultDept
  const deptLocations = useMemo(() => {
    const matches = locations.filter((l) => !effectiveDeptId || l.departmentId === effectiveDeptId)
    return matches.length ? matches : locations
  }, [effectiveDeptId, locations])

  const effectiveCategoryId = categories.some((c) => c.id === categoryId)
    ? categoryId
    : categories[0]?.id ?? ''
  const effectiveLocationId = deptLocations.some((l) => l.id === locationId)
    ? locationId
    : deptLocations[0]?.id ?? ''

  const duplicateTagMatch = useMemo(() => {
    const clean = assetTag.trim().toLowerCase()
    if (!clean) return null
    return assets.find((a) => a.assetTag.trim().toLowerCase() === clean) ?? null
  }, [assetTag, assets])

  const recentRegistrations = useMemo(
    () =>
      [...assets]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 12),
    [assets],
  )

  function handleDeptChange(nextDeptId: string) {
    setDepartmentId(nextDeptId)
    const firstLoc = locations.find((l) => l.departmentId === nextDeptId)
    if (firstLoc) setLocationId(firstLoc.id)
    setAssetTag(suggestNextTag(nextDeptId, departments, assets))
  }

  async function submitRegistration(event: FormEvent, printImmediately = false) {
    event.preventDefault()
    if (!canEdit) return
    setError('')

    const cat = categories.find((c) => c.id === effectiveCategoryId)
    const loc = deptLocations.find((l) => l.id === effectiveLocationId) ?? locations[0]
    if (!cat || !loc || !effectiveDeptId) {
      setError('Select a valid department, category, and storage room.')
      return
    }
    if (assetTag.trim().length < 2 || name.trim().length < 2) {
      setError('Enter both an equipment name and a valid asset tag.')
      return
    }
    if (duplicateTagMatch) {
      setError(`Asset tag ${assetTag.trim()} is already registered to "${duplicateTagMatch.name}".`)
      return
    }

    setBusy(true)
    try {
      const created = await createAsset(user, {
        assetTag: assetTag.trim(),
        name: name.trim(),
        categoryId: cat.id,
        categoryName: cat.name,
        locationId: loc.id,
        locationName: loc.name,
        departmentId: effectiveDeptId,
        condition,
        purchaseDate: purchaseDate.trim() || null,
        purchaseCost: purchaseCost.trim() !== '' ? Number(purchaseCost) : null,
        warrantyExpiry: warrantyExpiry.trim() || null,
        serialNumber: serialNumber.trim() || null,
        notes: notes.trim(),
      })
      setLastRegistered(created)
      setName('')
      setSerialNumber('')
      setPurchaseCost('')
      setWarrantyExpiry('')
      setNotes('')
      setAssetTag(suggestNextTag(effectiveDeptId, departments, [created, ...assets]))
      onRefresh()
      if (printImmediately) {
        onPrintTag(created)
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asset could not be registered.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">DIGITAL INTAKE & BARCODE TAGGING</div>
          <h1>Asset Registration</h1>
          <p>
            Register new departmental equipment with standardized LASU asset tags, serial numbers, room placement, and instant barcode labels.
          </p>
        </div>
        {canEdit && (
          <div className="page-heading-actions">
            <button type="button" className="button button-subtle" onClick={() => setImportOpen(true)}>
              <Upload size={15} /> Batch CSV import
            </button>
          </div>
        )}
      </div>

      {lastRegistered && (
        <div className="bootstrap-banner" style={{ marginBottom: '18px' }}>
          <div>
            <h3>
              <CheckCircle2 size={16} style={{ verticalAlign: 'text-bottom', marginRight: '6px', color: '#2a9c76' }} />
              Registered {lastRegistered.name} ({lastRegistered.assetTag})
            </h3>
            <p>
              Stationed in {lastRegistered.locationName}. Print a physical barcode tag or allocate it to a custodian now.
            </p>
          </div>
          <div className="row-actions">
            <button
              type="button"
              className="button button-subtle"
              onClick={() => onPrintTag(lastRegistered)}
            >
              <Printer size={15} /> Print barcode tag
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => onOpenAllocation(lastRegistered)}
            >
              <ArrowLeftRight size={15} /> Allocate asset
            </button>
          </div>
        </div>
      )}

      {canEdit ? (
        <section className="panel" style={{ padding: '22px' }}>
          <div className="panel-heading">
            <div>
              <h3>New equipment intake</h3>
              <p>Every saved item enters the live register, audit ledger, and barcode label queue</p>
            </div>
            <button
              type="button"
              className="button button-subtle button-small"
              onClick={() => setAssetTag(suggestNextTag(effectiveDeptId, departments, assets))}
            >
              <Sparkles size={14} /> Auto-generate tag
            </button>
          </div>

          <form className="modal-form" style={{ marginTop: '14px' }} onSubmit={(e) => void submitRegistration(e, false)}>
            <div className="form-grid">
              <label className="field">
                Equipment name
                <input
                  required
                  minLength={2}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Keysight Digital Oscilloscope 100MHz"
                />
              </label>

              <label className="field">
                Asset tag (unique barcode ID)
                <input
                  required
                  minLength={2}
                  className="mono"
                  value={assetTag}
                  onChange={(e) => setAssetTag(e.target.value)}
                  placeholder="LASU-CSC-2026-001"
                />
                {duplicateTagMatch && (
                  <small className="form-error">
                    Tag already exists on {duplicateTagMatch.name}
                  </small>
                )}
              </label>

              {user.isAdmin && (
                <label className="field">
                  Department / Faculty unit
                  <select
                    value={effectiveDeptId}
                    onChange={(e) => handleDeptChange(e.target.value)}
                  >
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name} ({d.code})
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <label className="field">
                Category
                <select
                  required
                  value={effectiveCategoryId}
                  onChange={(e) => setCategoryId(e.target.value)}
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Initial room / lab location
                <select
                  required
                  value={effectiveLocationId}
                  onChange={(e) => setLocationId(e.target.value)}
                >
                  {deptLocations.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name}
                      {l.room ? ` (Room ${l.room})` : ''}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                Intake condition
                <select
                  value={condition}
                  onChange={(e) => setCondition(e.target.value as AssetCondition)}
                >
                  <option value="new">New — factory sealed / fresh intake</option>
                  <option value="good">Good — tested & operational</option>
                  <option value="fair">Fair — functional with minor wear</option>
                  <option value="poor">Poor — needs attention soon</option>
                  <option value="damaged">Damaged — requires immediate repair</option>
                </select>
              </label>

              <label className="field">
                Manufacturer serial number
                <input
                  className="mono"
                  value={serialNumber}
                  onChange={(e) => setSerialNumber(e.target.value)}
                  placeholder="e.g. SN-2026-88412"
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
                />
              </label>

              <label className="field">
                Purchase / intake date
                <input
                  type="date"
                  value={purchaseDate}
                  onChange={(e) => setPurchaseDate(e.target.value)}
                />
              </label>

              <label className="field">
                Warranty expiration date
                <input
                  type="date"
                  value={warrantyExpiry}
                  onChange={(e) => setWarrantyExpiry(e.target.value)}
                />
              </label>
            </div>

            <label className="field">
              Accessories, grant code, or commissioning notes
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="e.g. TETFund 2026 batch, includes power brick and calibration certificate"
              />
            </label>

            {error && <div className="form-error">{error}</div>}

            <div className="modal-actions">
              <button
                type="button"
                className="button button-subtle"
                disabled={busy || Boolean(duplicateTagMatch)}
                onClick={(e) => void submitRegistration(e, true)}
              >
                <QrCode size={15} /> Register & print tag
              </button>
              <button
                type="submit"
                className="button button-primary"
                disabled={busy || Boolean(duplicateTagMatch)}
              >
                <Tag size={15} /> {busy ? 'Registering…' : 'Register asset'}
              </button>
            </div>
          </form>
        </section>
      ) : (
        <section className="panel" style={{ padding: '20px', marginBottom: '16px' }}>
          <h3 style={{ margin: '0 0 6px', fontSize: '15px' }}>Read-only registration register</h3>
          <p className="muted" style={{ margin: 0, fontSize: '13px' }}>
            Only Inventory Officers and Department Administrators can register new assets. You can inspect newly registered items below.
          </p>
        </section>
      )}

      <section className="panel table-panel" style={{ marginTop: '20px' }}>
        <div className="panel-heading" style={{ padding: '18px 20px 8px' }}>
          <div>
            <h3>Recently registered equipment</h3>
            <p>Latest entries added to the departmental asset registry</p>
          </div>
          <span className="result-count">{assets.length} total assets</span>
        </div>
        <table>
          <thead>
            <tr>
              <th>ASSET TAG & MODEL</th>
              <th>CATEGORY</th>
              <th>STATIONED ROOM</th>
              <th>SERIAL / VALUE</th>
              <th>STATUS</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {recentRegistrations.map((asset) => {
              const locObj = locations.find((l) => l.id === asset.locationId)
              return (
                <tr
                  key={asset.id}
                  className="clickable-row"
                  onClick={() => onInspectAsset(asset)}
                >
                  <td>
                    <div className="entity-cell">
                      <span className="table-icon">
                        <Tag size={15} />
                      </span>
                      <span>
                        <b>{asset.name}</b>
                        <small className="mono">{asset.assetTag}</small>
                      </span>
                    </div>
                  </td>
                  <td>{asset.categoryName}</td>
                  <td>
                    <b>{asset.locationName}</b>
                    {locObj?.room && <small style={{ display: 'block', color: '#7a798a' }}>Room {locObj.room}</small>}
                  </td>
                  <td className="tabular-nums">
                    <span>{asset.serialNumber || '—'}</span>
                    {typeof asset.purchaseCost === 'number' && (
                      <small style={{ display: 'block', color: '#7a798a' }}>
                        ${asset.purchaseCost.toLocaleString()}
                      </small>
                    )}
                  </td>
                  <td>
                    <span className={`status-pill status-${asset.status}`}>{asset.status}</span>
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      {canEdit && asset.status === 'available' && (
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => onOpenAllocation(asset)}
                        >
                          <ArrowLeftRight size={13} /> Allocate
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => onPrintTag(asset)}
                        title="Print barcode label"
                      >
                        <Printer size={13} />
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {!recentRegistrations.length && (
              <tr>
                <td colSpan={6}>
                  <div className="empty-state">
                    <Tag size={20} />
                    <p>No assets registered yet. Use the intake form above to register your first asset.</p>
                  </div>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>

      {importOpen && (
        <BulkImportModal
          kind="assets"
          user={user}
          departments={departments}
          categories={categories}
          locations={locations}
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false)
            onRefresh()
          }}
        />
      )}
    </>
  )
}
