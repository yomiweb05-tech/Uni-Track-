import type { User as FirebaseUser } from 'firebase/auth'
import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  where,
  writeBatch,
} from 'firebase/firestore'
import { db, handleFirestoreError, OperationType } from './firebase'
import type {
  Asset,
  AssetCondition,
  AssetStatus,
  Category,
  Department,
  DirectoryUser,
  InventoryItem,
  Location,
  RequestKind,
  RequestRecord,
  RequestStatus,
  StockTransaction,
  User,
  UserRole,
} from './types'

export const BOOTSTRAPPED_ADMIN_EMAILS = ['kingyomite6@gmail.com', 'kingyomi50@gmail.com']

function isBootstrappedEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return BOOTSTRAPPED_ADMIN_EMAILS.includes(email.trim().toLowerCase())
}

function clampStr(value: string | null | undefined, max: number): string {
  return (value ?? '').trim().slice(0, max)
}

function clampNullableStr(value: string | null | undefined, max: number): string | null {
  const trimmed = (value ?? '').trim()
  if (!trimmed) return null
  return trimmed.slice(0, max)
}

function makeDocId(prefix: string): string {
  const raw = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replaceAll('-', '').slice(0, 16)
    : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`
  return `${prefix}_${raw}`
}

export function slugId(input: string): string {
  const slug = input
    .toLowerCase()
    .replaceAll(/[^a-z0-9]+/g, '_')
    .replaceAll(/^_+|_+$/g, '')
    .slice(0, 40)
  return slug || makeDocId('id')
}

export function toIsoString(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString()
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString()
  }
  if (typeof val === 'string') return val
  return new Date().toISOString()
}

export async function checkIsBootstrapSeeded(): Promise<boolean> {
  try {
    const snap = await getDoc(doc(db, 'meta', 'bootstrap'))
    return snap.exists()
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'meta/bootstrap')
  }
}

export async function loadUserProfile(fbUser: FirebaseUser): Promise<User | null> {
  const uid = fbUser.uid
  let userSnap
  try {
    userSnap = await getDoc(doc(db, 'users', uid))
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${uid}`)
  }

  let hasAdminDoc = false
  try {
    const adminSnap = await getDoc(doc(db, 'admins', uid))
    hasAdminDoc = adminSnap.exists()
  } catch {
    hasAdminDoc = false
  }

  if (!userSnap.exists()) {
    return null
  }

  const data = userSnap.data()
  const isAdmin = (isBootstrappedEmail(fbUser.email) && fbUser.emailVerified) || hasAdminDoc

  return {
    uid,
    fullName: String(data.fullName || fbUser.displayName || 'Workspace Member'),
    email: fbUser.email || '',
    role: (isAdmin ? 'super_admin' : data.role || 'staff_member') as UserRole,
    departmentId: String(data.departmentId || ''),
    departmentName: String(data.departmentName || ''),
    isActive: Boolean(data.isActive ?? true),
    isAdmin,
  }
}

