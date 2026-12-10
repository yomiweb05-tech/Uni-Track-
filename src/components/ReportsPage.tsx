import {
  ArrowDownRight,
  FileText,
  Printer,
  RotateCcw,
  Search,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import type {
  ActivityRecord,
  Asset,
  Department,
  DirectoryUser,
  InventoryItem,
  StockTransaction,
  User,
} from '../types'
import { buildCustodianScorecards } from '../utils/accountability'
import { downloadCsv } from '../utils/exportCsv'
import { getDueState } from '../utils/warranty'

type ReportKind = 'executive' | 'custody' | 'maintenance' | 'inventory' | 'accountability'

const REPORT_TEMPLATES: Array<{ id: ReportKind; label: string; subtitle: string }> = [
  {
    id: 'executive',
    label: 'Executive Asset & Valuation Register',
    subtitle: 'Complete departmental register with custody, location, condition, and book value.',
  },
  {
    id: 'custody',
    label: 'Custody, Overdue & Loss-Risk Report',
    subtitle: 'All assigned, overdue, and missing property with custodian and return deadline.',
  },
  {
    id: 'maintenance',
    label: 'Damaged & Maintenance Triage Report',
    subtitle: 'Out-of-service equipment, condition notes, repair status, and replacement value.',
  },
  {
    id: 'inventory',
    label: 'Stock, Reorder & Valuation Report',
    subtitle: 'Consumable balances against minimum thresholds, suppliers, and reorder estimates.',
  },
  {
    id: 'accountability',
    label: 'Custodian Accountability & Audit Compliance',
    subtitle: 'Per-member loan standings, overdue alerts, incident counts, and physical audit coverage.',
  },
]

export function ReportsPage({
  user,
  departments,
  assets,
  inventory,
  stockTransactions,
  directoryUsers,
  activityLogs,
}: {
  user: User
  departments: Department[]
  assets: Asset[]
  inventory: InventoryItem[]
  stockTransactions: StockTransaction[]
  directoryUsers: DirectoryUser[]
  activityLogs: ActivityRecord[]
}) {
  const [reportKind, setReportKind] = useState<ReportKind>('executive')
  const [deptFilter, setDeptFilter] = useState<string>(user.isAdmin ? 'all' : user.departmentId)
  const [statusFilter, setStatusFilter] = useState<string>('all')
  const [search, setSearch] = useState('')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [generatedAt] = useState(() =>
    new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()),
  )

  const scopedAssets = useMemo(() => {
    const q = search.trim().toLowerCase()
    return assets.filter((a) => {
      if (deptFilter !== 'all' && a.departmentId !== deptFilter) return false
      if (statusFilter === 'overdue') {
        if (!getDueState(a.status, a.dueDate).isOverdue) return false
      } else if (statusFilter !== 'all' && a.status !== statusFilter) {
        return false
      }
      const refDate = (a.purchaseDate || a.createdAt || '').slice(0, 10)
      if (dateFrom && refDate && refDate < dateFrom) return false
      if (dateTo && refDate && refDate > dateTo) return false
      if (q) {
        const hay = `${a.assetTag} ${a.name} ${a.locationName} ${a.assignedToName ?? ''} ${a.categoryName}`.toLowerCase()
        if (!hay.includes(q)) return false
      }
      return true
    })
  }, [assets, dateFrom, dateTo, deptFilter, search, statusFilter])

  const scopedInventory = useMemo(() => {
    const q = search.trim().toLowerCase()
    return inventory.filter((i) => {
      if (deptFilter !== 'all' && i.departmentId !== deptFilter) return false
      if (q && !`${i.sku} ${i.name} ${i.locationName} ${i.supplier}`.toLowerCase().includes(q)) {
        return false
      }
      return true
    })
  }, [deptFilter, inventory, search])

  const scopedLogs = useMemo(
    () =>
      activityLogs.filter((l) => {
        if (deptFilter !== 'all' && l.departmentId !== deptFilter) return false
        const logDate = l.createdAt.slice(0, 10)
        if (dateFrom && logDate < dateFrom) return false
        if (dateTo && logDate > dateTo) return false
        return true
      }),
    [activityLogs, dateFrom, dateTo, deptFilter],
  )
  const scopedUsers = useMemo(
    () =>
      deptFilter === 'all'
        ? directoryUsers
        : directoryUsers.filter((u) => u.departmentId === deptFilter || u.departmentId === ''),
    [deptFilter, directoryUsers],
  )

  const activeTemplate = REPORT_TEMPLATES.find((r) => r.id === reportKind) ?? REPORT_TEMPLATES[0]
  const deptNameLabel =
    deptFilter === 'all'
      ? 'All LASU Departments & Campuses'
      : departments.find((d) => d.id === deptFilter)?.name || user.departmentName || 'Department'

  const custodyRows = useMemo(
    () =>
      scopedAssets.filter(
        (a) =>
          a.status === 'assigned' ||
          a.status === 'missing' ||
          getDueState(a.status, a.dueDate).isOverdue,
      ),
    [scopedAssets],
  )

  const maintenanceRows = useMemo(
    () =>
      scopedAssets.filter(
        (a) => a.status === 'damaged' || a.status === 'maintenance' || a.status === 'disposed',
      ),
    [scopedAssets],
  )

  const custodianRows = useMemo(
    () => buildCustodianScorecards(scopedAssets, scopedUsers, scopedLogs),
    [scopedAssets, scopedLogs, scopedUsers],
  )

  const summaryStats = useMemo(() => {
    if (reportKind === 'executive') {
      const value = scopedAssets.reduce((s, a) => s + (a.purchaseCost ?? 0), 0)
      const audited = scopedAssets.filter((a) => Boolean(a.lastAuditedAt)).length
      const pct = scopedAssets.length ? Math.round((audited / scopedAssets.length) * 100) : 0
      return [
        { label: 'Total assets', value: String(scopedAssets.length) },
        { label: 'Available', value: String(scopedAssets.filter((a) => a.status === 'available').length) },
        { label: 'Audit verified', value: `${pct}% (${audited})` },
        { label: 'Book valuation', value: `$${value.toLocaleString()}` },
      ]
    }
    if (reportKind === 'custody') {
      const overdue = custodyRows.filter((a) => getDueState(a.status, a.dueDate).isOverdue).length
      const missing = custodyRows.filter((a) => a.status === 'missing').length
      const riskValue = custodyRows
        .filter((a) => a.status === 'missing' || getDueState(a.status, a.dueDate).isOverdue)
        .reduce((s, a) => s + (a.purchaseCost ?? 0), 0)
      return [
        { label: 'Tracked custody / missing', value: String(custodyRows.length) },
        { label: 'Overdue returns', value: String(overdue) },
        { label: 'Missing property', value: String(missing) },
        { label: 'Value at risk', value: `$${riskValue.toLocaleString()}` },
      ]
    }
    if (reportKind === 'maintenance') {
      const damaged = maintenanceRows.filter((a) => a.status === 'damaged').length
      const repair = maintenanceRows.filter((a) => a.status === 'maintenance').length
      const disposed = maintenanceRows.filter((a) => a.status === 'disposed').length
      const val = maintenanceRows.reduce((s, a) => s + (a.purchaseCost ?? 0), 0)
      return [
        { label: 'Damaged', value: String(damaged) },
        { label: 'Under repair', value: String(repair) },
        { label: 'Disposed', value: String(disposed) },
        { label: 'Affected asset value', value: `$${val.toLocaleString()}` },
      ]
    }
    if (reportKind === 'inventory') {
      const low = scopedInventory.filter((i) => i.isLowStock).length
      const stockVal = scopedInventory.reduce((s, i) => s + (i.unitCost ?? 0) * i.quantity, 0)
      const scopedTx = stockTransactions.filter(
        (t) => deptFilter === 'all' || t.departmentId === deptFilter,
      ).length
      return [
        { label: 'Total SKUs', value: String(scopedInventory.length) },
        { label: 'Below reorder point', value: String(low) },
        { label: 'Stock valuation', value: `$${stockVal.toLocaleString()}` },
        { label: 'Ledger movements', value: String(scopedTx) },
      ]
    }
    const totalActiveLoans = custodianRows.reduce((s, c) => s + c.activeLoans, 0)
    const totalOverdue = custodianRows.reduce((s, c) => s + c.overdueLoans, 0)
    const totalIncidents = custodianRows.reduce((s, c) => s + c.missingIncidents + c.damagedIncidents, 0)
    return [
      { label: 'Active custodians', value: String(custodianRows.length) },
      { label: 'Active loans held', value: String(totalActiveLoans) },
      { label: 'Overdue loans', value: String(totalOverdue) },
      { label: 'Loss / damage incidents', value: String(totalIncidents) },
    ]
  }, [custodianRows, custodyRows, deptFilter, maintenanceRows, reportKind, scopedAssets, scopedInventory, stockTransactions])

  function handleExportCsv() {
    const stamp = new Date().toISOString().slice(0, 10)
    if (reportKind === 'executive') {
      downloadCsv(
        `lasu-asset-register-${stamp}.csv`,
        ['Asset Tag', 'Name', 'Department', 'Location', 'Status', 'Condition', 'Custodian', 'Last Audited', 'Value (USD)'],
        scopedAssets.map((a) => [
          a.assetTag,
          a.name,
          departments.find((d) => d.id === a.departmentId)?.name ?? a.departmentId,
          a.locationName,
          a.status,
          a.condition,
          a.assignedToName ?? 'Department Pool',
          a.lastAuditedAt ?? 'Unverified',
          a.purchaseCost ?? '',
        ]),
      )
      return
    }
    if (reportKind === 'custody') {
      downloadCsv(
        `lasu-custody-loss-report-${stamp}.csv`,
        ['Asset Tag', 'Equipment', 'Location', 'Status', 'Custodian', 'Due Date', 'Due Standing', 'Value (USD)'],
        custodyRows.map((a) => {
          const due = getDueState(a.status, a.dueDate)
          return [
            a.assetTag,
            a.name,
            a.locationName,
            a.status,
            a.assignedToName ?? 'Unassigned',
            a.dueDate ?? '',
            due.label || (a.status === 'missing' ? 'Missing' : 'On schedule'),
            a.purchaseCost ?? '',
          ]
        }),
      )
      return
    }
    if (reportKind === 'maintenance') {
      downloadCsv(
        `lasu-maintenance-damage-report-${stamp}.csv`,
        ['Asset Tag', 'Equipment', 'Location', 'Status', 'Condition', 'Value (USD)', 'Notes'],
        maintenanceRows.map((a) => [
          a.assetTag,
          a.name,
          a.locationName,
          a.status,
          a.condition,
          a.purchaseCost ?? '',
          a.notes,
        ]),
      )
      return
    }
    if (reportKind === 'inventory') {
      downloadCsv(
        `lasu-inventory-valuation-${stamp}.csv`,
        ['SKU', 'Item', 'Location', 'Supplier', 'On Hand', 'Minimum', 'Unit', 'Status', 'Line Value (USD)'],
        scopedInventory.map((i) => [
          i.sku,
          i.name,
          i.locationName,
          i.supplier,
          i.quantity,
          i.minimumQuantity,
          i.unit,
          i.isLowStock ? 'Reorder Needed' : 'Healthy',
          typeof i.unitCost === 'number' ? (i.unitCost * i.quantity).toFixed(2) : '',
        ]),
      )
      return
    }
    downloadCsv(
      `lasu-custodian-accountability-${stamp}.csv`,
      ['Custodian', 'Active Loans', 'Overdue Loans', 'Missing Incidents', 'Damaged Incidents', 'Logged Actions'],
      custodianRows.map((c) => [
        c.name,
        c.activeLoans,
        c.overdueLoans,
        c.missingIncidents,
        c.damagedIncidents,
        c.totalEvents,
      ]),
    )
  }

  return (
    <>
      <div className="page-heading no-print">
        <div>
          <div className="eyebrow">INSTITUTIONAL REPORT GENERATOR</div>
          <h1>Report Generation</h1>
          <p>
            Configure department, status, and date-range parameters to generate audit-ready asset registers, allocation ledgers, maintenance reports, and stock valuations.
          </p>
        </div>
        <div className="page-heading-actions">
          <button type="button" className="button button-subtle" onClick={handleExportCsv}>
            <ArrowDownRight size={16} /> Download CSV
          </button>
          <button type="button" className="button button-primary" onClick={() => window.print()}>
            <Printer size={16} /> Print / Save PDF
          </button>
        </div>
      </div>

      <div className="toolbar no-print">
        <div className="toolbar-left">
          <div className="segmented" role="tablist" aria-label="Report template">
            {REPORT_TEMPLATES.map((tpl) => (
              <button
                key={tpl.id}
                type="button"
                className={reportKind === tpl.id ? 'seg-active' : ''}
                onClick={() => setReportKind(tpl.id)}
              >
                {tpl.label.split(' ')[0]} {tpl.id === 'executive' ? 'Register' : tpl.id === 'custody' ? 'Allocation & Loss' : tpl.id === 'maintenance' ? 'Repairs' : tpl.id === 'inventory' ? 'Stock' : 'Accountability'}
              </button>
            ))}
          </div>

          {user.isAdmin && (
            <select
              className="filter-select"
              aria-label="Filter report by department"
              value={deptFilter}
              onChange={(e) => setDeptFilter(e.target.value)}
            >
              <option value="all">All LASU departments</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name} ({d.code})
                </option>
              ))}
            </select>
          )}

          <select
            className="filter-select"
            aria-label="Filter report by asset status"
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
          >
            <option value="all">All statuses</option>
            <option value="available">Available</option>
            <option value="assigned">Allocated / Assigned</option>
            <option value="overdue">Overdue returns</option>
            <option value="maintenance">In maintenance</option>
            <option value="damaged">Damaged</option>
            <option value="missing">Missing</option>
          </select>

          <div className="search-field">
            <Search size={15} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter tag, model, room, custodian"
            />
          </div>

          <input
            type="date"
            aria-label="Report start date"
            className="filter-select"
            value={dateFrom}
            onChange={(e) => setDateFrom(e.target.value)}
            title="From date"
          />
          <input
            type="date"
            aria-label="Report end date"
            className="filter-select"
            value={dateTo}
            onChange={(e) => setDateTo(e.target.value)}
            title="To date"
          />

          {(search || statusFilter !== 'all' || dateFrom || dateTo || (user.isAdmin && deptFilter !== 'all')) && (
            <button
              type="button"
              className="button button-subtle button-small"
              onClick={() => {
                setSearch('')
                setStatusFilter('all')
                setDateFrom('')
                setDateTo('')
                if (user.isAdmin) setDeptFilter('all')
              }}
            >
              <RotateCcw size={13} /> Reset
            </button>
          )}
        </div>
      </div>

      <section className="panel report-sheet" id="printable-report-sheet">
        <header className="report-sheet-header">
          <div>
            <div className="eyebrow">LAGOS STATE UNIVERSITY · UNITRACK INVENTORY SYSTEM</div>
            <h2>{activeTemplate.label}</h2>
            <p>{activeTemplate.subtitle}</p>
          </div>
          <div className="report-sheet-meta">
            <div>
              <span>Unit / Scope</span>
              <b>{deptNameLabel}</b>
            </div>
            <div>
              <span>Prepared by</span>
              <b>{user.fullName}</b>
            </div>
            <div>
              <span>Generated</span>
              <b className="tabular-nums">{generatedAt}</b>
            </div>
          </div>
        </header>

        <div className="report-kpi-row">
          {summaryStats.map((stat) => (
            <div className="report-kpi-cell" key={stat.label}>
              <span>{stat.label}</span>
              <b className="tabular-nums">{stat.value}</b>
            </div>
          ))}
        </div>

        <div className="table-panel" style={{ marginTop: '16px' }}>
          {reportKind === 'executive' && (
            <table>
              <thead>
                <tr>
                  <th>TAG</th>
                  <th>EQUIPMENT</th>
                  <th>LOCATION</th>
                  <th>CUSTODIAN</th>
                  <th>STATUS / CONDITION</th>
                  <th>LAST AUDITED</th>
                  <th>VALUE</th>
                </tr>
              </thead>
              <tbody>
                {scopedAssets.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.assetTag}</td>
                    <td><b>{a.name}</b></td>
                    <td>{a.locationName}</td>
                    <td>{a.assignedToName || <span className="muted">Department pool</span>}</td>
                    <td>
                      <span className={`status-pill status-${a.status}`}>{a.status}</span>{' '}
                      <small className="muted">({a.condition})</small>
                    </td>
                    <td className="tabular-nums">{a.lastAuditedAt || 'Unverified'}</td>
                    <td className="tabular-nums">
                      {typeof a.purchaseCost === 'number' ? `$${a.purchaseCost.toLocaleString()}` : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reportKind === 'custody' && (
            <table>
              <thead>
                <tr>
                  <th>TAG</th>
                  <th>EQUIPMENT</th>
                  <th>LOCATION</th>
                  <th>CUSTODIAN</th>
                  <th>DUE / STANDING</th>
                  <th>STATUS</th>
                  <th>VALUE</th>
                </tr>
              </thead>
              <tbody>
                {custodyRows.map((a) => {
                  const due = getDueState(a.status, a.dueDate)
                  return (
                    <tr key={a.id}>
                      <td className="mono">{a.assetTag}</td>
                      <td><b>{a.name}</b></td>
                      <td>{a.locationName}</td>
                      <td>{a.assignedToName || 'Unassigned'}</td>
                      <td>
                        <span className={`warranty-text warranty-${due.tone === 'overdue' ? 'expired' : due.tone}`}>
                          {due.label || (a.status === 'missing' ? 'Reported missing' : 'On schedule')}
                        </span>
                      </td>
                      <td><span className={`status-pill status-${a.status}`}>{a.status}</span></td>
                      <td className="tabular-nums">
                        {typeof a.purchaseCost === 'number' ? `$${a.purchaseCost.toLocaleString()}` : '—'}
                      </td>
                    </tr>
                  )
                })}
                {!custodyRows.length && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty-state">
                        <FileText size={18} />
                        <p>No active custodies or missing assets in this scope.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {reportKind === 'maintenance' && (
            <table>
              <thead>
                <tr>
                  <th>TAG</th>
                  <th>EQUIPMENT</th>
                  <th>LOCATION</th>
                  <th>STATUS</th>
                  <th>CONDITION</th>
                  <th>VALUE</th>
                  <th>INCIDENT / REPAIR NOTES</th>
                </tr>
              </thead>
              <tbody>
                {maintenanceRows.map((a) => (
                  <tr key={a.id}>
                    <td className="mono">{a.assetTag}</td>
                    <td><b>{a.name}</b></td>
                    <td>{a.locationName}</td>
                    <td><span className={`status-pill status-${a.status}`}>{a.status}</span></td>
                    <td style={{ textTransform: 'capitalize' }}>{a.condition}</td>
                    <td className="tabular-nums">
                      {typeof a.purchaseCost === 'number' ? `$${a.purchaseCost.toLocaleString()}` : '—'}
                    </td>
                    <td style={{ whiteSpace: 'normal', maxWidth: '300px' }}>{a.notes || '—'}</td>
                  </tr>
                ))}
                {!maintenanceRows.length && (
                  <tr>
                    <td colSpan={7}>
                      <div className="empty-state">
                        <FileText size={18} />
                        <p>No damaged, maintenance, or disposed assets in this scope.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}

          {reportKind === 'inventory' && (
            <table>
              <thead>
                <tr>
                  <th>SKU</th>
                  <th>ITEM</th>
                  <th>LOCATION</th>
                  <th>ON HAND</th>
                  <th>MINIMUM</th>
                  <th>STATE</th>
                  <th>VALUE</th>
                </tr>
              </thead>
              <tbody>
                {scopedInventory.map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.sku}</td>
                    <td><b>{i.name}</b></td>
                    <td>{i.locationName}</td>
                    <td className="tabular-nums">{i.quantity} {i.unit}</td>
                    <td className="tabular-nums">{i.minimumQuantity}</td>
                    <td>
                      <span className={`stock-label ${i.isLowStock ? 'stock-low' : 'stock-ok'}`}>
                        {i.isLowStock ? 'Reorder soon' : 'In stock'}
                      </span>
                    </td>
                    <td className="tabular-nums">
                      {typeof i.unitCost === 'number'
                        ? `$${(i.unitCost * i.quantity).toLocaleString(undefined, { maximumFractionDigits: 2 })}`
                        : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {reportKind === 'accountability' && (
            <table>
              <thead>
                <tr>
                  <th>CUSTODIAN</th>
                  <th>ACTIVE LOANS</th>
                  <th>OVERDUE</th>
                  <th>MISSING</th>
                  <th>DAMAGED</th>
                  <th>TOTAL LOGGED ACTIONS</th>
                </tr>
              </thead>
              <tbody>
                {custodianRows.map((c) => (
                  <tr key={c.uid}>
                    <td><b>{c.name}</b></td>
                    <td className="tabular-nums">{c.activeLoans}</td>
                    <td className="tabular-nums">{c.overdueLoans}</td>
                    <td className="tabular-nums">{c.missingIncidents}</td>
                    <td className="tabular-nums">{c.damagedIncidents}</td>
                    <td className="tabular-nums">{c.totalEvents}</td>
                  </tr>
                ))}
                {!custodianRows.length && (
                  <tr>
                    <td colSpan={6}>
                      <div className="empty-state">
                        <FileText size={18} />
                        <p>No custodian records in this department scope yet.</p>
                      </div>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          )}
        </div>
      </section>
    </>
  )
}
