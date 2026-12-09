export type UserRole =
  | 'super_admin'
  | 'departmental_admin'
  | 'inventory_officer'
  | 'staff_member'
  | 'student'
  | 'auditor'

export type AssetStatus =
  | 'available'
  | 'assigned'
  | 'maintenance'
  | 'damaged'
  | 'disposed'
  | 'missing'

export type AssetCondition = 'new' | 'good' | 'fair' | 'poor' | 'damaged'
export type RequestKind = 'asset' | 'inventory' | 'maintenance' | 'return'
export type RequestStatus = 'pending' | 'approved' | 'rejected'

export type User = {
  uid: string
  fullName: string
  email: string
  role: UserRole
  departmentId: string
  departmentName: string
  isActive: boolean
  isAdmin: boolean
}

export type DirectoryUser = {
  uid: string
  fullName: string
  email?: string
  role: UserRole
  departmentId: string
  departmentName: string
  isActive: boolean
}

export type Department = {
  id: string
  name: string
  code: string
}

export type Category = {
  id: string
  name: string
}

export type Location = {
  id: string
  name: string
  building: string
  room: string
  departmentId: string
}

export type Asset = {
  id: string
  assetTag: string
  name: string
  categoryId: string
  categoryName: string
  locationId: string
  locationName: string
  departmentId: string
  status: AssetStatus
  condition: AssetCondition
  assignedToId: string | null
  assignedToName: string | null
  purchaseDate: string | null
  purchaseCost: number | null
  warrantyExpiry: string | null
  serialNumber: string | null
  notes: string
  dueDate: string | null
  lastAuditedAt: string | null
  lastAuditedBy: string | null
  createdBy: string
  createdAt: string
  updatedAt: string
}

export type InventoryItem = {
  id: string
  sku: string
  name: string
  categoryId: string
  categoryName: string
  locationId: string
  locationName: string
  departmentId: string
  quantity: number
  minimumQuantity: number
  unit: string
  unitCost: number | null
  supplier: string
  isLowStock: boolean
  createdBy: string
  createdAt: string
  updatedAt: string
}

export type StockTransaction = {
  id: string
  inventoryItemId: string
  itemName: string
  unit: string
  departmentId: string
  quantityChange: number
  reason: string
  createdBy: string
  createdByName: string
  createdAt: string
}

export type RequestRecord = {
  id: string
  kind: RequestKind
  requesterId: string
  requesterName: string
  departmentId: string
  assetId: string | null
  inventoryItemId: string | null
  subject: string
  quantity: number
  note: string
  reviewNote: string
  status: RequestStatus
  reviewedById: string | null
  reviewedByName: string | null
  createdAt: string
  updatedAt: string
}

export type ActivityRecord = {
  id: string
  actorId: string
  actorName: string
  departmentId: string
  action: string
  entityType: string
  entityId: string | null
  details: string
  createdAt: string
}

export type CustodianSummary = {
  uid: string
  name: string
  activeLoans: number
  overdueLoans: number
  missingIncidents: number
  damagedIncidents: number
  totalEvents: number
}

export type Dashboard = {
  total_assets: number
  available_assets: number
  assigned_assets: number
  maintenance_assets: number
  damaged_assets: number
  missing_assets: number
  disposed_assets: number
  total_asset_value: number
  expiring_warranties: number
  overdue_assets: number
  audited_assets: number
  inventory_items: number
  low_stock_items: number
  total_stock_value: number
  pending_requests: number
  asset_statuses: Record<string, number>
  inventory_by_category: Record<string, number>
  recent_activity: ActivityRecord[]
}
