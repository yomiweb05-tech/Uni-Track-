import type { ActivityRecord, Asset, CustodianSummary, DirectoryUser } from '../types'
import { getDueState } from './warranty'

export function buildCustodianScorecards(
  assets: Asset[],
  directoryUsers: DirectoryUser[],
  activityLogs: ActivityRecord[],
): CustodianSummary[] {
  const map = new Map<string, CustodianSummary>()

  const ensure = (uid: string, name: string): CustodianSummary => {
    const existing = map.get(uid)
    if (existing) {
      if (!existing.name && name) existing.name = name
      return existing
    }
    const created: CustodianSummary = {
      uid,
      name: name || 'Department Member',
      activeLoans: 0,
      overdueLoans: 0,
      missingIncidents: 0,
      damagedIncidents: 0,
      totalEvents: 0,
    }
    map.set(uid, created)
    return created
  }

  for (const user of directoryUsers) {
    ensure(user.uid, user.fullName)
  }

  for (const asset of assets) {
    if (asset.assignedToId) {
      const entry = ensure(asset.assignedToId, asset.assignedToName || 'Custodian')
      if (asset.status === 'assigned') {
        entry.activeLoans += 1
        if (getDueState(asset.status, asset.dueDate).isOverdue) {
          entry.overdueLoans += 1
        }
      }
      if (asset.status === 'missing') {
        entry.missingIncidents += 1
      }
      if (asset.status === 'damaged') {
        entry.damagedIncidents += 1
      }
    }
  }

  for (const log of activityLogs) {
    const entry = map.get(log.actorId)
    if (entry) {
      entry.totalEvents += 1
    }
  }

  return Array.from(map.values())
    .filter(
      (c) =>
        c.activeLoans > 0 ||
        c.overdueLoans > 0 ||
        c.missingIncidents > 0 ||
        c.damagedIncidents > 0 ||
        c.totalEvents > 0,
    )
    .sort(
      (a, b) =>
        b.missingIncidents * 100 +
        b.overdueLoans * 20 +
        b.damagedIncidents * 10 +
        b.activeLoans -
        (a.missingIncidents * 100 +
          a.overdueLoans * 20 +
          a.damagedIncidents * 10 +
          a.activeLoans),
    )
}
