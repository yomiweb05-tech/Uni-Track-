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