export async function saveOnboardingProfile(
  fbUser: FirebaseUser,
  fullName: string,
  department: Department | null,
): Promise<User> {
  const uid = fbUser.uid
  const isAdmin = isBootstrappedEmail(fbUser.email) && fbUser.emailVerified
  const cleanName = clampStr(fullName || fbUser.displayName || 'Member', 120) || 'Member'
  const deptId = department?.id ?? ''
  const deptName = department?.name ?? (isAdmin ? 'University-wide' : '')
  const role: UserRole = isAdmin ? 'super_admin' : 'staff_member'

  const batch = writeBatch(db)
  batch.set(doc(db, 'users', uid), {
    uid,
    fullName: cleanName,
    role,
    departmentId: deptId,
    departmentName: deptName,
    isActive: true,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'users', uid, 'private', 'info'), {
    email: clampStr(fbUser.email || 'unknown@university.edu', 255),
    updatedAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`)
  }

  return {
    uid,
    fullName: cleanName,
    email: fbUser.email || '',
    role,
    departmentId: deptId,
    departmentName: deptName,
    isActive: true,
    isAdmin,
  }
}

export async function initializeStarterWorkspace(actor: User): Promise<void> {
  const alreadySeeded = await checkIsBootstrapSeeded()
  if (alreadySeeded) return

  // Batch 1: Core departments & categories (<= 10 docs)
  const batch1 = writeBatch(db)
  const starterDepts: Array<{ id: string; name: string; code: string }> = [
    { id: 'administration', name: 'Administration', code: 'ADM' },
    { id: 'computer_science', name: 'Computer Science', code: 'CS' },
    { id: 'engineering', name: 'Engineering', code: 'ENG' },
    { id: 'natural_sciences', name: 'Natural Sciences', code: 'SCI' },
  ]
  for (const d of starterDepts) {
    batch1.set(doc(db, 'departments', d.id), {
      name: d.name,
      code: d.code,
      createdAt: serverTimestamp(),
    })
  }
  const starterCats: Array<{ id: string; name: string }> = [
    { id: 'computing', name: 'Computing' },
    { id: 'laboratory', name: 'Laboratory' },
    { id: 'furniture', name: 'Furniture' },
    { id: 'office_supplies', name: 'Office supplies' },
  ]
  for (const c of starterCats) {
    batch1.set(doc(db, 'categories', c.id), {
      name: c.name,
      createdAt: serverTimestamp(),
    })
  }
  batch1.set(doc(db, 'meta', 'bootstrap'), {
    seededBy: actor.uid,
    seededAt: serverTimestamp(),
  })

  try {
    await batch1.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'meta/bootstrap')
  }

  // Batch 2: Starter locations, assets & consumables (<= 10 docs)
  const batch2 = writeBatch(db)
  batch2.set(doc(db, 'locations', 'loc_adm_main'), {
    name: 'Main Office',
    building: 'Administration Block',
    room: 'A-101',
    departmentId: 'administration',
    createdAt: serverTimestamp(),
  })
  batch2.set(doc(db, 'locations', 'loc_cs_lab'), {
    name: 'Systems & AI Lab',
    building: 'Science Complex',
    room: 'SC-204',
    departmentId: 'computer_science',
    createdAt: serverTimestamp(),
  })
  batch2.set(doc(db, 'locations', 'loc_eng_workshop'), {
    name: 'Mechatronics Workshop',
    building: 'Engineering Hall',
    room: 'E-112',
    departmentId: 'engineering',
    createdAt: serverTimestamp(),
  })
  batch2.set(doc(db, 'locations', 'loc_sci_store'), {
    name: 'Central Reagent Store',
    building: 'Science Complex',
    room: 'SC-014',
    departmentId: 'natural_sciences',
    createdAt: serverTimestamp(),
  })

  batch2.set(doc(db, 'assets', 'asset_starter_01'), {
    assetTag: 'CS-2026-001',
    name: 'MacBook Pro 14" M4 Pro',
    categoryId: 'computing',
    categoryName: 'Computing',
    locationId: 'loc_cs_lab',
    locationName: 'Systems & AI Lab',
    departmentId: 'computer_science',
    status: 'available',
    condition: 'new',
    assignedToId: null,
    assignedToName: null,
    purchaseDate: '2026-01-18',
    purchaseCost: 2199,
    warrantyExpiry: '2029-01-18',
    serialNumber: 'C02YM4PRO881',
    notes: 'Faculty research loaner workstation.',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  batch2.set(doc(db, 'assets', 'asset_starter_02'), {
    assetTag: 'ADM-2026-010',
    name: 'Epson PowerLite 4K Projector',
    categoryId: 'computing',
    categoryName: 'Computing',
    locationId: 'loc_adm_main',
    locationName: 'Main Office',
    departmentId: 'administration',
    status: 'available',
    condition: 'good',
    assignedToId: null,
    assignedToName: null,
    purchaseDate: '2025-08-12',
    purchaseCost: 1350,
    warrantyExpiry: '2027-01-05',
    serialNumber: 'EP4K-22910',
    notes: 'Boardroom and seminar checkout unit.',
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  batch2.set(doc(db, 'inventory', 'inv_starter_01'), {
    sku: 'CS-ETH-001',
    name: 'Cat6 Shielded Patch Cables (2m)',
    categoryId: 'computing',
    categoryName: 'Computing',
    locationId: 'loc_cs_lab',
    locationName: 'Systems & AI Lab',
    departmentId: 'computer_science',
    quantity: 36,
    minimumQuantity: 15,
    unit: 'cables',
    unitCost: 7.5,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  batch2.set(doc(db, 'inventory', 'inv_starter_02'), {
    sku: 'ADM-TON-58A',
    name: 'LaserJet 58A Black Toner Cartridge',
    categoryId: 'office_supplies',
    categoryName: 'Office supplies',
    locationId: 'loc_adm_main',
    locationName: 'Main Office',
    departmentId: 'administration',
    quantity: 2,
    minimumQuantity: 5,
    unit: 'cartridges',
    unitCost: 92,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  batch2.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: 'administration',
    action: 'workspace.initialized',
    entityType: 'system',
    entityId: 'bootstrap',
    details: 'Initialized starter departments, categories, locations, and baseline stock',
    createdAt: serverTimestamp(),
  })

  try {
    await batch2.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, 'starter-workspace')
  }
}

export async function fetchDepartments(): Promise<Department[]> {
  try {
    const q = query(collection(db, 'departments'), orderBy('name'), limit(100))
    const snap = await getDocs(q)
    return snap.docs.map((d) => ({
      id: d.id,
      name: String(d.data().name || ''),
      code: String(d.data().code || ''),
    }))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'departments')
  }
}

export async function fetchCategories(): Promise<Category[]> {
  try {
    const q = query(collection(db, 'categories'), orderBy('name'), limit(100))
    const snap = await getDocs(q)
    return snap.docs.map((d) => ({
      id: d.id,
      name: String(d.data().name || ''),
    }))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'categories')
  }
}

export async function fetchLocations(user: User): Promise<Location[]> {
  try {
    const base = collection(db, 'locations')
    const q = user.isAdmin
      ? query(base, orderBy('name'), limit(150))
      : query(base, where('departmentId', '==', user.departmentId), limit(150))
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => ({
        id: d.id,
        name: String(d.data().name || ''),
        building: String(d.data().building || ''),
        room: String(d.data().room || ''),
        departmentId: String(d.data().departmentId || ''),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'locations')
  }
}

export async function fetchDepartmentUsers(user: User): Promise<DirectoryUser[]> {
  try {
    const base = collection(db, 'users')
    const q = user.isAdmin
      ? query(base, limit(150))
      : query(base, where('departmentId', '==', user.departmentId), limit(150))
    const snap = await getDocs(q)
    const rows: DirectoryUser[] = snap.docs.map((d) => ({
      uid: d.id,
      fullName: String(d.data().fullName || ''),
      role: (d.data().role || 'staff_member') as UserRole,
      departmentId: String(d.data().departmentId || ''),
      departmentName: String(d.data().departmentName || ''),
      isActive: Boolean(d.data().isActive ?? true),
    }))
    if (user.isAdmin) {
      await Promise.all(
        rows.map(async (row) => {
          try {
            const pvt = await getDoc(doc(db, 'users', row.uid, 'private', 'info'))
            if (pvt.exists()) row.email = String(pvt.data().email || '')
          } catch {
            // Private info optional
          }
        }),
      )
    }
    return rows.sort((a, b) => a.fullName.localeCompare(b.fullName))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'users')
  }
}

export async function fetchStockTransactions(user: User): Promise<StockTransaction[]> {
  try {
    const base = collection(db, 'stockTransactions')
    const q = user.isAdmin
      ? query(base, orderBy('createdAt', 'desc'), limit(100))
      : query(base, where('departmentId', '==', user.departmentId), limit(100))
    const snap = await getDocs(q)
    return snap.docs
      .map((d) => ({
        id: d.id,
        inventoryItemId: String(d.data().inventoryItemId || ''),
        itemName: String(d.data().itemName || ''),
        unit: String(d.data().unit || 'units'),
        departmentId: String(d.data().departmentId || ''),
        quantityChange: Number(d.data().quantityChange || 0),
        reason: String(d.data().reason || ''),
        createdBy: String(d.data().createdBy || ''),
        createdByName: String(d.data().createdByName || ''),
        createdAt: toIsoString(d.data().createdAt),
      }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, 'stockTransactions')
  }
}

export async function createDepartment(actor: User, name: string, code: string): Promise<Department> {
  const cleanName = clampStr(name, 120)
  const cleanCode = clampStr(code, 24).toUpperCase() || cleanName.slice(0, 4).toUpperCase()
  const id = slugId(cleanName)
  const batch = writeBatch(db)
  batch.set(doc(db, 'departments', id), {
    name: cleanName,
    code: cleanCode,
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, 'locations', makeDocId('loc')), {
    name: clampStr(`${cleanName} Main Office`, 120),
    building: clampStr(`${cleanName} Block`, 120),
    room: '101',
    departmentId: id,
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: id,
    action: 'department.created',
    entityType: 'department',
    entityId: id,
    details: clampStr(`Created department ${cleanName} (${cleanCode})`, 320),
    createdAt: serverTimestamp(),
  })
  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `departments/${id}`)
  }
  return { id, name: cleanName, code: cleanCode }
}

export async function createCategory(actor: User, name: string): Promise<Category> {
  const cleanName = clampStr(name, 100)
  const id = slugId(cleanName)
  const deptId = actor.departmentId || 'administration'
  const batch = writeBatch(db)
  batch.set(doc(db, 'categories', id), {
    name: cleanName,
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: deptId,
    action: 'category.created',
    entityType: 'category',
    entityId: id,
    details: clampStr(`Added category ${cleanName}`, 320),
    createdAt: serverTimestamp(),
  })
  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `categories/${id}`)
  }
  return { id, name: cleanName }
}

export async function createLocation(
  actor: User,
  payload: { name: string; building: string; room: string; departmentId: string },
): Promise<Location> {
  const id = makeDocId('loc')
  const cleanName = clampStr(payload.name, 120)
  const cleanBuilding = clampStr(payload.building, 120)
  const cleanRoom = clampStr(payload.room, 64)
  const deptId = clampStr(payload.departmentId || actor.departmentId, 64)

  const batch = writeBatch(db)
  batch.set(doc(db, 'locations', id), {
    name: cleanName,
    building: cleanBuilding,
    room: cleanRoom,
    departmentId: deptId,
    createdAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: deptId,
    action: 'location.created',
    entityType: 'location',
    entityId: id,
    details: clampStr(`Created location ${cleanName}${cleanRoom ? ` (${cleanRoom})` : ''}`, 320),
    createdAt: serverTimestamp(),
  })
  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `locations/${id}`)
  }
  return { id, name: cleanName, building: cleanBuilding, room: cleanRoom, departmentId: deptId }
}

export async function createAsset(
  actor: User,
  payload: {
    assetTag: string
    name: string
    categoryId: string
    categoryName: string
    locationId: string
    locationName: string
    departmentId: string
    condition: AssetCondition
    purchaseDate: string | null
    purchaseCost: number | null
    warrantyExpiry: string | null
    serialNumber: string | null
    notes: string
  },
): Promise<void> {
  const id = makeDocId('asset')
  const tag = clampStr(payload.assetTag, 64)
  const name = clampStr(payload.name, 180)
  const batch = writeBatch(db)

  batch.set(doc(db, 'assets', id), {
    assetTag: tag,
    name,
    categoryId: payload.categoryId,
    categoryName: clampStr(payload.categoryName, 100),
    locationId: payload.locationId,
    locationName: clampStr(payload.locationName, 120),
    departmentId: payload.departmentId,
    status: 'available',
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    purchaseDate: clampNullableStr(payload.purchaseDate, 32),
    purchaseCost: payload.purchaseCost !== null && !Number.isNaN(payload.purchaseCost) ? Math.max(0, payload.purchaseCost) : null,
    warrantyExpiry: clampNullableStr(payload.warrantyExpiry, 32),
    serialNumber: clampNullableStr(payload.serialNumber, 120),
    notes: clampStr(payload.notes, 2000),
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: payload.departmentId,
    action: 'asset.created',
    entityType: 'asset',
    entityId: id,
    details: clampStr(`Registered ${tag} — ${name}`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `assets/${id}`)
  }
}

export async function updateAssetRecord(
  actor: User,
  asset: Asset,
  updates: {
    name: string
    assetTag: string
    categoryId: string
    categoryName: string
    locationId: string
    locationName: string
    status: AssetStatus
    condition: AssetCondition
    assignedToId: string | null
    assignedToName: string | null
    purchaseDate: string | null
    purchaseCost: number | null
    warrantyExpiry: string | null
    serialNumber: string | null
    notes: string
  },
): Promise<void> {
  const normalizedAssignedId = updates.status === 'available' ? null : updates.assignedToId
  const normalizedAssignedName = updates.status === 'available' ? null : updates.assignedToName
  const finalStatus: AssetStatus = normalizedAssignedId && updates.status === 'available' ? 'assigned' : updates.status

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    assetTag: clampStr(updates.assetTag, 64),
    name: clampStr(updates.name, 180),
    categoryId: updates.categoryId,
    categoryName: clampStr(updates.categoryName, 100),
    locationId: updates.locationId,
    locationName: clampStr(updates.locationName, 120),
    status: finalStatus,
    condition: updates.condition,
    assignedToId: normalizedAssignedId,
    assignedToName: normalizedAssignedName ? clampStr(normalizedAssignedName, 120) : null,
    purchaseDate: clampNullableStr(updates.purchaseDate, 32),
    purchaseCost: updates.purchaseCost !== null && !Number.isNaN(updates.purchaseCost) ? Math.max(0, updates.purchaseCost) : null,
    warrantyExpiry: clampNullableStr(updates.warrantyExpiry, 32),
    serialNumber: clampNullableStr(updates.serialNumber, 120),
    notes: clampStr(updates.notes, 2000),
    updatedAt: serverTimestamp(),
  })

  const summaryParts: string[] = [`Updated ${updates.assetTag}`]
  if (asset.status !== finalStatus) summaryParts.push(`status: ${finalStatus}`)
  if (asset.locationId !== updates.locationId) summaryParts.push(`moved to ${updates.locationName}`)
  if (normalizedAssignedName && asset.assignedToId !== normalizedAssignedId) {
    summaryParts.push(`assigned to ${normalizedAssignedName}`)
  }

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.updated',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(summaryParts.join(' · '), 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function createInventoryItem(
  actor: User,
  payload: {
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
  },
): Promise<void> {
  const id = makeDocId('inv')
  const qty = Math.max(0, Math.trunc(payload.quantity))
  const minQty = Math.max(0, Math.trunc(payload.minimumQuantity))
  const unit = clampStr(payload.unit || 'units', 32) || 'units'
  const name = clampStr(payload.name, 180)

  const batch = writeBatch(db)
  batch.set(doc(db, 'inventory', id), {
    sku: clampStr(payload.sku, 64),
    name,
    categoryId: payload.categoryId,
    categoryName: clampStr(payload.categoryName, 100),
    locationId: payload.locationId,
    locationName: clampStr(payload.locationName, 120),
    departmentId: payload.departmentId,
    quantity: qty,
    minimumQuantity: minQty,
    unit,
    unitCost: payload.unitCost !== null && !Number.isNaN(payload.unitCost) ? Math.max(0, payload.unitCost) : null,
    createdBy: actor.uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })

  if (qty > 0) {
    batch.set(doc(db, 'stockTransactions', makeDocId('tx')), {
      inventoryItemId: id,
      itemName: name,
      unit,
      departmentId: payload.departmentId,
      quantityChange: qty,
      reason: 'Initial stock balance',
      createdBy: actor.uid,
      createdByName: clampStr(actor.fullName, 120),
      createdAt: serverTimestamp(),
    })
  }

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: payload.departmentId,
    action: 'inventory.created',
    entityType: 'inventory_item',
    entityId: id,
    details: clampStr(`Added stock item ${name} (${qty} ${unit})`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `inventory/${id}`)
  }
}

export async function adjustInventoryStock(
  actor: User,
  item: InventoryItem,
  quantityChange: number,
  reason: string,
): Promise<void> {
  const delta = Math.trunc(quantityChange)
  if (delta === 0) throw new Error('Quantity change cannot be zero.')
  const nextQuantity = item.quantity + delta
  if (nextQuantity < 0) throw new Error('Stock cannot be adjusted below zero.')
  const cleanReason = clampStr(reason, 240)
  if (cleanReason.length < 3) throw new Error('Enter a reason of at least 3 characters.')

  const batch = writeBatch(db)
  batch.update(doc(db, 'inventory', item.id), {
    quantity: nextQuantity,
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'stockTransactions', makeDocId('tx')), {
    inventoryItemId: item.id,
    itemName: clampStr(item.name, 180),
    unit: clampStr(item.unit, 32),
    departmentId: item.departmentId,
    quantityChange: delta,
    reason: cleanReason,
    createdBy: actor.uid,
    createdByName: clampStr(actor.fullName, 120),
    createdAt: serverTimestamp(),
  })
  const signed = delta > 0 ? `+${delta}` : `${delta}`
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: item.departmentId,
    action: 'inventory.adjusted',
    entityType: 'inventory_item',
    entityId: item.id,
    details: clampStr(`${item.name}: ${signed} ${item.unit} — ${cleanReason}`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `inventory/${item.id}`)
  }
}

export async function submitRequest(
  actor: User,
  payload: {
    kind: RequestKind
    departmentId: string
    assetId: string | null
    inventoryItemId: string | null
    subject: string
    quantity: number
    note: string
  },
): Promise<void> {
  const id = makeDocId('req')
  const batch = writeBatch(db)
  batch.set(doc(db, 'requests', id), {
    kind: payload.kind,
    requesterId: actor.uid,
    requesterName: clampStr(actor.fullName, 120),
    departmentId: payload.departmentId,
    assetId: payload.assetId,
    inventoryItemId: payload.inventoryItemId,
    subject: clampStr(payload.subject, 180),
    quantity: Math.max(1, Math.trunc(payload.quantity)),
    note: clampStr(payload.note, 1000),
    reviewNote: '',
    status: 'pending',
    reviewedById: null,
    reviewedByName: null,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: payload.departmentId,
    action: 'request.created',
    entityType: 'request',
    entityId: id,
    details: clampStr(`Submitted ${payload.kind} request for ${payload.subject}`, 320),
    createdAt: serverTimestamp(),
  })
  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, `requests/${id}`)
  }
}

export async function reviewRequest(
  actor: User,
  request: RequestRecord,
  decision: Extract<RequestStatus, 'approved' | 'rejected'>,
  reviewNote: string,
  assets: Asset[],
  inventoryItems: InventoryItem[],
): Promise<void> {
  const batch = writeBatch(db)
  const cleanReviewNote = clampStr(reviewNote, 500)

  if (decision === 'approved') {
    if (request.kind === 'asset' && request.assetId) {
      const asset = assets.find((a) => a.id === request.assetId)
      if (!asset || asset.status !== 'available') {
        throw new Error('The requested asset is no longer available.')
      }
      batch.update(doc(db, 'assets', asset.id), {
        status: 'assigned',
        assignedToId: request.requesterId,
        assignedToName: clampStr(request.requesterName, 120),
        updatedAt: serverTimestamp(),
      })
    } else if (request.kind === 'inventory' && request.inventoryItemId) {
      const item = inventoryItems.find((i) => i.id === request.inventoryItemId)
      if (!item || item.quantity < request.quantity) {
        throw new Error('Insufficient stock available to approve this request.')
      }
      batch.update(doc(db, 'inventory', item.id), {
        quantity: item.quantity - request.quantity,
        updatedAt: serverTimestamp(),
      })
      batch.set(doc(db, 'stockTransactions', makeDocId('tx')), {
        inventoryItemId: item.id,
        itemName: clampStr(item.name, 180),
        unit: clampStr(item.unit, 32),
        departmentId: item.departmentId,
        quantityChange: -request.quantity,
        reason: clampStr(`Issued to ${request.requesterName} (request approved)`, 240),
        createdBy: actor.uid,
        createdByName: clampStr(actor.fullName, 120),
        createdAt: serverTimestamp(),
      })
    } else if (request.kind === 'maintenance' && request.assetId) {
      const asset = assets.find((a) => a.id === request.assetId)
      if (!asset || asset.status === 'disposed' || asset.status === 'missing') {
        throw new Error('This asset cannot be moved into maintenance.')
      }
      batch.update(doc(db, 'assets', asset.id), {
        status: 'maintenance',
        updatedAt: serverTimestamp(),
      })
    } else if (request.kind === 'return' && request.assetId) {
      const asset = assets.find((a) => a.id === request.assetId)
      if (!asset || asset.assignedToId !== request.requesterId) {
        throw new Error('This asset is not currently assigned to the requester.')
      }
      batch.update(doc(db, 'assets', asset.id), {
        status: 'available',
        assignedToId: null,
        assignedToName: null,
        updatedAt: serverTimestamp(),
      })
    }
  }

  batch.update(doc(db, 'requests', request.id), {
    status: decision,
    reviewedById: actor.uid,
    reviewedByName: clampStr(actor.fullName, 120),
    reviewNote: cleanReviewNote,
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: request.departmentId,
    action: `request.${decision}`,
    entityType: 'request',
    entityId: request.id,
    details: clampStr(`${decision === 'approved' ? 'Approved' : 'Rejected'} ${request.kind} request: ${request.subject}`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `requests/${request.id}`)
  }
}

export async function adminUpdateUserAccount(
  actor: User,
  targetUser: DirectoryUser,
  updates: {
    role: UserRole
    departmentId: string
    departmentName: string
    isActive: boolean
  },
): Promise<void> {
  const batch = writeBatch(db)
  batch.update(doc(db, 'users', targetUser.uid), {
    role: updates.role,
    departmentId: updates.departmentId,
    departmentName: clampStr(updates.departmentName, 120),
    isActive: updates.isActive,
    updatedAt: serverTimestamp(),
  })

  if (updates.role === 'super_admin') {
    batch.set(doc(db, 'admins', targetUser.uid), {
      grantedBy: actor.uid,
      createdAt: serverTimestamp(),
    })
  } else if (targetUser.role === 'super_admin' && targetUser.uid !== actor.uid) {
    batch.delete(doc(db, 'admins', targetUser.uid))
  }

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: updates.departmentId || actor.departmentId || 'administration',
    action: 'user.updated',
    entityType: 'user',
    entityId: targetUser.uid,
    details: clampStr(`Updated ${targetUser.fullName}: ${updates.role}${updates.isActive ? '' : ' (suspended)'}`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${targetUser.uid}`)
  }
}

export async function ensureAdminDocForBootstrappedUser(uid: string): Promise<void> {
  try {
    await setDoc(doc(db, 'admins', uid), {
      grantedBy: uid,
      createdAt: serverTimestamp(),
    })
  } catch {
    // Non-fatal if already exists or handled by email token rule
  }
}
