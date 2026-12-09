import {
  Activity,
  AlertTriangle,
  ArrowUpRight,
  Boxes,
  ClipboardList,
  Clock,
  GraduationCap,
  MapPin,
  PackageCheck,
  Plus,
  Search,
  Tag,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { ActivityRecord, Asset, InventoryItem, Location, RequestKind, RequestRecord, User } from '../types'
import { getDueState } from '../utils/warranty'

export function StudentPortalPage({
  user,
  assets,
  inventory,
  locations,
  requests,
  activityLogs,
  onOpenRequestModal,
}: {
  user: User
  assets: Asset[]
  inventory: InventoryItem[]
  locations: Location[]
  requests: RequestRecord[]
  activityLogs: ActivityRecord[]
  onOpenRequestModal: (kind?: RequestKind, subjectId?: string) => void
}) {
  const [activityFilter, setActivityFilter] = useState<'all' | 'mine' | 'assets' | 'inventory' | 'audits'>('all')
  const [activitySearch, setActivitySearch] = useState('')
  const [catalogSearch, setCatalogSearch] = useState('')
  const [locationFilter, setLocationFilter] = useState('all')
  const [catalogTab, setCatalogTab] = useState<'equipment' | 'supplies'>('equipment')

  const myBorrowedAssets = useMemo(
    () => assets.filter((a) => a.status === 'assigned' && a.assignedToId === user.uid),
    [assets, user.uid],
  )

  const myRequests = useMemo(
    () => requests.filter((r) => r.requesterId === user.uid),
    [requests, user.uid],
  )

  const myPendingCount = useMemo(
    () => myRequests.filter((r) => r.status === 'pending').length,
    [myRequests],
  )

  const myOverdueCount = useMemo(
    () => myBorrowedAssets.filter((a) => getDueState(a.status, a.dueDate).isOverdue).length,
    [myBorrowedAssets],
  )

  const formatLocation = (locationId: string, fallback: string) => {
    const loc = locations.find((l) => l.id === locationId)
    if (!loc) return fallback
    return [loc.name, loc.room ? `Rm ${loc.room}` : ''].filter(Boolean).join(' · ')
  }

  const availableEquipment = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    return assets
      .filter((a) => a.status === 'available')
      .filter((a) => locationFilter === 'all' || a.locationId === locationFilter)
      .filter((a) =>
        !q ||
        `${a.name} ${a.assetTag} ${a.categoryName} ${a.locationName}`.toLowerCase().includes(q),
      )
  }, [assets, catalogSearch, locationFilter])

  const availableSupplies = useMemo(() => {
    const q = catalogSearch.trim().toLowerCase()
    return inventory
      .filter((i) => i.quantity > 0)
      .filter((i) => locationFilter === 'all' || i.locationId === locationFilter)
      .filter((i) =>
        !q ||
        `${i.name} ${i.sku} ${i.categoryName} ${i.locationName}`.toLowerCase().includes(q),
      )
  }, [catalogSearch, inventory, locationFilter])

  const filteredActivities = useMemo(() => {
    const q = activitySearch.trim().toLowerCase()
    return activityLogs.filter((log) => {
      if (activityFilter === 'mine' && log.actorId !== user.uid) return false
      if (
        activityFilter === 'assets' &&
        !['asset', 'request'].includes(log.entityType) &&
        !log.action.startsWith('asset.')
      ) {
        return false
      }
      if (activityFilter === 'inventory' && log.entityType !== 'inventory_item') return false
      if (
        activityFilter === 'audits' &&
        log.action !== 'asset.verified' &&
        log.action !== 'asset.discrepancy'
      ) {
        return false
      }
      if (q) {
        const hay = `${log.actorName} ${log.details} ${log.action} ${log.entityType}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [activityFilter, activityLogs, activitySearch, user.uid])

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">STUDENT SELF-SERVICE</div>
          <h1>Student portal</h1>
          <p>
            Track your borrowed equipment, locate gear by lab or room, report faults quickly, and follow department activities.
          </p>
        </div>
        {user.role !== 'auditor' && (
          <div className="page-heading-actions">
            <button
              type="button"
              className="button button-subtle"
              onClick={() => onOpenRequestModal('maintenance', '')}
            >
              <AlertTriangle size={16} /> Report damaged gear
            </button>
            <button
              type="button"
              className="button button-primary"
              onClick={() => onOpenRequestModal('asset', '')}
            >
              <Plus size={16} /> New borrow request
            </button>
          </div>
        )}
      </div>

      {myOverdueCount > 0 && (
        <div className="error-banner" role="alert">
          <b>Overdue custody alert:</b> You have {myOverdueCount} borrowed item{myOverdueCount === 1 ? '' : 's'} past the return due date. Submit a return request immediately to maintain clearance.
        </div>
      )}

      <section className="metric-grid">
        <article className="metric-card">
          <div className="metric-icon violet">
            <GraduationCap size={18} />
          </div>
          <div className="metric-label">My borrowed gear</div>
          <div className="metric-value tabular-nums">{myBorrowedAssets.length}</div>
          <div className="metric-note">
            {myOverdueCount > 0 ? `${myOverdueCount} past return due date` : 'Currently in your custody'}
          </div>
        </article>

        <article className="metric-card">
          <div className="metric-icon amber">
            <Clock size={18} />
          </div>
          <div className="metric-label">My pending requests</div>
          <div className="metric-value tabular-nums">{myPendingCount}</div>
          <div className="metric-note">
            {myRequests.length} total submitted requests
          </div>
        </article>

        <article className="metric-card">
          <div className="metric-icon green">
            <PackageCheck size={18} />
          </div>
          <div className="metric-label">Ready to borrow</div>
          <div className="metric-value tabular-nums">
            {assets.filter((a) => a.status === 'available').length}
          </div>
          <div className="metric-note">Available across {locations.length} lab locations</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon blue">
            <Activity size={18} />
          </div>
          <div className="metric-label">Department events</div>
          <div className="metric-value tabular-nums">{activityLogs.length}</div>
          <div className="metric-note">Checkouts, returns, stock & audits</div>
        </article>
      </section>

      <div className="student-grid">
        <section className="panel student-section">
          <div className="panel-heading">
            <div>
              <h3>My borrowed equipment</h3>
              <p>Equipment currently checked out under your name</p>
            </div>
            <span className="result-count">{myBorrowedAssets.length} items</span>
          </div>

          <div className="student-list">
            {myBorrowedAssets.map((asset) => {
              const due = getDueState(asset.status, asset.dueDate)
              return (
                <div className="student-row" key={asset.id}>
                  <div className="student-row-main">
                    <span className="table-icon">
                      <Tag size={15} />
                    </span>
                    <div className="student-row-copy">
                      <b>{asset.name}</b>
                      <div className="student-meta">
                        <span className="mono">{asset.assetTag}</span>
                        <span aria-hidden="true">·</span>
                        <span>{formatLocation(asset.locationId, asset.locationName)}</span>
                        {due.label && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className={`warranty-text warranty-${due.tone === 'overdue' ? 'expired' : due.tone}`}>
                              {due.label}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>
                  {user.role !== 'auditor' && (
                    <div className="row-actions">
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => onOpenRequestModal('return', asset.id)}
                      >
                        Request return
                      </button>
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => onOpenRequestModal('maintenance', asset.id)}
                      >
                        Report issue
                      </button>
                    </div>
                  )}
                </div>
              )
            })}
            {!myBorrowedAssets.length && (
              <div className="empty-state">
                <p>You have no equipment checked out right now.</p>
                {user.role !== 'auditor' && (
                  <button
                    type="button"
                    className="button button-subtle button-small"
                    onClick={() => onOpenRequestModal('asset', '')}
                  >
                    Request equipment checkout
                  </button>
                )}
              </div>
            )}
          </div>
        </section>

        <section className="panel student-section">
          <div className="panel-heading">
            <div>
              <h3>My request status</h3>
              <p>Track approvals, pickup notes, and returned items</p>
            </div>
            <span className="result-count">{myRequests.length} requests</span>
          </div>

          <div className="student-list">
            {myRequests.slice(0, 8).map((req) => (
              <div className="student-row" key={req.id}>
                <div className="student-row-main">
                  <span className="table-icon table-icon-amber">
                    <ClipboardList size={15} />
                  </span>
                  <div className="student-row-copy">
                    <b>{req.subject}</b>
                    <div className="student-meta">
                      <span style={{ textTransform: 'capitalize' }}>{req.kind}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">Qty {req.quantity}</span>
                      <span aria-hidden="true">·</span>
                      <span className="tabular-nums">{new Date(req.createdAt).toLocaleDateString()}</span>
                      {req.reviewNote && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>Note: {req.reviewNote}</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
                <span className={`status-pill status-${req.status}`}>{req.status}</span>
              </div>
            ))}
            {!myRequests.length && (
              <div className="empty-state">
                <p>You have not submitted any requests yet.</p>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className="panel student-section" style={{ marginTop: '16px' }}>
        <div className="panel-heading">
          <div>
            <h3>Locate available gear & lab supplies</h3>
            <p>Find exact buildings and rooms where department equipment or consumables are stored</p>
          </div>
          <div className="segmented" role="tablist" aria-label="Catalog tab">
            <button
              type="button"
              className={catalogTab === 'equipment' ? 'seg-active' : ''}
              onClick={() => setCatalogTab('equipment')}
            >
              Equipment ({availableEquipment.length})
            </button>
            <button
              type="button"
              className={catalogTab === 'supplies' ? 'seg-active' : ''}
              onClick={() => setCatalogTab('supplies')}
            >
              Lab supplies ({availableSupplies.length})
            </button>
          </div>
        </div>

        <div className="toolbar" style={{ marginTop: '12px', marginBottom: '10px' }}>
          <div className="toolbar-left">
            <div className="search-field">
              <Search size={15} />
              <input
                value={catalogSearch}
                onChange={(e) => setCatalogSearch(e.target.value)}
                placeholder={
                  catalogTab === 'equipment'
                    ? 'Filter available equipment by name, tag, or room'
                    : 'Filter supplies by name, SKU, or room'
                }
              />
            </div>
            <select
              className="filter-select"
              aria-label="Filter catalog by lab or room"
              value={locationFilter}
              onChange={(e) => setLocationFilter(e.target.value)}
            >
              <option value="all">All rooms & labs</option>
              {locations.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name} {l.room ? `(${l.room})` : ''}
                </option>
              ))}
            </select>
          </div>
          <span className="result-count">
            {catalogTab === 'equipment' ? `${availableEquipment.length} available` : `${availableSupplies.length} in stock`}
          </span>
        </div>

        <div className="student-catalog-grid">
          {catalogTab === 'equipment'
            ? availableEquipment.slice(0, 12).map((asset) => {
                const loc = locations.find((l) => l.id === asset.locationId)
                return (
                  <div className="catalog-card" key={asset.id}>
                    <div className="catalog-card-top">
                      <span className="mono audit-tag">{asset.assetTag}</span>
                      <span className="status-pill status-available">Available</span>
                    </div>
                    <b>{asset.name}</b>
                    <div className="student-meta">
                      <span>{asset.categoryName}</span>
                    </div>
                    <div className="student-meta">
                      <MapPin size={12} />
                      <span>
                        {asset.locationName}
                        {loc?.building ? ` · ${loc.building}` : ''}
                        {loc?.room ? ` (${loc.room})` : ''}
                      </span>
                    </div>
                    {user.role !== 'auditor' && (
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        style={{ marginTop: '10px', alignSelf: 'flex-start' }}
                        onClick={() => onOpenRequestModal('asset', asset.id)}
                      >
                        Request checkout <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                )
              })
            : availableSupplies.slice(0, 12).map((item) => {
                const loc = locations.find((l) => l.id === item.locationId)
                return (
                  <div className="catalog-card" key={item.id}>
                    <div className="catalog-card-top">
                      <span className="mono audit-tag">{item.sku}</span>
                      <span className="tabular-nums status-pill status-ok">
                        {item.quantity} {item.unit}
                      </span>
                    </div>
                    <b>{item.name}</b>
                    <div className="student-meta">
                      <span>{item.categoryName}</span>
                    </div>
                    <div className="student-meta">
                      <MapPin size={12} />
                      <span>
                        {item.locationName}
                        {loc?.room ? ` (${loc.room})` : ''}
                      </span>
                    </div>
                    {user.role !== 'auditor' && (
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        style={{ marginTop: '10px', alignSelf: 'flex-start' }}
                        onClick={() => onOpenRequestModal('inventory', item.id)}
                      >
                        Request supply <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                )
              })}
        </div>

        {((catalogTab === 'equipment' && !availableEquipment.length) ||
          (catalogTab === 'supplies' && !availableSupplies.length)) && (
          <div className="empty-state">
            <Boxes size={18} />
            <p>No matching {catalogTab === 'equipment' ? 'equipment' : 'consumables'} available right now.</p>
          </div>
        )}
      </section>

      <section className="panel activity-panel" style={{ marginTop: '16px' }}>
        <div className="panel-heading">
          <div>
            <h3>Track department activities</h3>
            <p>Check equipment checkouts, returns, stock movements, and room audits across your department</p>
          </div>
          <span className="result-count">{filteredActivities.length} events</span>
        </div>

        <div className="toolbar" style={{ marginBottom: '12px' }}>
          <div className="toolbar-left">
            <div className="search-field">
              <Search size={15} />
              <input
                value={activitySearch}
                onChange={(e) => setActivitySearch(e.target.value)}
                placeholder="Search activity by person, item, or action"
              />
            </div>
            <div className="segmented" role="tablist" aria-label="Activity filter">
              {[
                { id: 'all', label: 'All activities' },
                { id: 'mine', label: 'My activity' },
                { id: 'assets', label: 'Checkouts & requests' },
                { id: 'inventory', label: 'Stock updates' },
                { id: 'audits', label: 'Room audits' },
              ].map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  className={activityFilter === tab.id ? 'seg-active' : ''}
                  onClick={() => setActivityFilter(tab.id as typeof activityFilter)}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredActivities.length ? (
          <div className="activity-list">
            {filteredActivities.map((row) => (
              <div className="activity-row" key={row.id}>
                <div className="activity-mark">
                  <Activity size={15} />
                </div>
                <div className="activity-copy">
                  <b>{row.details || row.action.replaceAll('.', ' ')}</b>
                  <span>
                    {row.actorName} · {row.entityType.replaceAll('_', ' ')} · {row.action}
                  </span>
                </div>
                <time className="tabular-nums">
                  {new Date(row.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
                </time>
              </div>
            ))}
          </div>
        ) : (
          <div className="empty-state">
            <p>No department activities match this filter.</p>
          </div>
        )}
      </section>
    </>
  )
}
