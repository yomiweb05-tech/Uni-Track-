import {
  ArrowLeftRight,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  FileCheck2,
  MapPin,
  Search,
  UserCheck,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  checkoutAsset,
  reallocateAsset,
  reviewRequest,
} from '../firestoreService'
import type {
  Asset,
  DirectoryUser,
  Location,
  RequestRecord,
  User,
} from '../types'
import { getDueState } from '../utils/warranty'
import type { CustodyMode } from './AssetCustodyModal'

function addDaysIso(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)
}

export function AssetAllocationPage({
  user,
  assets,
  locations,
  directoryUsers,
  requests,
  onInspectAsset,
  onOpenCustody,
  onOpenReceipt,
  onRefresh,
}: {
  user: User
  assets: Asset[]
  locations: Location[]
  directoryUsers: DirectoryUser[]
  requests: RequestRecord[]
  onInspectAsset: (asset: Asset) => void
  onOpenCustody: (asset: Asset, mode: CustodyMode) => void
  onOpenReceipt: (asset: Asset, actionLabel: string) => void
  onRefresh: () => void
}) {
  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const [tab, setTab] = useState<'active' | 'available' | 'requests'>('active')
  const [search, setSearch] = useState('')
  const [custodianFilter, setCustodianFilter] = useState('all')

  const availableAssets = useMemo(() => assets.filter((a) => a.status === 'available'), [assets])
  const assignedAssets = useMemo(() => assets.filter((a) => a.status === 'assigned'), [assets])
  const overdueAssets = useMemo(
    () => assignedAssets.filter((a) => getDueState(a.status, a.dueDate).isOverdue),
    [assignedAssets],
  )
  const allocationRequests = useMemo(
    () => requests.filter((r) => r.kind === 'asset' || r.kind === 'return'),
    [requests],
  )
  const pendingAllocRequests = useMemo(
    () => allocationRequests.filter((r) => r.status === 'pending'),
    [allocationRequests],
  )

  const activeUsers = useMemo(
    () => directoryUsers.filter((u) => u.isActive),
    [directoryUsers],
  )

  // Quick direct allocation form state
  const [selectedAssetId, setSelectedAssetId] = useState('')
  const [selectedCustodianId, setSelectedCustodianId] = useState('')
  const [selectedLocationId, setSelectedLocationId] = useState('')
  const [dueDate, setDueDate] = useState(() => addDaysIso(14))
  const [note, setNote] = useState('')
  const [busyAllocate, setBusyAllocate] = useState(false)
  const [error, setError] = useState('')

  // Reallocate / extend modal state
  const [reassignTarget, setReassignTarget] = useState<Asset | null>(null)
  const [busyReqId, setBusyReqId] = useState<string | null>(null)

  const chosenAsset = availableAssets.find((a) => a.id === selectedAssetId) ?? availableAssets[0] ?? null
  const scopedUsers = useMemo(() => {
    if (!chosenAsset) return activeUsers
    const matches = activeUsers.filter(
      (u) => u.departmentId === chosenAsset.departmentId || u.departmentId === '',
    )
    return matches.length ? matches : activeUsers
  }, [activeUsers, chosenAsset])
  const scopedLocations = useMemo(() => {
    if (!chosenAsset) return locations
    const matches = locations.filter((l) => l.departmentId === chosenAsset.departmentId)
    return matches.length ? matches : locations
  }, [chosenAsset, locations])

  const effectiveCustodianId = scopedUsers.some((u) => u.uid === selectedCustodianId)
    ? selectedCustodianId
    : scopedUsers[0]?.uid ?? user.uid
  const effectiveLocationId = scopedLocations.some((l) => l.id === selectedLocationId)
    ? selectedLocationId
    : chosenAsset?.locationId ?? scopedLocations[0]?.id ?? ''

  const filteredActive = useMemo(() => {
    const q = search.trim().toLowerCase()
    return assignedAssets.filter((a) => {
      if (custodianFilter === 'overdue' && !getDueState(a.status, a.dueDate).isOverdue) return false
      if (custodianFilter !== 'all' && custodianFilter !== 'overdue' && a.assignedToId !== custodianFilter) {
        return false
      }
      if (q) {
        const hay = `${a.assetTag} ${a.name} ${a.assignedToName ?? ''} ${a.locationName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [assignedAssets, custodianFilter, search])

  const filteredAvailable = useMemo(() => {
    const q = search.trim().toLowerCase()
    return availableAssets.filter((a) => {
      if (!q) return true
      return `${a.assetTag} ${a.name} ${a.categoryName} ${a.locationName}`.toLowerCase().includes(q)
    })
  }, [availableAssets, search])

  async function handleQuickAllocate(event: FormEvent) {
    event.preventDefault()
    if (!canEdit || !chosenAsset) return
    const assignee =
      scopedUsers.find((u) => u.uid === effectiveCustodianId) ??
      (effectiveCustodianId === user.uid ? { uid: user.uid, fullName: user.fullName } : null)
    const loc = scopedLocations.find((l) => l.id === effectiveLocationId) ?? {
      id: chosenAsset.locationId,
      name: chosenAsset.locationName,
    }
    if (!assignee) {
      setError('Select an active staff member or student to allocate equipment to.')
      return
    }
    setBusyAllocate(true)
    setError('')
    try {
      await checkoutAsset(user, chosenAsset, {
        custodianId: assignee.uid,
        custodianName: assignee.fullName,
        dueDate: dueDate.trim() || null,
        locationId: loc.id,
        locationName: loc.name,
        note: note.trim() || 'Allocated via Asset Allocation Desk',
      })
      setNote('')
      setSelectedAssetId('')
      onOpenReceipt(chosenAsset, 'Allocated')
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Allocation failed.')
    } finally {
      setBusyAllocate(false)
    }
  }

  async function handleRequestDecision(req: RequestRecord, decision: 'approved' | 'rejected') {
    setBusyReqId(req.id)
    setError('')
    try {
      await reviewRequest(
        user,
        req,
        decision,
        decision === 'approved'
          ? 'Allocated via Asset Allocation Desk'
          : 'Declined at Asset Allocation Desk',
        assets,
        [],
      )
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not process allocation request.')
    } finally {
      setBusyReqId(null)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">CUSTODY & ASSIGNMENT DESK</div>
          <h1>Asset Allocation</h1>
          <p>
            Assign available departmental equipment to staff, lecturers, students, or labs, manage return deadlines, transfer custody, and issue handover slips.
          </p>
        </div>
      </div>

      {error && <div className="error-banner">{error}</div>}

      <section className="metric-grid">
        <article className="metric-card">
          <div className="metric-icon green">
            <CheckCircle2 size={18} />
          </div>
          <div className="metric-label">Ready to allocate</div>
          <div className="metric-value tabular-nums">{availableAssets.length}</div>
          <div className="metric-note">Available in department pool</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon blue">
            <UserCheck size={18} />
          </div>
          <div className="metric-label">Active allocations</div>
          <div className="metric-value tabular-nums">{assignedAssets.length}</div>
          <div className="metric-note">Currently assigned to custodians</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon amber">
            <CalendarClock size={18} />
          </div>
          <div className="metric-label">Overdue returns</div>
          <div className="metric-value tabular-nums">{overdueAssets.length}</div>
          <div className="metric-note">Past expected return date</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon violet">
            <ClipboardList size={18} />
          </div>
          <div className="metric-label">Pending requests</div>
          <div className="metric-value tabular-nums">{pendingAllocRequests.length}</div>
          <div className="metric-note">Checkout & return requests waiting</div>
        </article>
      </section>

      {canEdit && (
        <section className="panel" style={{ padding: '20px', marginTop: '20px' }}>
          <div className="panel-heading">
            <div>
              <h3>Allocate equipment to custodian</h3>
              <p>Select available equipment, target custodian, operating room, and return deadline</p>
            </div>
          </div>

          {availableAssets.length ? (
            <form className="modal-form" style={{ marginTop: '12px' }} onSubmit={(e) => void handleQuickAllocate(e)}>
              <div className="form-grid">
                <label className="field">
                  Available asset
                  <select
                    required
                    value={chosenAsset?.id ?? ''}
                    onChange={(e) => {
                      setSelectedAssetId(e.target.value)
                      const next = availableAssets.find((a) => a.id === e.target.value)
                      if (next) setSelectedLocationId(next.locationId)
                    }}
                  >
                    {availableAssets.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.assetTag} · {a.name} ({a.locationName})
                      </option>
                    ))}
                  </select>
                </label>

                <label className="field">
                  Allocate to (custodian)
                  <select
                    required
                    value={effectiveCustodianId}
                    onChange={(e) => setSelectedCustodianId(e.target.value)}
                  >
                    {scopedUsers.map((u) => (
                      <option key={u.uid} value={u.uid}>
                        {u.fullName} ({u.role.replaceAll('_', ' ')})
                      </option>
                    ))}
                    {!scopedUsers.some((u) => u.uid === user.uid) && (
                      <option value={user.uid}>{user.fullName}</option>
                    )}
                  </select>
                </label>

                <label className="field">
                  Operating room / lab
                  <select
                    value={effectiveLocationId}
                    onChange={(e) => setSelectedLocationId(e.target.value)}
                  >
                    {scopedLocations.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name}{l.room ? ` (${l.room})` : ''}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="field">
                  <span>Return due date</span>
                  <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
                    <input
                      type="date"
                      value={dueDate}
                      onChange={(e) => setDueDate(e.target.value)}
                      style={{ flex: '1 1 150px' }}
                    />
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => setDueDate(addDaysIso(7))}
                    >
                      7d
                    </button>
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => setDueDate(addDaysIso(30))}
                    >
                      30d
                    </button>
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => setDueDate('')}
                    >
                      Long-term
                    </button>
                  </div>
                </div>
              </div>

              <div className="inline-allocation-footer">
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Allocation note (e.g. Issued for CSC 402 practicals with power adapter)"
                />
                <button type="submit" className="button button-primary" disabled={busyAllocate}>
                  <ArrowLeftRight size={15} /> {busyAllocate ? 'Allocating…' : 'Allocate & print slip'}
                </button>
              </div>
            </form>
          ) : (
            <p className="muted" style={{ marginTop: '10px', fontSize: '13px' }}>
              All equipment is currently allocated or in maintenance. Check in returned equipment below to make units available.
            </p>
          )}
        </section>
      )}

      <div className="toolbar" style={{ marginTop: '20px' }}>
        <div className="toolbar-left">
          <div className="segmented" role="tablist" aria-label="Allocation views">
            <button
              type="button"
              className={tab === 'active' ? 'seg-active' : ''}
              onClick={() => setTab('active')}
            >
              Active allocations ({assignedAssets.length})
            </button>
            <button
              type="button"
              className={tab === 'available' ? 'seg-active' : ''}
              onClick={() => setTab('available')}
            >
              Available pool ({availableAssets.length})
            </button>
            <button
              type="button"
              className={tab === 'requests' ? 'seg-active' : ''}
              onClick={() => setTab('requests')}
            >
              Allocation requests ({pendingAllocRequests.length} pending)
            </button>
          </div>

          {tab !== 'requests' && (
            <div className="search-field">
              <Search size={15} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search tag, asset, custodian, or room"
              />
            </div>
          )}

          {tab === 'active' && (
            <select
              className="filter-select"
              aria-label="Filter allocations by custodian or due status"
              value={custodianFilter}
              onChange={(e) => setCustodianFilter(e.target.value)}
            >
              <option value="all">All custodians</option>
              <option value="overdue">Overdue returns only ({overdueAssets.length})</option>
              {activeUsers.map((u) => (
                <option key={u.uid} value={u.uid}>
                  {u.fullName}
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      {tab === 'active' && (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>EQUIPMENT</th>
                <th>ALLOCATED TO</th>
                <th>OPERATING ROOM</th>
                <th>RETURN DUE</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {filteredActive.map((asset) => {
                const due = getDueState(asset.status, asset.dueDate)
                return (
                  <tr
                    key={asset.id}
                    className="clickable-row"
                    onClick={() => onInspectAsset(asset)}
                  >
                    <td>
                      <div className="entity-cell">
                        <span className="table-icon">
                          <ArrowLeftRight size={15} />
                        </span>
                        <span>
                          <b>{asset.name}</b>
                          <small className="mono">{asset.assetTag}</small>
                        </span>
                      </div>
                    </td>
                    <td>
                      <b>{asset.assignedToName || 'Custodian'}</b>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: '5px' }}>
                        <MapPin size={13} /> {asset.locationName}
                      </span>
                    </td>
                    <td>
                      {due.label ? (
                        <span className={`warranty-text warranty-${due.tone === 'overdue' ? 'expired' : due.tone}`}>
                          {due.label}
                        </span>
                      ) : (
                        <span className="muted">Long-term allocation</span>
                      )}
                    </td>
                    <td onClick={(e) => e.stopPropagation()}>
                      <div className="row-actions">
                        {canEdit && (
                          <>
                            <button
                              type="button"
                              className="button button-primary button-small"
                              onClick={() => onOpenCustody(asset, 'return')}
                            >
                              Check in
                            </button>
                            <button
                              type="button"
                              className="button button-subtle button-small"
                              onClick={() => setReassignTarget(asset)}
                            >
                              Reassign / Extend
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => onOpenReceipt(asset, 'Allocated')}
                          title="Print custody handover slip"
                        >
                          <FileCheck2 size={13} />
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {!filteredActive.length && (
                <tr>
                  <td colSpan={5}>
                    <div className="empty-state">
                      <UserCheck size={20} />
                      <p>No active equipment allocations match your filter.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'available' && (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>EQUIPMENT</th>
                <th>CATEGORY</th>
                <th>STORAGE ROOM</th>
                <th>CONDITION</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {filteredAvailable.map((asset) => (
                <tr
                  key={asset.id}
                  className="clickable-row"
                  onClick={() => onInspectAsset(asset)}
                >
                  <td>
                    <div className="entity-cell">
                      <span className="table-icon">
                        <CheckCircle2 size={15} />
                      </span>
                      <span>
                        <b>{asset.name}</b>
                        <small className="mono">{asset.assetTag}</small>
                      </span>
                    </div>
                  </td>
                  <td>{asset.categoryName}</td>
                  <td>{asset.locationName}</td>
                  <td style={{ textTransform: 'capitalize' }}>{asset.condition}</td>
                  {canEdit && (
                    <td onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        className="button button-primary button-small"
                        onClick={() => onOpenCustody(asset, 'checkout')}
                      >
                        <ArrowLeftRight size={13} /> Allocate
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!filteredAvailable.length && (
                <tr>
                  <td colSpan={canEdit ? 5 : 4}>
                    <div className="empty-state">
                      <CheckCircle2 size={20} />
                      <p>No unallocated equipment available right now.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'requests' && (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>REQUEST</th>
                <th>TYPE</th>
                <th>REQUESTER</th>
                <th>DATE</th>
                <th>STATUS</th>
                {canEdit && <th>ACTION</th>}
              </tr>
            </thead>
            <tbody>
              {allocationRequests.map((req) => (
                <tr key={req.id}>
                  <td>
                    <b>{req.subject}</b>
                    {req.note && <small style={{ display: 'block', color: '#7a798a' }}>{req.note}</small>}
                  </td>
                  <td style={{ textTransform: 'capitalize' }}>{req.kind}</td>
                  <td>{req.requesterName}</td>
                  <td className="tabular-nums">{new Date(req.createdAt).toLocaleDateString()}</td>
                  <td>
                    <span className={`status-pill status-${req.status}`}>{req.status}</span>
                  </td>
                  {canEdit && (
                    <td>
                      {req.status === 'pending' ? (
                        <div className="row-actions">
                          <button
                            type="button"
                            disabled={busyReqId === req.id}
                            className="action-button approve"
                            title="Approve allocation / return"
                            onClick={() => void handleRequestDecision(req, 'approved')}
                          >
                            <Check size={16} />
                          </button>
                          <button
                            type="button"
                            disabled={busyReqId === req.id}
                            className="action-button reject"
                            title="Decline request"
                            onClick={() => void handleRequestDecision(req, 'rejected')}
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ) : (
                        <span className="muted">
                          {req.reviewedByName ? `By ${req.reviewedByName}` : 'Reviewed'}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!allocationRequests.length && (
                <tr>
                  <td colSpan={canEdit ? 6 : 5}>
                    <div className="empty-state">
                      <ClipboardList size={20} />
                      <p>No equipment allocation or return requests submitted yet.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {reassignTarget && (
        <ReallocateModal
          user={user}
          asset={reassignTarget}
          locations={locations}
          users={directoryUsers}
          onClose={() => setReassignTarget(null)}
          onSaved={() => {
            const target = reassignTarget
            setReassignTarget(null)
            onOpenReceipt(target, 'Reallocated')
            onRefresh()
          }}
        />
      )}
    </>
  )
}

function ReallocateModal({
  user,
  asset,
  locations,
  users,
  onClose,
  onSaved,
}: {
  user: User
  asset: Asset
  locations: Location[]
  users: DirectoryUser[]
  onClose: () => void
  onSaved: () => void
}) {
  const deptUsers = users.filter((u) => (u.departmentId === asset.departmentId || u.departmentId === '') && u.isActive)
  const deptLocations = locations.filter((l) => l.departmentId === asset.departmentId)
  const selectableLocs = deptLocations.length ? deptLocations : locations

  const [custodianId, setCustodianId] = useState(asset.assignedToId || deptUsers[0]?.uid || user.uid)
  const [locationId, setLocationId] = useState(asset.locationId || selectableLocs[0]?.id || '')
  const [dueDate, setDueDate] = useState(asset.dueDate || addDaysIso(14))
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    const assignee =
      deptUsers.find((u) => u.uid === custodianId) ??
      (custodianId === user.uid ? { uid: user.uid, fullName: user.fullName } : null)
    const loc = selectableLocs.find((l) => l.id === locationId) ?? {
      id: asset.locationId,
      name: asset.locationName,
    }
    if (!assignee) {
      setError('Select an active custodian.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await reallocateAsset(user, asset, {
        custodianId: assignee.uid,
        custodianName: assignee.fullName,
        dueDate: dueDate.trim() || null,
        locationId: loc.id,
        locationName: loc.name,
        note,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reallocation failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="reallocate-modal-title">
        <div className="modal-heading">
          <div>
            <h2 id="reallocate-modal-title">Reassign or extend allocation</h2>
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

        <form className="modal-form" onSubmit={(e) => void submit(e)}>
          <label className="field">
            Assigned custodian
            <select value={custodianId} onChange={(e) => setCustodianId(e.target.value)}>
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
          <div className="form-grid">
            <label className="field">
              Operating location / room
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                {selectableLocs.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name}{l.room ? ` (${l.room})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Updated return due date
              <input type="date" value={dueDate} onChange={(e) => setDueDate(e.target.value)} />
            </label>
          </div>
          <label className="field">
            Transfer / extension reason
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Extended for final-year project lab evaluation"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Confirm update'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
