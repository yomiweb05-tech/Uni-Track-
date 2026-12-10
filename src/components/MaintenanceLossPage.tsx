import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  CheckCircle2,
  ClipboardList,
  HelpCircle,
  MapPin,
  Plus,
  Search,
  ShieldAlert,
  Trash2,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import {
  flagAssetIncident,
  recoverMissingAsset,
  reviewRequest,
  scheduleAssetMaintenance,
} from '../firestoreService'
import type {
  ActivityRecord,
  Asset,
  AssetCondition,
  AssetStatus,
  DirectoryUser,
  Location,
  RequestRecord,
  User,
} from '../types'
import { buildCustodianScorecards } from '../utils/accountability'
import { getDueState } from '../utils/warranty'
import type { CustodyMode } from './AssetCustodyModal'

export function MaintenanceLossPage({
  user,
  assets,
  locations,
  directoryUsers,
  requests,
  activityLogs,
  onOpenAssetDetail,
  onOpenCustody,
  onRefresh,
}: {
  user: User
  assets: Asset[]
  locations: Location[]
  directoryUsers: DirectoryUser[]
  requests: RequestRecord[]
  activityLogs: ActivityRecord[]
  onOpenAssetDetail: (asset: Asset) => void
  onOpenCustody: (asset: Asset, mode: CustodyMode) => void
  onRefresh: () => void
}) {
  const [tab, setTab] = useState<'queue' | 'workorders' | 'requests' | 'custodians'>('queue')
  const [queueFilter, setQueueFilter] = useState<'all' | 'damaged' | 'maintenance' | 'missing' | 'overdue'>('all')
  const [search, setSearch] = useState('')
  const [scheduleOpen, setScheduleOpen] = useState(false)
  const [incidentOpen, setIncidentOpen] = useState(false)
  const [recoverTarget, setRecoverTarget] = useState<Asset | null>(null)
  const [disposeTarget, setDisposeTarget] = useState<Asset | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState('')

  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const damagedAssets = useMemo(() => assets.filter((a) => a.status === 'damaged'), [assets])
  const maintenanceAssets = useMemo(() => assets.filter((a) => a.status === 'maintenance'), [assets])
  const missingAssets = useMemo(() => assets.filter((a) => a.status === 'missing'), [assets])
  const overdueAssets = useMemo(
    () => assets.filter((a) => getDueState(a.status, a.dueDate).isOverdue),
    [assets],
  )

  const valueAtRisk = useMemo(
    () =>
      assets
        .filter((a) => a.status === 'damaged' || a.status === 'maintenance' || a.status === 'missing')
        .reduce((sum, a) => sum + (a.purchaseCost ?? 0), 0),
    [assets],
  )

  const attentionQueue = useMemo(() => {
    const q = search.trim().toLowerCase()
    return assets.filter((asset) => {
      const isOverdue = getDueState(asset.status, asset.dueDate).isOverdue
      const matchesBucket =
        asset.status === 'damaged' ||
        asset.status === 'maintenance' ||
        asset.status === 'missing' ||
        isOverdue
      if (!matchesBucket) return false

      if (queueFilter === 'damaged' && asset.status !== 'damaged') return false
      if (queueFilter === 'maintenance' && asset.status !== 'maintenance') return false
      if (queueFilter === 'missing' && asset.status !== 'missing') return false
      if (queueFilter === 'overdue' && !isOverdue) return false

      if (q) {
        const hay = `${asset.assetTag} ${asset.name} ${asset.locationName} ${asset.assignedToName ?? ''} ${asset.notes}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [assets, queueFilter, search])

  const maintenanceRequests = useMemo(
    () => requests.filter((r) => r.kind === 'maintenance'),
    [requests],
  )
  const pendingMaintRequests = useMemo(
    () => maintenanceRequests.filter((r) => r.status === 'pending'),
    [maintenanceRequests],
  )

  const custodianScorecards = useMemo(
    () => buildCustodianScorecards(assets, directoryUsers, activityLogs),
    [activityLogs, assets, directoryUsers],
  )

  const workOrders = useMemo(() => {
    const entries: Array<{
      id: string
      asset: Asset
      code: string
      type: string
      priority: string
      technician: string
      targetDate: string
      estCost: string
      summary: string
      isActive: boolean
    }> = []

    for (const asset of assets) {
      const lines = (asset.notes || '').split('\n').filter((line) => line.startsWith('[WO-'))
      if (lines.length) {
        for (let idx = 0; idx < lines.length; idx += 1) {
          const line = lines[idx]
          const closeIdx = line.indexOf(']')
          const metaPart = closeIdx > 1 ? line.slice(1, closeIdx) : ''
          const descPart = closeIdx > -1 ? line.slice(closeIdx + 1).trim() : line
          const parts = metaPart.split('|').map((s) => s.trim())
          const code = parts[0] || `WO-${asset.assetTag}`
          const type = parts[1] || 'CORRECTIVE'
          const priority = parts[2] || 'NORMAL'
          const techPart = parts.find((p) => p.startsWith('Tech:'))?.replace('Tech:', '').trim() || 'Department Tech'
          const duePart = parts.find((p) => p.startsWith('Due:'))?.replace('Due:', '').trim() || '—'
          const estPart = parts.find((p) => p.startsWith('Est:'))?.replace('Est:', '').trim() || 'TBD'
          entries.push({
            id: `${asset.id}_${idx}`,
            asset,
            code,
            type,
            priority,
            technician: techPart,
            targetDate: duePart,
            estCost: estPart,
            summary: descPart || 'Scheduled equipment maintenance',
            isActive: asset.status === 'maintenance' || asset.status === 'damaged',
          })
        }
      } else if (asset.status === 'maintenance' || asset.status === 'damaged') {
        entries.push({
          id: `${asset.id}_active`,
          asset,
          code: `WO-${asset.assetTag}`,
          type: asset.status === 'damaged' ? 'CORRECTIVE' : 'INSPECTION',
          priority: asset.status === 'damaged' ? 'URGENT' : 'NORMAL',
          technician: 'Department Technical Unit',
          targetDate: 'Pending schedule',
          estCost: 'TBD',
          summary: asset.notes?.split('\n').slice(-1)[0] || `Equipment marked ${asset.status}`,
          isActive: true,
        })
      }
    }
    return entries.sort((a, b) => Number(b.isActive) - Number(a.isActive))
  }, [assets])

  async function quickStatusChange(
    asset: Asset,
    nextStatus: Extract<AssetStatus, 'missing' | 'damaged' | 'maintenance'>,
    reason: string,
  ) {
    setBusyId(asset.id)
    setError('')
    try {
      await flagAssetIncident(user, asset, { status: nextStatus, reason })
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Status update failed.')
    } finally {
      setBusyId(null)
    }
  }

  async function handleMaintenanceRequestDecision(req: RequestRecord, decision: 'approved' | 'rejected') {
    setBusyId(req.id)
    setError('')
    try {
      await reviewRequest(
        user,
        req,
        decision,
        decision === 'approved' ? 'Escalated to maintenance queue' : 'Closed after inspection',
        assets,
        [],
      )
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update maintenance request.')
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <div className="eyebrow">MAINTENANCE, REPAIRS & LOSS CONTROL</div>
          <h1>Maintenance Management</h1>
          <p>
            Schedule preventive or corrective work orders, monitor damaged equipment, investigate missing property, and track repair turnaround.
          </p>
        </div>
        {canEdit && (
          <div className="page-heading-actions">
            <button type="button" className="button button-subtle" onClick={() => setIncidentOpen(true)}>
              <AlertTriangle size={16} /> Log damage / missing
            </button>
            <button type="button" className="button button-primary" onClick={() => setScheduleOpen(true)}>
              <Plus size={16} /> Schedule maintenance
            </button>
          </div>
        )}
      </div>

      {error && <div className="error-banner">{error}</div>}

      <section className="metric-grid">
        <article className="metric-card">
          <div className="metric-icon amber">
            <Wrench size={18} />
          </div>
          <div className="metric-label">Damaged & in repair</div>
          <div className="metric-value tabular-nums">
            {damagedAssets.length + maintenanceAssets.length}
          </div>
          <div className="metric-note">
            {damagedAssets.length} damaged · {maintenanceAssets.length} under maintenance
          </div>
        </article>

        <article className="metric-card">
          <div className="metric-icon violet">
            <HelpCircle size={18} />
          </div>
          <div className="metric-label">Missing / unaccounted</div>
          <div className="metric-value tabular-nums">{missingAssets.length}</div>
          <div className="metric-note">Flagged during audits or unreturned</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon blue">
            <ShieldAlert size={18} />
          </div>
          <div className="metric-label">Overdue custodies</div>
          <div className="metric-value tabular-nums">{overdueAssets.length}</div>
          <div className="metric-note">Active loans past return deadline</div>
        </article>

        <article className="metric-card">
          <div className="metric-icon green">
            <AlertTriangle size={18} />
          </div>
          <div className="metric-label">Value out of service</div>
          <div className="metric-value tabular-nums">${valueAtRisk.toLocaleString()}</div>
          <div className="metric-note">
            {pendingMaintRequests.length} open repair ticket{pendingMaintRequests.length === 1 ? '' : 's'}
          </div>
        </article>
      </section>

      <div className="toolbar" style={{ marginTop: '18px' }}>
        <div className="toolbar-left">
          <div className="segmented" role="tablist" aria-label="Maintenance management sections">
            <button
              type="button"
              className={tab === 'queue' ? 'seg-active' : ''}
              onClick={() => setTab('queue')}
            >
              Triage queue ({attentionQueue.length})
            </button>
            <button
              type="button"
              className={tab === 'workorders' ? 'seg-active' : ''}
              onClick={() => setTab('workorders')}
            >
              Work orders ({workOrders.length})
            </button>
            <button
              type="button"
              className={tab === 'requests' ? 'seg-active' : ''}
              onClick={() => setTab('requests')}
            >
              Repair tickets ({pendingMaintRequests.length} open)
            </button>
            <button
              type="button"
              className={tab === 'custodians' ? 'seg-active' : ''}
              onClick={() => setTab('custodians')}
            >
              Custodian accountability ({custodianScorecards.length})
            </button>
          </div>
        </div>
      </div>

      {tab === 'queue' && (
        <>
          <div className="toolbar">
            <div className="toolbar-left">
              <div className="search-field">
                <Search size={15} />
                <input
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search tag, equipment, room, or last custodian"
                />
              </div>
              <div className="segmented" role="tablist" aria-label="Incident filter">
                {[
                  { id: 'all', label: 'All issues' },
                  { id: 'damaged', label: `Damaged (${damagedAssets.length})` },
                  { id: 'maintenance', label: `In repair (${maintenanceAssets.length})` },
                  { id: 'missing', label: `Missing (${missingAssets.length})` },
                  { id: 'overdue', label: `Overdue (${overdueAssets.length})` },
                ].map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    className={queueFilter === f.id ? 'seg-active' : ''}
                    onClick={() => setQueueFilter(f.id as typeof queueFilter)}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>
            <span className="result-count">{attentionQueue.length} items</span>
          </div>

          <div className="panel table-panel">
            <table>
              <thead>
                <tr>
                  <th>EQUIPMENT</th>
                  <th>LAST LOCATION</th>
                  <th>CUSTODIAN / DUE</th>
                  <th>CONDITION & ISSUE</th>
                  <th>STATUS</th>
                  {canEdit && <th />}
                </tr>
              </thead>
              <tbody>
                {attentionQueue.map((asset) => {
                  const due = getDueState(asset.status, asset.dueDate)
                  const locObj = locations.find((l) => l.id === asset.locationId)
                  const isBusy = busyId === asset.id
                  const latestNote = asset.notes
                    ? asset.notes.split('\n').filter(Boolean).slice(-1)[0]
                    : ''
                  return (
                    <tr
                      key={asset.id}
                      className="clickable-row"
                      onClick={() => onOpenAssetDetail(asset)}
                    >
                      <td>
                        <div className="entity-cell">
                          <span className="table-icon table-icon-amber">
                            {asset.status === 'missing' ? <HelpCircle size={15} /> : <Wrench size={15} />}
                          </span>
                          <span>
                            <b>{asset.name}</b>
                            <small className="mono">
                              {asset.assetTag}
                              {typeof asset.purchaseCost === 'number' ? ` · $${asset.purchaseCost.toLocaleString()}` : ''}
                            </small>
                          </span>
                        </div>
                      </td>
                      <td>
                        <div className="entity-cell">
                          <span>
                            <b>{asset.locationName}</b>
                            <small>
                              {[locObj?.building, locObj?.room ? `Room ${locObj.room}` : ''].filter(Boolean).join(' · ') || 'Department facility'}
                            </small>
                          </span>
                        </div>
                      </td>
                      <td>
                        {asset.assignedToName ? (
                          <div className="entity-cell">
                            <span>
                              <b>{asset.assignedToName}</b>
                              {due.label && (
                                <small className={`warranty-text warranty-${due.tone === 'overdue' ? 'expired' : due.tone}`}>
                                  {due.label}
                                </small>
                              )}
                            </span>
                          </div>
                        ) : (
                          <span className="muted">Department pool</span>
                        )}
                      </td>
                      <td style={{ maxWidth: '280px', whiteSpace: 'normal' }}>
                        <div style={{ fontSize: '12px', color: '#454454', textTransform: 'capitalize', fontWeight: 600 }}>
                          {asset.condition}
                        </div>
                        <small style={{ color: '#7a798a', display: 'block', marginTop: '2px' }}>
                          {latestNote || 'No incident notes logged'}
                        </small>
                      </td>
                      <td>
                        <span className={`status-pill status-${asset.status}`}>{asset.status}</span>
                      </td>
                      {canEdit && (
                        <td onClick={(e) => e.stopPropagation()}>
                          <div className="row-actions">
                            {asset.status === 'damaged' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                className="button button-subtle button-small"
                                onClick={() =>
                                  void quickStatusChange(asset, 'maintenance', 'Moved to active repair bench')
                                }
                              >
                                <Wrench size={13} /> Start repair
                              </button>
                            )}
                            {(asset.status === 'maintenance' || asset.status === 'damaged') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                className="button button-primary button-small"
                                onClick={() => onOpenCustody(asset, 'service')}
                              >
                                <CheckCircle2 size={13} /> Return to service
                              </button>
                            )}
                            {asset.status === 'missing' && (
                              <button
                                type="button"
                                disabled={isBusy}
                                className="button button-primary button-small"
                                onClick={() => setRecoverTarget(asset)}
                              >
                                <MapPin size={13} /> Mark recovered
                              </button>
                            )}
                            {due.isOverdue && asset.status === 'assigned' && (
                              <>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  className="button button-primary button-small"
                                  onClick={() => onOpenCustody(asset, 'return')}
                                >
                                  <ArrowLeftRight size={13} /> Check in
                                </button>
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  className="button button-subtle button-small"
                                  onClick={() =>
                                    void quickStatusChange(
                                      asset,
                                      'missing',
                                      `Overdue unreturned item escalated (${asset.dueDate || 'past due'})`,
                                    )
                                  }
                                >
                                  <HelpCircle size={13} /> Flag missing
                                </button>
                              </>
                            )}
                            {(asset.status === 'damaged' || asset.status === 'maintenance' || asset.status === 'missing') && (
                              <button
                                type="button"
                                disabled={isBusy}
                                title="Decommission / dispose"
                                className="button button-subtle button-small"
                                onClick={() => setDisposeTarget(asset)}
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
                {!attentionQueue.length && (
                  <tr>
                    <td colSpan={canEdit ? 6 : 5}>
                      <div className="empty-state">
                        <CheckCircle2 size={20} />
                        <p>No damaged, in-repair, missing, or overdue equipment in this view.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'workorders' && (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>WORK ORDER / ASSET</th>
                <th>TYPE & PRIORITY</th>
                <th>TECHNICIAN / VENDOR</th>
                <th>TARGET & EST. COST</th>
                <th>SCOPE</th>
                <th>STATE</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {workOrders.map((wo) => (
                <tr
                  key={wo.id}
                  className="clickable-row"
                  onClick={() => onOpenAssetDetail(wo.asset)}
                >
                  <td>
                    <div className="entity-cell">
                      <span className="table-icon table-icon-amber">
                        <Wrench size={15} />
                      </span>
                      <span>
                        <b className="mono">{wo.code}</b>
                        <small>{wo.asset.name} ({wo.asset.assetTag})</small>
                      </span>
                    </div>
                  </td>
                  <td>
                    <b>{wo.type}</b>
                    <small style={{ display: 'block', color: wo.priority === 'URGENT' ? '#dc2626' : '#7a798a' }}>
                      Priority: {wo.priority}
                    </small>
                  </td>
                  <td>{wo.technician}</td>
                  <td className="tabular-nums">
                    <b>{wo.targetDate}</b>
                    <small style={{ display: 'block', color: '#7a798a' }}>Est: {wo.estCost}</small>
                  </td>
                  <td style={{ whiteSpace: 'normal', maxWidth: '260px' }}>{wo.summary}</td>
                  <td>
                    <span className={`status-pill status-${wo.isActive ? wo.asset.status : 'available'}`}>
                      {wo.isActive ? wo.asset.status : 'completed'}
                    </span>
                  </td>
                  {canEdit && (
                    <td onClick={(e) => e.stopPropagation()}>
                      {wo.isActive ? (
                        <button
                          type="button"
                          className="button button-primary button-small"
                          onClick={() => onOpenCustody(wo.asset, 'service')}
                        >
                          <CheckCircle2 size={13} /> Complete repair
                        </button>
                      ) : (
                        <span className="muted">Closed</span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!workOrders.length && (
                <tr>
                  <td colSpan={canEdit ? 7 : 6}>
                    <div className="empty-state">
                      <Wrench size={20} />
                      <p>No maintenance work orders logged yet. Click &ldquo;Schedule maintenance&rdquo; to create one.</p>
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
                <th>TICKET / EQUIPMENT</th>
                <th>REPORTER</th>
                <th>DATE</th>
                <th>STATUS</th>
                {canEdit && <th>TRIAGE</th>}
              </tr>
            </thead>
            <tbody>
              {maintenanceRequests.map((req) => (
                <tr key={req.id}>
                  <td style={{ whiteSpace: 'normal', maxWidth: '380px' }}>
                    <div className="entity-cell">
                      <span className="table-icon table-icon-amber">
                        <ClipboardList size={15} />
                      </span>
                      <span>
                        <b>{req.subject}</b>
                        <small>{req.note || 'No fault description provided'}</small>
                      </span>
                    </div>
                  </td>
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
                            disabled={busyId === req.id}
                            className="action-button approve"
                            title="Approve & move asset to maintenance"
                            onClick={() => void handleMaintenanceRequestDecision(req, 'approved')}
                          >
                            <Check size={16} />
                          </button>
                          <button
                            type="button"
                            disabled={busyId === req.id}
                            className="action-button reject"
                            title="Reject / close ticket"
                            onClick={() => void handleMaintenanceRequestDecision(req, 'rejected')}
                          >
                            <X size={16} />
                          </button>
                        </div>
                      ) : (
                        <span className="muted">
                          {req.reviewedByName ? `Reviewed by ${req.reviewedByName}` : 'Reviewed'}
                        </span>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!maintenanceRequests.length && (
                <tr>
                  <td colSpan={canEdit ? 5 : 4}>
                    <div className="empty-state">
                      <Wrench size={20} />
                      <p>No maintenance or damage tickets have been submitted yet.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'custodians' && (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>CUSTODIAN</th>
                <th>ACTIVE LOANS</th>
                <th>OVERDUE</th>
                <th>MISSING / DAMAGED</th>
                <th>AUDIT ACTIONS</th>
                <th>STANDING</th>
              </tr>
            </thead>
            <tbody>
              {custodianScorecards.map((c) => {
                const riskLevel =
                  c.missingIncidents > 0
                    ? 'missing'
                    : c.overdueLoans > 0 || c.damagedIncidents > 0
                      ? 'maintenance'
                      : 'available'
                const standingLabel =
                  c.missingIncidents > 0
                    ? 'Investigation'
                    : c.overdueLoans > 0
                      ? 'Overdue notice'
                      : c.damagedIncidents > 0
                        ? 'Damage review'
                        : 'Good standing'
                return (
                  <tr key={c.uid}>
                    <td>
                      <div className="entity-cell">
                        <span className="table-icon">
                          <UserCheck size={15} />
                        </span>
                        <b>{c.name}</b>
                      </div>
                    </td>
                    <td className="tabular-nums"><b>{c.activeLoans}</b></td>
                    <td className="tabular-nums" style={{ color: c.overdueLoans > 0 ? '#dc2626' : undefined, fontWeight: c.overdueLoans > 0 ? 700 : 400 }}>
                      {c.overdueLoans}
                    </td>
                    <td className="tabular-nums">
                      {c.missingIncidents + c.damagedIncidents}
                      {(c.missingIncidents > 0 || c.damagedIncidents > 0) && (
                        <small className="muted"> ({c.missingIncidents} missing · {c.damagedIncidents} dmg)</small>
                      )}
                    </td>
                    <td className="tabular-nums">{c.totalEvents}</td>
                    <td>
                      <span className={`status-pill status-${riskLevel}`}>{standingLabel}</span>
                    </td>
                  </tr>
                )
              })}
              {!custodianScorecards.length && (
                <tr>
                  <td colSpan={6}>
                    <div className="empty-state">
                      <UserCheck size={20} />
                      <p>No custodian activity recorded yet.</p>
                    </div>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {scheduleOpen && (
        <ScheduleMaintenanceModal
          user={user}
          assets={assets.filter((a) => a.status !== 'disposed')}
          onClose={() => setScheduleOpen(false)}
          onSaved={() => {
            setScheduleOpen(false)
            setTab('workorders')
            onRefresh()
          }}
        />
      )}

      {incidentOpen && (
        <IncidentReportModal
          user={user}
          assets={assets.filter((a) => a.status !== 'disposed')}
          onClose={() => setIncidentOpen(false)}
          onSaved={() => {
            setIncidentOpen(false)
            onRefresh()
          }}
        />
      )}

      {recoverTarget && (
        <RecoverAssetModal
          user={user}
          asset={recoverTarget}
          locations={locations}
          onClose={() => setRecoverTarget(null)}
          onSaved={() => {
            setRecoverTarget(null)
            onRefresh()
          }}
        />
      )}

      {disposeTarget && (
        <DisposeAssetModal
          user={user}
          asset={disposeTarget}
          onClose={() => setDisposeTarget(null)}
          onSaved={() => {
            setDisposeTarget(null)
            onRefresh()
          }}
        />
      )}
    </>
  )
}

function IncidentReportModal({
  user,
  assets,
  onClose,
  onSaved,
}: {
  user: User
  assets: Asset[]
  onClose: () => void
  onSaved: () => void
}) {
  const [assetId, setAssetId] = useState(assets[0]?.id ?? '')
  const [status, setStatus] = useState<'damaged' | 'maintenance' | 'missing'>('damaged')
  const [condition, setCondition] = useState<AssetCondition>('damaged')
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    const target = assets.find((a) => a.id === assetId)
    if (!target) {
      setError('Select an asset.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await flagAssetIncident(user, target, {
        status,
        condition: status === 'missing' ? target.condition : condition,
        reason,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not log incident.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="incident-modal-title">
        <div className="modal-heading">
          <h2 id="incident-modal-title">Log damage, repair, or missing asset</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <label className="field">
            Equipment
            <select required value={assetId} onChange={(e) => setAssetId(e.target.value)}>
              {assets.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.assetTag} · {a.name} ({a.status})
                </option>
              ))}
            </select>
          </label>
          <div className="form-grid">
            <label className="field">
              Incident classification
              <select
                value={status}
                onChange={(e) => {
                  const next = e.target.value as typeof status
                  setStatus(next)
                  if (next === 'damaged') setCondition('damaged')
                  if (next === 'maintenance') setCondition('fair')
                }}
              >
                <option value="damaged">Damaged / non-functional</option>
                <option value="maintenance">Scheduled / active maintenance</option>
                <option value="missing">Missing / unaccounted for</option>
              </select>
            </label>
            {status !== 'missing' && (
              <label className="field">
                Observed condition
                <select value={condition} onChange={(e) => setCondition(e.target.value as AssetCondition)}>
                  <option value="damaged">Damaged</option>
                  <option value="poor">Poor</option>
                  <option value="fair">Fair</option>
                  <option value="good">Good</option>
                </select>
              </label>
            )}
          </div>
          <label className="field">
            Incident description & accountability note
            <textarea
              required
              minLength={3}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Describe the fault, missing discovery details, or repair vendor ticket"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" disabled={busy || !assets.length}>
              {busy ? 'Saving…' : 'Record incident'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function RecoverAssetModal({
  user,
  asset,
  locations,
  onClose,
  onSaved,
}: {
  user: User
  asset: Asset
  locations: Location[]
  onClose: () => void
  onSaved: () => void
}) {
  const deptLocations = locations.filter((l) => l.departmentId === asset.departmentId)
  const choices = deptLocations.length ? deptLocations : locations
  const [locationId, setLocationId] = useState(asset.locationId || choices[0]?.id || '')
  const [condition, setCondition] = useState<AssetCondition>('good')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    const loc = choices.find((l) => l.id === locationId) ?? { id: asset.locationId, name: asset.locationName }
    setBusy(true)
    setError('')
    try {
      await recoverMissingAsset(user, asset, {
        locationId: loc.id,
        locationName: loc.name,
        condition,
        note,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Recovery failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="recover-modal-title">
        <div className="modal-heading">
          <h2 id="recover-modal-title">Mark missing asset recovered</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <p className="muted modal-intro">
            <b className="mono">{asset.assetTag}</b> · {asset.name}
          </p>
          <div className="form-grid">
            <label className="field">
              Verified room / storage location
              <select value={locationId} onChange={(e) => setLocationId(e.target.value)}>
                {choices.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.name} {l.room ? `(${l.room})` : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Condition upon recovery
              <select value={condition} onChange={(e) => setCondition(e.target.value as AssetCondition)}>
                <option value="good">Good</option>
                <option value="fair">Fair</option>
                <option value="poor">Poor</option>
                <option value="new">Like new</option>
              </select>
            </label>
          </div>
          <label className="field">
            Recovery verification note
            <textarea
              rows={2}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Located in Annex Locker B during cycle count"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Confirm recovery'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function DisposeAssetModal({
  user,
  asset,
  onClose,
  onSaved,
}: {
  user: User
  asset: Asset
  onClose: () => void
  onSaved: () => void
}) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await flagAssetIncident(user, asset, {
        status: 'disposed',
        condition: 'poor',
        reason,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Disposal update failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="dispose-modal-title">
        <div className="modal-heading">
          <h2 id="dispose-modal-title">Decommission / dispose asset</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>
        <form className="modal-form" onSubmit={submit}>
          <p className="muted modal-intro">
            Retire <b className="mono">{asset.assetTag}</b> ({asset.name}) from active circulation. This preserves the audit record permanently.
          </p>
          <label className="field">
            Disposal authorization / write-off reason
            <textarea
              required
              minLength={3}
              rows={3}
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="e.g. Beyond economical repair per Dept Board memo #2026-14"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button className="button button-primary" disabled={busy}>
              {busy ? 'Saving…' : 'Confirm disposal'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

function ScheduleMaintenanceModal({
  user,
  assets,
  onClose,
  onSaved,
}: {
  user: User
  assets: Asset[]
  onClose: () => void
  onSaved: () => void
}) {
  const [assetId, setAssetId] = useState(
    () => assets.find((a) => a.status === 'damaged')?.id ?? assets[0]?.id ?? '',
  )
  const [workOrderCode, setWorkOrderCode] = useState(
    () => `WO-${new Date().getFullYear()}-${String(Math.floor(100 + Math.random() * 899))}`,
  )
  const [maintenanceType, setMaintenanceType] = useState<
    'preventive' | 'corrective' | 'calibration' | 'upgrade'
  >('corrective')
  const [priority, setPriority] = useState<'urgent' | 'normal' | 'routine'>('normal')
  const [technician, setTechnician] = useState('')
  const [targetDate, setTargetDate] = useState(
    () => new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10),
  )
  const [estimatedCost, setEstimatedCost] = useState('')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  async function submit(event: FormEvent) {
    event.preventDefault()
    const target = assets.find((a) => a.id === assetId)
    if (!target) {
      setError('Select equipment to schedule maintenance.')
      return
    }
    setBusy(true)
    setError('')
    try {
      await scheduleAssetMaintenance(user, target, {
        workOrderCode,
        maintenanceType,
        priority,
        technician,
        targetDate,
        estimatedCost: estimatedCost.trim() !== '' ? Number(estimatedCost) : null,
        notes,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not schedule maintenance work order.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="sched-maint-title">
        <div className="modal-heading">
          <h2 id="sched-maint-title">Schedule maintenance work order</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>
        <form className="modal-form" onSubmit={(e) => void submit(e)}>
          <div className="form-grid">
            <label className="field">
              Equipment
              <select required value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                {assets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.assetTag} · {a.name} ({a.status})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Work order code
              <input
                required
                className="mono"
                value={workOrderCode}
                onChange={(e) => setWorkOrderCode(e.target.value)}
              />
            </label>
            <label className="field">
              Maintenance type
              <select
                value={maintenanceType}
                onChange={(e) => setMaintenanceType(e.target.value as typeof maintenanceType)}
              >
                <option value="corrective">Corrective repair</option>
                <option value="preventive">Preventive inspection</option>
                <option value="calibration">Calibration & testing</option>
                <option value="upgrade">Hardware / firmware upgrade</option>
              </select>
            </label>
            <label className="field">
              Priority
              <select
                value={priority}
                onChange={(e) => setPriority(e.target.value as typeof priority)}
              >
                <option value="urgent">Urgent</option>
                <option value="normal">Normal</option>
                <option value="routine">Routine</option>
              </select>
            </label>
            <label className="field">
              Assigned technician / vendor
              <input
                value={technician}
                onChange={(e) => setTechnician(e.target.value)}
                placeholder="e.g. LASU DICT Hardware Lab"
              />
            </label>
            <label className="field">
              Target completion date
              <input
                type="date"
                value={targetDate}
                onChange={(e) => setTargetDate(e.target.value)}
              />
            </label>
          </div>
          <label className="field">
            Estimated repair cost (USD, optional)
            <input
              type="number"
              min="0"
              step="0.01"
              value={estimatedCost}
              onChange={(e) => setEstimatedCost(e.target.value)}
              placeholder="0.00"
            />
          </label>
          <label className="field">
            Maintenance scope / parts needed
            <textarea
              required
              minLength={3}
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Replace optical sensor lamp and run full diagnostic test"
            />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="modal-actions">
            <button type="button" className="button button-subtle" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="button button-primary" disabled={busy || !assets.length}>
              {busy ? 'Scheduling…' : 'Create work order'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}

