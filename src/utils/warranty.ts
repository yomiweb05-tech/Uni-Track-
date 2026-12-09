export function getWarrantyState(warrantyExpiry: string | null): {
  label: string
  tone: 'ok' | 'warn' | 'expired' | 'none'
} {
  if (!warrantyExpiry) return { label: 'Not recorded', tone: 'none' }
  const expiryMs = Date.parse(warrantyExpiry)
  if (Number.isNaN(expiryMs)) return { label: warrantyExpiry, tone: 'none' }
  const daysLeft = Math.ceil((expiryMs - Date.now()) / 86_400_000)
  if (daysLeft < 0) return { label: `Expired (${warrantyExpiry})`, tone: 'expired' }
  if (daysLeft <= 30) return { label: `Expiring in ${daysLeft}d`, tone: 'warn' }
  return { label: `Valid until ${warrantyExpiry}`, tone: 'ok' }
}

export function getDueState(
  status: string,
  dueDate: string | null,
): {
  isOverdue: boolean
  label: string
  tone: 'ok' | 'warn' | 'overdue' | 'none'
} {
  if (status !== 'assigned' || !dueDate) {
    return { isOverdue: false, label: '', tone: 'none' }
  }
  const todayStr = new Date().toISOString().slice(0, 10)
  const diffDays = Math.ceil((Date.parse(dueDate) - Date.parse(todayStr)) / 86_400_000)
  if (Number.isNaN(diffDays)) {
    return { isOverdue: false, label: `Due ${dueDate}`, tone: 'none' }
  }
  if (diffDays < 0) {
    const overdueDays = Math.abs(diffDays)
    return {
      isOverdue: true,
      label: `Overdue ${overdueDays}d (due ${dueDate})`,
      tone: 'overdue',
    }
  }
  if (diffDays <= 3) {
    return {
      isOverdue: false,
      label: diffDays === 0 ? 'Due today' : `Due in ${diffDays}d`,
      tone: 'warn',
    }
  }
  return { isOverdue: false, label: `Due ${dueDate}`, tone: 'ok' }
}
