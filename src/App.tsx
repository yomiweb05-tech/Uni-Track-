import { zodResolver } from '@hookform/resolvers/zod'
import type { User as FirebaseUser } from 'firebase/auth'
import { onAuthStateChanged, signInWithPopup, signOut } from 'firebase/auth'
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore'
import {
  Activity,
  Archive,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Boxes,
  Building2,
  Check,
  ClipboardList,
  LayoutDashboard,
  LogOut,
  MapPin,
  PackagePlus,
  Plus,
  Printer,
  Search,
  ShieldCheck,
  Sparkles,
  Tag,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { useLocation, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { AssetDetailModal } from './components/AssetDetailModal'
import { AssetTagPrintModal } from './components/AssetTagPrintModal'
import { getWarrantyState } from './utils/warranty'
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase'
import {
  adminUpdateUserAccount,
  adjustInventoryStock,
  BOOTSTRAPPED_ADMIN_EMAILS,
  checkIsBootstrapSeeded,
  createAsset,
  createCategory,
  createDepartment,
  createInventoryItem,
  createLocation,
  ensureAdminDocForBootstrappedUser,
  fetchCategories,
  fetchDepartments,
  fetchDepartmentUsers,
  fetchLocations,
  fetchStockTransactions,
  initializeStarterWorkspace,
  loadUserProfile,
  reviewRequest,
  saveOnboardingProfile,
  submitRequest,
  toIsoString,
} from './firestoreService'
import type {
  ActivityRecord,
  Asset,
  Category,
  Dashboard,
  Department,
  DirectoryUser,
  InventoryItem,
  Location,
  RequestRecord,
  StockTransaction,
  User,
  UserRole,
} from './types'
import { downloadCsv } from './utils/exportCsv'

const DashboardCharts = lazy(() => import('./DashboardCharts'))

const assetSchema = z.object({
  assetTag: z.string().min(2, 'Enter an asset tag').max(64),
  name: z.string().min(2, 'Enter an asset name').max(180),
  categoryId: z.string().min(1, 'Select a category'),
  locationId: z.string().min(1, 'Select a location'),
  departmentId: z.string().optional(),
  condition: z.enum(['new', 'good', 'fair', 'poor', 'damaged']),
  serialNumber: z.string().max(120).optional(),
  purchaseDate: z.string().max(32).optional(),
  purchaseCost: z.union([z.coerce.number().min(0), z.literal('')]).optional(),
  warrantyExpiry: z.string().max(32).optional(),
  notes: z.string().max(2000).optional(),
})
type AssetForm = z.input<typeof assetSchema>

const inventorySchema = z.object({
  sku: z.string().min(2, 'Enter an item code').max(64),
  name: z.string().min(2, 'Enter an item name').max(180),
  categoryId: z.string().min(1, 'Select a category'),
  locationId: z.string().min(1, 'Select a location'),
  departmentId: z.string().optional(),
  quantity: z.coerce.number().int().min(0),
  minimumQuantity: z.coerce.number().int().min(0),
  unit: z.string().min(1, 'Enter a unit').max(32),
  unitCost: z.union([z.coerce.number().min(0), z.literal('')]).optional(),
})
type InventoryForm = z.input<typeof inventorySchema>

const roleLabels: Record<string, string> = {
  super_admin: 'Super administrator',
  departmental_admin: 'Department administrator',
  inventory_officer: 'Inventory officer',
  staff_member: 'Staff member',
  auditor: 'Read-only auditor',
}

const routeLabels: Record<string, string> = {
  '/': 'Overview',
  '/assets': 'Assets',
  '/inventory': 'Inventory',
  '/requests': 'Requests',
  '/locations': 'Locations & Units',
  '/activity': 'Activity log',
  '/admin': 'Admin panel',
}

const routePaths: Record<string, string> = {
  Overview: '/',
  Assets: '/assets',
  Inventory: '/inventory',
  Requests: '/requests',
  'Locations & Units': '/locations',
  'Activity log': '/activity',
  'Admin panel': '/admin',
}

function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)

  const syncSignedInUser = useCallback(async (nextFbUser: FirebaseUser | null) => {
    setFbUser(nextFbUser)
    if (!nextFbUser) {
      setUser(null)
      setNeedsOnboarding(false)
      setAuthLoading(false)
      return
    }
    try {
      const emailLower = (nextFbUser.email || '').toLowerCase()
      if (BOOTSTRAPPED_ADMIN_EMAILS.includes(emailLower) && nextFbUser.emailVerified) {
        await ensureAdminDocForBootstrappedUser(nextFbUser.uid)
      }
      const profile = await loadUserProfile(nextFbUser)
      if (!profile) {
        setUser(null)
        setNeedsOnboarding(true)
      } else {
        setUser(profile)
        setNeedsOnboarding(false)
      }
    } catch {
      setUser(null)
      setNeedsOnboarding(true)
    } finally {
      setAuthLoading(false)
    }
  }, [])

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      void syncSignedInUser(nextUser)
    })
    return unsubscribe
  }, [syncSignedInUser])

  async function handleGoogleSignIn() {
    await signInWithPopup(auth, googleProvider)
  }

  async function handleSignOut() {
    await signOut(auth)
  }

  if (authLoading) {
    return (
      <div className="boot-screen">
        <div className="spinner" />
        Loading your workspace
      </div>
    )
  }

  if (!fbUser) {
    return <LoginPage onGoogleSignIn={handleGoogleSignIn} />
  }

  if (needsOnboarding || !user) {
    return (
      <OnboardingPage
        fbUser={fbUser}
        onCompleted={(createdUser) => {
          setUser(createdUser)
          setNeedsOnboarding(false)
        }}
        onSignOut={handleSignOut}
      />
    )
  }

  if (!user.isActive) {
    return (
      <div className="boot-screen" style={{ padding: '24px' }}>
        <div className="panel" style={{ maxWidth: '420px', padding: '28px', textAlign: 'center' }}>
          <h2 style={{ margin: '0 0 8px', fontFamily: 'Manrope, sans-serif', fontSize: '18px' }}>
            Account suspended
          </h2>
          <p className="muted" style={{ fontSize: '12px', marginBottom: '18px' }}>
            Your workspace access is currently disabled. Contact your department administrator.
          </p>
          <button className="button button-subtle" onClick={() => void handleSignOut()}>
            Sign out
          </button>
        </div>
      </div>
    )
  }

  return <Workspace user={user} onSignOut={handleSignOut} onRefreshUser={() => void syncSignedInUser(fbUser)} />
}

function LoginPage({ onGoogleSignIn }: { onGoogleSignIn: () => Promise<void> }) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleSignIn() {
    setError('')
    setBusy(true)
    try {
      await onGoogleSignIn()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('popup-closed-by-user')) {
        setError('Sign-in was cancelled before completion.')
      } else {
        setError('Unable to sign in with Google right now. Please allow popups and try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-art">
        <div className="brand brand-light">
          <span className="brand-mark">
            <Boxes size={20} />
          </span>
          <span>unitrack</span>
        </div>
        <div className="login-message">
          <div className="eyebrow">DEPARTMENTAL ASSET MANAGEMENT</div>
          <h1>Everything in its right place.</h1>
          <p>
            One accountable system for university equipment custody, consumable reorder thresholds,
            maintenance workflows, and audit-ready stock ledgers.
          </p>
          <img src="/student.jpg" alt="University lab member" className="login-student-image" />
        </div>
        <div className="art-footer">
          <span className="art-grid" />
          <span>Built for departmental accountability.</span>
        </div>
      </div>
      <section className="login-panel">
        <div className="login-card">
          <span className="eyebrow">WELCOME BACK</span>
          <h2>Sign in to UniTrack</h2>
          <p className="muted">
            Sign in with your university Google account to access your department inventory and asset requests.
          </p>

          <div className="login-highlights">
            <div>
              <Tag size={14} />
              <span>Track asset custody, warranties, and printable barcode tags</span>
            </div>
            <div>
              <Boxes size={14} />
              <span>Monitor low-stock alerts and immutable stock ledgers</span>
            </div>
            <div>
              <ClipboardList size={14} />
              <span>Approve equipment checkouts, returns, and maintenance</span>
            </div>
          </div>

          {error && (
            <div className="form-error" role="alert" style={{ marginBottom: '14px' }}>
              {error}
            </div>
          )}

          <button
            type="button"
            className="button button-primary button-wide"
            disabled={busy}
            onClick={() => void handleSignIn()}
          >
            {busy ? 'Connecting…' : 'Continue with Google'}
            <ArrowUpRight size={17} />
          </button>

          <div className="login-note">
            <ShieldCheck size={16} /> Protected multi-department workspace with role-based access
          </div>
        </div>
        <div className="login-copyright">© 2026 UniTrack · Departmental Inventory</div>
      </section>
    </main>
  )
}

function OnboardingPage({
  fbUser,
  onCompleted,
  onSignOut,
}: {
  fbUser: FirebaseUser
  onCompleted: (user: User) => void
  onSignOut: () => Promise<void>
}) {
  const [departments, setDepartments] = useState<Department[]>([])
  const [fullName, setFullName] = useState(fbUser.displayName || '')
  const [departmentId, setDepartmentId] = useState('')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [error, setError] = useState('')

  const isBootstrappedAdmin =
    Boolean(fbUser.emailVerified) &&
    BOOTSTRAPPED_ADMIN_EMAILS.includes((fbUser.email || '').toLowerCase())

  useEffect(() => {
    let active = true
    async function load() {
      try {
        const [depts, isSeeded] = await Promise.all([
          fetchDepartments(),
          checkIsBootstrapSeeded(),
        ])
        if (!active) return
        setDepartments(depts)
        setSeeded(isSeeded)
        if (depts.length > 0) {
          setDepartmentId(depts[0].id)
        }
      } catch {
        if (active) setError('Could not load university departments.')
      } finally {
        if (active) setLoading(false)
      }
    }
    void load()
    return () => {
      active = false
    }
  }, [])

  async function handleInitializeStarter() {
    setSeeding(true)
    setError('')
    try {
      const tempActor: User = {
        uid: fbUser.uid,
        fullName: fullName.trim() || fbUser.displayName || 'System Administrator',
        email: fbUser.email || '',
        role: 'super_admin',
        departmentId: 'administration',
        departmentName: 'Administration',
        isActive: true,
        isAdmin: true,
      }
      await initializeStarterWorkspace(tempActor)
      const depts = await fetchDepartments()
      setDepartments(depts)
      setSeeded(true)
      if (depts.length > 0) setDepartmentId(depts[0].id)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Starter workspace could not be initialized.')
    } finally {
      setSeeding(false)
    }
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (!fullName.trim()) {
      setError('Enter your full name.')
      return
    }
    if (!isBootstrappedAdmin && !departmentId) {
      setError('Select your department to continue.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const selectedDept = departments.find((d) => d.id === departmentId) ?? null
      const profile = await saveOnboardingProfile(fbUser, fullName.trim(), selectedDept)
      onCompleted(profile)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save your profile.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="login-page">
      <div className="login-art">
        <div className="brand brand-light">
          <span className="brand-mark">
            <Boxes size={20} />
          </span>
          <span>unitrack</span>
        </div>
        <div className="login-message">
          <div className="eyebrow">WORKSPACE SETUP</div>
          <h1>Join your department.</h1>
          <p>
            Select the academic or administrative unit you belong to so your equipment register,
            stock alerts, and request approvals stay scoped to your team.
          </p>
        </div>
        <div className="art-footer">
          <span className="art-grid" />
          <span>Signed in as {fbUser.email}</span>
        </div>
      </div>

      <section className="login-panel">
        <div className="login-card">
          <span className="eyebrow">PROFILE SETUP</span>
          <h2>Complete your profile</h2>
          <p className="muted">Confirm your display name and department assignment.</p>

          {isBootstrappedAdmin && !seeded && !loading && (
            <div className="bootstrap-banner" style={{ marginTop: '18px', marginBottom: '0' }}>
              <div>
                <h3>First-time workspace setup</h3>
                <p>Seed starter departments, categories, and sample equipment.</p>
              </div>
              <button
                type="button"
                className="button button-subtle button-small"
                disabled={seeding}
                onClick={() => void handleInitializeStarter()}
              >
                <Sparkles size={14} /> {seeding ? 'Seeding…' : 'Initialize'}
              </button>
            </div>
          )}

          <form className="login-form" onSubmit={handleSubmit}>
            <label>
              Full name
              <input
                value={fullName}
                onChange={(e) => setFullName(e.target.value)}
                placeholder="Jane Doe"
                required
                minLength={2}
              />
            </label>
            <label>
              Department
              <select
                value={departmentId}
                onChange={(e) => setDepartmentId(e.target.value)}
                required={!isBootstrappedAdmin}
                disabled={loading}
              >
                <option value="">
                  {isBootstrappedAdmin ? 'University-wide super admin access' : 'Select department'}
                </option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            {error && (
              <div className="form-error" role="alert">
                {error}
              </div>
            )}
            <button className="button button-primary button-wide" disabled={busy || loading}>
              {busy ? 'Saving…' : 'Enter workspace'}
              <ArrowUpRight size={17} />
            </button>
          </form>

          <button
            type="button"
            className="text-button"
            style={{ marginTop: '14px' }}
            onClick={() => void onSignOut()}
          >
            Sign in with a different account
          </button>
        </div>
      </section>
    </main>
  )
}

function Workspace({
  user,
  onSignOut,
  onRefreshUser,
}: {
  user: User
  onSignOut: () => Promise<void>
  onRefreshUser: () => void
}) {
  const navigate = useNavigate()
  const path = useLocation().pathname
  const active = routeLabels[path] ?? 'Overview'
  const setActive = useCallback((label: string) => navigate(routePaths[label] ?? '/'), [navigate])

  const [mobileMenu, setMobileMenu] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)

  const [assets, setAssets] = useState<Asset[]>([])
  const [inventory, setInventory] = useState<InventoryItem[]>([])
  const [requests, setRequests] = useState<RequestRecord[]>([])
  const [activityLogs, setActivityLogs] = useState<ActivityRecord[]>([])
  const [departments, setDepartments] = useState<Department[]>([])
  const [categories, setCategories] = useState<Category[]>([])
  const [locations, setLocations] = useState<Location[]>([])
  const [directoryUsers, setDirectoryUsers] = useState<DirectoryUser[]>([])
  const [stockTransactions, setStockTransactions] = useState<StockTransaction[]>([])
  const [bootstrapSeeded, setBootstrapSeeded] = useState(true)
  const [seeding, setSeeding] = useState(false)
  const [referenceError, setReferenceError] = useState('')

  const [assetStatusFilter, setAssetStatusFilter] = useState<string>('all')
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low'>('all')

  const refreshReferences = useCallback(async () => {
    try {
      const [depts, cats, locs, usersList, txs, seeded] = await Promise.all([
        fetchDepartments(),
        fetchCategories(),
        fetchLocations(user),
        fetchDepartmentUsers(user),
        fetchStockTransactions(user),
        checkIsBootstrapSeeded(),
      ])
      setDepartments(depts)
      setCategories(cats)
      setLocations(locs)
      setDirectoryUsers(usersList)
      setStockTransactions(txs)
      setBootstrapSeeded(seeded)
      setReferenceError('')
    } catch {
      setReferenceError('Some workspace directories could not be refreshed.')
    }
  }, [user])

  useEffect(() => {
    void refreshReferences()
  }, [refreshReferences])

  // Real-time bounded listeners for core operational collections
  useEffect(() => {
    const assetsQ = user.isAdmin
      ? query(collection(db, 'assets'), limit(200))
      : query(collection(db, 'assets'), where('departmentId', '==', user.departmentId), limit(200))

    const unsubAssets = onSnapshot(
      assetsQ,
      (snap) => {
        const rows: Asset[] = snap.docs
          .map((d) => {
            const v = d.data()
            return {
              id: d.id,
              assetTag: String(v.assetTag || ''),
              name: String(v.name || ''),
              categoryId: String(v.categoryId || ''),
              categoryName: String(v.categoryName || ''),
              locationId: String(v.locationId || ''),
              locationName: String(v.locationName || ''),
              departmentId: String(v.departmentId || ''),
              status: v.status as Asset['status'],
              condition: v.condition as Asset['condition'],
              assignedToId: v.assignedToId ? String(v.assignedToId) : null,
              assignedToName: v.assignedToName ? String(v.assignedToName) : null,
              purchaseDate: v.purchaseDate ? String(v.purchaseDate) : null,
              purchaseCost: typeof v.purchaseCost === 'number' ? v.purchaseCost : null,
              warrantyExpiry: v.warrantyExpiry ? String(v.warrantyExpiry) : null,
              serialNumber: v.serialNumber ? String(v.serialNumber) : null,
              notes: String(v.notes || ''),
              createdBy: String(v.createdBy || ''),
              createdAt: toIsoString(v.createdAt),
              updatedAt: toIsoString(v.updatedAt),
            }
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        setAssets(rows)
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'assets'),
    )

    const invQ = user.isAdmin
      ? query(collection(db, 'inventory'), limit(200))
      : query(collection(db, 'inventory'), where('departmentId', '==', user.departmentId), limit(200))

    const unsubInv = onSnapshot(
      invQ,
      (snap) => {
        const rows: InventoryItem[] = snap.docs
          .map((d) => {
            const v = d.data()
            const qty = Number(v.quantity ?? 0)
            const minQty = Number(v.minimumQuantity ?? 0)
            return {
              id: d.id,
              sku: String(v.sku || ''),
              name: String(v.name || ''),
              categoryId: String(v.categoryId || ''),
              categoryName: String(v.categoryName || ''),
              locationId: String(v.locationId || ''),
              locationName: String(v.locationName || ''),
              departmentId: String(v.departmentId || ''),
              quantity: qty,
              minimumQuantity: minQty,
              unit: String(v.unit || 'units'),
              unitCost: typeof v.unitCost === 'number' ? v.unitCost : null,
              isLowStock: qty <= minQty,
              createdBy: String(v.createdBy || ''),
              createdAt: toIsoString(v.createdAt),
              updatedAt: toIsoString(v.updatedAt),
            }
          })
          .sort((a, b) => a.name.localeCompare(b.name))
        setInventory(rows)
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'inventory'),
    )

    const reqQ = user.isAdmin
      ? query(collection(db, 'requests'), limit(150))
      : user.role === 'staff_member'
        ? query(
            collection(db, 'requests'),
            where('departmentId', '==', user.departmentId),
            where('requesterId', '==', user.uid),
            limit(150),
          )
        : query(collection(db, 'requests'), where('departmentId', '==', user.departmentId), limit(150))

    const unsubReq = onSnapshot(
      reqQ,
      (snap) => {
        const rows: RequestRecord[] = snap.docs
          .map((d) => {
            const v = d.data()
            return {
              id: d.id,
              kind: v.kind as RequestRecord['kind'],
              requesterId: String(v.requesterId || ''),
              requesterName: String(v.requesterName || ''),
              departmentId: String(v.departmentId || ''),
              assetId: v.assetId ? String(v.assetId) : null,
              inventoryItemId: v.inventoryItemId ? String(v.inventoryItemId) : null,
              subject: String(v.subject || ''),
              quantity: Number(v.quantity ?? 1),
              note: String(v.note || ''),
              reviewNote: String(v.reviewNote || ''),
              status: v.status as RequestRecord['status'],
              reviewedById: v.reviewedById ? String(v.reviewedById) : null,
              reviewedByName: v.reviewedByName ? String(v.reviewedByName) : null,
              createdAt: toIsoString(v.createdAt),
              updatedAt: toIsoString(v.updatedAt),
            }
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        setRequests(rows)
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'requests'),
    )

    const actQ = user.isAdmin
      ? query(collection(db, 'activityLogs'), limit(100))
      : query(collection(db, 'activityLogs'), where('departmentId', '==', user.departmentId), limit(100))

    const unsubAct = onSnapshot(
      actQ,
      (snap) => {
        const rows: ActivityRecord[] = snap.docs
          .map((d) => {
            const v = d.data()
            return {
              id: d.id,
              actorId: String(v.actorId || ''),
              actorName: String(v.actorName || ''),
              departmentId: String(v.departmentId || ''),
              action: String(v.action || ''),
              entityType: String(v.entityType || ''),
              entityId: v.entityId ? String(v.entityId) : null,
              details: String(v.details || ''),
              createdAt: toIsoString(v.createdAt),
            }
          })
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        setActivityLogs(rows)
      },
      (err) => handleFirestoreError(err, OperationType.LIST, 'activityLogs'),
    )

    return () => {
      unsubAssets()
      unsubInv()
      unsubReq()
      unsubAct()
    }
  }, [user.departmentId, user.isAdmin, user.role, user.uid])

  const dashboard = useMemo<Dashboard>(() => {
    const statusCounts: Record<string, number> = {}
    let totalAssetValue = 0
    let expiringWarranties = 0
    for (const a of assets) {
      statusCounts[a.status] = (statusCounts[a.status] || 0) + 1
      if (typeof a.purchaseCost === 'number') totalAssetValue += a.purchaseCost
      const warranty = getWarrantyState(a.warrantyExpiry)
      if (warranty.tone === 'warn' || warranty.tone === 'expired') {
        expiringWarranties += 1
      }
    }

    const invByCat: Record<string, number> = {}
    let lowStockItems = 0
    let totalStockValue = 0
    for (const item of inventory) {
      invByCat[item.categoryName] = (invByCat[item.categoryName] || 0) + item.quantity
      if (item.isLowStock) lowStockItems += 1
      if (typeof item.unitCost === 'number') totalStockValue += item.unitCost * item.quantity
    }

    const pendingRequests = requests.filter((r) => r.status === 'pending').length

    return {
      total_assets: assets.length,
      available_assets: statusCounts.available || 0,
      assigned_assets: statusCounts.assigned || 0,
      maintenance_assets: statusCounts.maintenance || 0,
      damaged_assets: statusCounts.damaged || 0,
      disposed_assets: statusCounts.disposed || 0,
      total_asset_value: totalAssetValue,
      expiring_warranties: expiringWarranties,
      inventory_items: inventory.length,
      low_stock_items: lowStockItems,
      total_stock_value: totalStockValue,
      pending_requests: pendingRequests,
      asset_statuses: statusCounts,
      inventory_by_category: invByCat,
      recent_activity: activityLogs.slice(0, 6),
    }
  }, [activityLogs, assets, inventory, requests])

  const [todayLabel] = useState(() =>
    new Intl.DateTimeFormat('en', { weekday: 'short', day: 'numeric', month: 'short' }).format(new Date()),
  )
  const [greeting] = useState(() => {
    const hour = new Date().getHours()
    return hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  })

  const nav = [
    {
      title: 'WORKSPACE',
      items: [
        { label: 'Overview', icon: LayoutDashboard },
        { label: 'Assets', icon: Tag },
        { label: 'Inventory', icon: Archive },
        { label: 'Requests', icon: ClipboardList },
      ],
    },
    {
      title: 'MANAGEMENT',
      items: [
        { label: 'Locations & Units', icon: MapPin },
        { label: 'Activity log', icon: Activity },
        ...(user.isAdmin ? [{ label: 'Admin panel', icon: ShieldCheck }] : []),
      ],
    },
  ]

  async function handleBootstrapWorkspace() {
    setSeeding(true)
    try {
      await initializeStarterWorkspace(user)
      await refreshReferences()
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div className="app-shell">
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">
            <Boxes size={20} />
          </span>
          <span>unitrack</span>
        </div>
        <div className="department-card">
          <span className="department-icon">
            <Building2 size={17} />
          </span>
          <span>
            <b>{user.departmentName || 'University-wide access'}</b>
            <small>{roleLabels[user.role] ?? 'Workspace'}</small>
          </span>
        </div>
        <nav className="side-nav">
          {nav.map((section) => (
            <div className="nav-section" key={section.title}>
              <span className="nav-heading">{section.title}</span>
              {section.items.map(({ label, icon: Icon }) => (
                <button
                  key={label}
                  className={`nav-link ${active === label ? 'nav-active' : ''}`}
                  onClick={() => {
                    setActive(label)
                    setMobileMenu(false)
                  }}
                >
                  <Icon size={17} />
                  <span>{label}</span>
                  {label === 'Requests' && dashboard.pending_requests > 0 && (
                    <span className="nav-count">{dashboard.pending_requests}</span>
                  )}
                  {label === 'Inventory' && dashboard.low_stock_items > 0 && (
                    <span className="nav-count">{dashboard.low_stock_items}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </nav>
        <div className="sidebar-bottom">
          <div className="help-card">
            <span className="help-icon">
              <ShieldCheck size={17} />
            </span>
            <b>Accountability active</b>
            <p>All custody changes, stock movements, and approvals are logged in real time.</p>
          </div>
          <div className="user-card">
            <div className="avatar">
              {user.fullName
                .split(' ')
                .map((part) => part[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </div>
            <span className="user-info">
              <b>{user.fullName}</b>
              <small>{roleLabels[user.role] ?? user.role}</small>
            </span>
            <button aria-label="Sign out" className="icon-button" onClick={() => void onSignOut()}>
              <LogOut size={17} />
            </button>
          </div>
        </div>
      </aside>
      {mobileMenu && (
        <button className="mobile-backdrop" onClick={() => setMobileMenu(false)} aria-label="Close menu" />
      )}
      <main className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu-button"
            onClick={() => setMobileMenu(true)}
            aria-label="Open menu"
          >
            <Boxes size={20} />
          </button>
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span className="crumb-slash">/</span>
            <b>{active}</b>
          </div>
          <div className="topbar-actions">
            <div className="date-chip">{todayLabel}</div>
            <div className="notification-wrap">
              <button
                className="icon-button notification-button"
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell size={18} />
                {(dashboard.pending_requests > 0 || dashboard.low_stock_items > 0) && <i />}
              </button>
              {notificationsOpen && (
                <div className="notification-popover">
                  <b>Operational alerts</b>
                  <p>
                    {dashboard.pending_requests > 0
                      ? `${dashboard.pending_requests} request${dashboard.pending_requests === 1 ? '' : 's'} awaiting review.`
                      : 'No pending requests right now.'}
                  </p>
                  <p>
                    {dashboard.low_stock_items > 0
                      ? `${dashboard.low_stock_items} stock item${dashboard.low_stock_items === 1 ? '' : 's'} below minimum threshold.`
                      : 'All consumables are above minimum stock.'}
                  </p>
                  {dashboard.pending_requests > 0 && (
                    <button
                      className="text-button"
                      style={{ marginTop: '8px' }}
                      onClick={() => {
                        setNotificationsOpen(false)
                        navigate('/requests')
                      }}
                    >
                      Open requests <ArrowUpRight size={14} />
                    </button>
                  )}
                </div>
              )}
            </div>
            <div className="topbar-divider" />
            <div className="topbar-user">
              <div className="avatar avatar-small">{user.fullName.slice(0, 1).toUpperCase()}</div>
              <span>{user.fullName.split(' ')[0]}</span>
            </div>
          </div>
        </header>

        <div className="page-content">
          {referenceError && <div className="error-banner">{referenceError}</div>}
          {user.isAdmin && !bootstrapSeeded && (
            <div className="bootstrap-banner">
              <div>
                <h3>Initialize starter university workspace</h3>
                <p>
                  Populate sample departments, categories, rooms, equipment, and stock items to start immediately.
                </p>
              </div>
              <button
                type="button"
                className="button button-primary"
                disabled={seeding}
                onClick={() => void handleBootstrapWorkspace()}
              >
                <Sparkles size={15} /> {seeding ? 'Initializing…' : 'Initialize starter data'}
              </button>
            </div>
          )}

          {active === 'Overview' && (
            <DashboardPage
              greeting={greeting}
              data={dashboard}
              onNavigateSection={setActive}
              onJumpLowStock={() => {
                setInventoryFilter('low')
                setActive('Inventory')
              }}
              onJumpMaintenance={() => {
                setAssetStatusFilter('maintenance')
                setActive('Assets')
              }}
            />
          )}

          {active === 'Assets' && (
            <AssetsPage
              user={user}
              assets={assets}
              categories={categories}
              locations={locations}
              departments={departments}
              directoryUsers={directoryUsers}
              activityLogs={activityLogs}
              statusFilter={assetStatusFilter}
              setStatusFilter={setAssetStatusFilter}
            />
          )}

          {active === 'Inventory' && (
            <InventoryPage
              user={user}
              items={inventory}
              transactions={stockTransactions}
              categories={categories}
              locations={locations}
              departments={departments}
              filterMode={inventoryFilter}
              setFilterMode={setInventoryFilter}
              onRefreshLedger={() => void refreshReferences()}
            />
          )}

          {active === 'Requests' && (
            <RequestsPage
              user={user}
              requests={requests}
              assets={assets}
              items={inventory}
              onReviewed={() => void refreshReferences()}
            />
          )}

          {active === 'Locations & Units' && (
            <LocationsPage
              user={user}
              departments={departments}
              locations={locations}
              categories={categories}
              onRefresh={() => void refreshReferences()}
            />
          )}

          {active === 'Activity log' && <ActivityPage rows={activityLogs} />}

          {active === 'Admin panel' && (
            <AdminPage
              user={user}
              departments={departments}
              users={directoryUsers}
              bootstrapSeeded={bootstrapSeeded}
              onSeed={handleBootstrapWorkspace}
              onRefresh={() => {
                void refreshReferences()
                onRefreshUser()
              }}
            />
          )}
        </div>
      </main>
    </div>
  )
}

function PageHeading({
  eyebrow,
  title,
  description,
  action,
}: {
  eyebrow: string
  title: string
  description: string
  action?: ReactNode
}) {
  return (
    <div className="page-heading">
      <div>
        <div className="eyebrow">{eyebrow}</div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action && <div className="page-heading-actions">{action}</div>}
    </div>
  )
}

function DashboardPage({
  greeting,
  data,
  onNavigateSection,
  onJumpLowStock,
  onJumpMaintenance,
}: {
  greeting: string
  data: Dashboard
  onNavigateSection: (section: string) => void
  onJumpLowStock: () => void
  onJumpMaintenance: () => void
}) {
  function exportReport() {
    downloadCsv(
      `unitrack-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Metric', 'Value'],
      [
        ['Registered assets', data.total_assets],
        ['Available assets', data.available_assets],
        ['Assigned assets', data.assigned_assets],
        ['In maintenance', data.maintenance_assets],
        ['Damaged assets', data.damaged_assets],
        ['Asset book value (USD)', data.total_asset_value.toFixed(2)],
        ['Expiring/expired warranties', data.expiring_warranties],
        ['Stock items', data.inventory_items],
        ['Low stock items', data.low_stock_items],
        ['Stock valuation (USD)', data.total_stock_value.toFixed(2)],
        ['Pending requests', data.pending_requests],
      ],
    )
  }

  const metrics = [
    {
      label: 'Registered assets',
      value: data.total_assets.toLocaleString(),
      icon: Tag,
      tone: 'violet',
      note: `${data.available_assets} available · $${data.total_asset_value.toLocaleString()} value`,
    },
    {
      label: 'Assigned assets',
      value: data.assigned_assets.toLocaleString(),
      icon: ArrowUpRight,
      tone: 'blue',
      note: 'Active custody checkouts',
    },
    {
      label: 'Stock items',
      value: data.inventory_items.toLocaleString(),
      icon: Boxes,
      tone: 'green',
      note: `${data.low_stock_items} below reorder threshold`,
    },
    {
      label: 'Pending requests',
      value: data.pending_requests.toLocaleString(),
      icon: ClipboardList,
      tone: 'amber',
      note: 'Awaiting officer review',
    },
  ]

  return (
    <>
      <PageHeading
        eyebrow="DEPARTMENT SNAPSHOT"
        title={greeting}
        description="Real-time equipment custody, consumable thresholds, and approval queues."
        action={
          <button className="button button-subtle" onClick={exportReport}>
            <ArrowDownRight size={16} /> Export summary CSV
          </button>
        }
      />

      <section className="metric-grid">
        {metrics.map(({ label, value, icon: Icon, tone, note }) => (
          <article className="metric-card" key={label}>
            <div className={`metric-icon ${tone}`}>
              <Icon size={18} />
            </div>
            <div className="metric-label">{label}</div>
            <div className="metric-value tabular-nums">{value}</div>
            <div className="metric-note">{note}</div>
          </article>
        ))}
      </section>

      <section className="alert-strip">
        <button
          type="button"
          className={`alert-item ${data.low_stock_items > 0 ? 'warn' : 'ok'}`}
          onClick={onJumpLowStock}
        >
          <span className="alert-item-copy">
            <b>Reorder alerts</b>
            <span>{data.low_stock_items > 0 ? 'Items at or below minimum stock' : 'All stock levels healthy'}</span>
          </span>
          <span className="alert-item-count">{data.low_stock_items}</span>
        </button>

        <button
          type="button"
          className={`alert-item ${data.maintenance_assets + data.damaged_assets > 0 ? 'danger' : 'ok'}`}
          onClick={onJumpMaintenance}
        >
          <span className="alert-item-copy">
            <b>Maintenance & damaged</b>
            <span>Equipment needing repair or inspection</span>
          </span>
          <span className="alert-item-count">{data.maintenance_assets + data.damaged_assets}</span>
        </button>

        <button
          type="button"
          className={`alert-item ${data.expiring_warranties > 0 ? 'warn' : 'ok'}`}
          onClick={() => onNavigateSection('Assets')}
        >
          <span className="alert-item-copy">
            <b>Warranty watch</b>
            <span>Expired or expiring within 30 days</span>
          </span>
          <span className="alert-item-count">{data.expiring_warranties}</span>
        </button>
      </section>

      <Suspense
        fallback={
          <div className="chart-grid">
            <div className="panel trend-panel">Loading charts…</div>
          </div>
        }
      >
        <DashboardCharts data={data} />
      </Suspense>

      <section className="panel activity-panel">
        <div className="panel-heading">
          <div>
            <h3>Recent activity</h3>
            <p>A running audit record of changes in your workspace</p>
          </div>
          <button className="text-button" onClick={() => onNavigateSection('Activity log')}>
            View activity <ArrowUpRight size={15} />
          </button>
        </div>
        <ActivityRows rows={data.recent_activity} />
      </section>
    </>
  )
}

function AssetsPage({
  user,
  assets,
  categories,
  locations,
  departments,
  directoryUsers,
  activityLogs,
  statusFilter,
  setStatusFilter,
}: {
  user: User
  assets: Asset[]
  categories: Category[]
  locations: Location[]
  departments: Department[]
  directoryUsers: DirectoryUser[]
  activityLogs: ActivityRecord[]
  statusFilter: string
  setStatusFilter: (status: string) => void
}) {
  const [search, setSearch] = useState('')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [modal, setModal] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [printingAsset, setPrintingAsset] = useState<Asset | null>(null)

  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const shown = useMemo(
    () =>
      assets.filter((asset) => {
        if (statusFilter !== 'all' && asset.status !== statusFilter) return false
        if (categoryFilter !== 'all' && asset.categoryId !== categoryFilter) return false
        if (search.trim()) {
          const hay = `${asset.assetTag} ${asset.name} ${asset.serialNumber ?? ''} ${asset.assignedToName ?? ''}`.toLowerCase()
          if (!hay.includes(search.toLowerCase())) return false
        }
        return true
      }),
    [assets, categoryFilter, search, statusFilter],
  )

  function exportAssetsCsv() {
    downloadCsv(
      `unitrack-assets-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Asset Tag', 'Name', 'Category', 'Location', 'Status', 'Condition', 'Custodian', 'Serial Number', 'Purchase Cost', 'Warranty Expiry'],
      shown.map((a) => [
        a.assetTag,
        a.name,
        a.categoryName,
        a.locationName,
        a.status,
        a.condition,
        a.assignedToName ?? '',
        a.serialNumber ?? '',
        a.purchaseCost ?? '',
        a.warrantyExpiry ?? '',
      ]),
    )
  }

  return (
    <>
      <PageHeading
        eyebrow="ASSET REGISTER"
        title="Assets"
        description="Track equipment ownership, room location, warranty coverage, and tag labels."
        action={
          <>
            <button className="button button-subtle" onClick={exportAssetsCsv} disabled={!shown.length}>
              <ArrowDownRight size={16} /> Export CSV
            </button>
            {canEdit && (
              <button className="button button-primary" onClick={() => setModal(true)}>
                <Plus size={17} /> Register asset
              </button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="search-field">
            <Search size={16} />
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search tag, name, serial, or custodian"
            />
          </div>
          <div className="segmented" role="tablist" aria-label="Asset status filter">
            {[
              { id: 'all', label: 'All' },
              { id: 'available', label: 'Available' },
              { id: 'assigned', label: 'Assigned' },
              { id: 'maintenance', label: 'Maintenance' },
              { id: 'damaged', label: 'Damaged' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={statusFilter === tab.id ? 'seg-active' : ''}
                onClick={() => setStatusFilter(tab.id)}
              >
                {tab.label}
              </button>
            ))}
          </div>
          <select
            className="filter-select"
            aria-label="Filter by category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
          >
            <option value="all">All categories</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </div>
        <span className="result-count">{shown.length} records</span>
      </div>

      <div className="panel table-panel">
        <table>
          <thead>
            <tr>
              <th>ASSET</th>
              <th>CATEGORY</th>
              <th>LOCATION</th>
              <th>CUSTODIAN</th>
              <th>WARRANTY</th>
              <th>STATUS</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((asset) => {
              const warranty = getWarrantyState(asset.warrantyExpiry)
              return (
                <tr
                  key={asset.id}
                  className="clickable-row"
                  onClick={() => setSelectedAsset(asset)}
                >
                  <td>
                    <div className="entity-cell">
                      <span className="table-icon">
                        <Tag size={16} />
                      </span>
                      <span>
                        <b>{asset.name}</b>
                        <small className="mono">
                          {asset.assetTag}
                          {asset.serialNumber ? ` · S/N ${asset.serialNumber}` : ''}
                        </small>
                      </span>
                    </div>
                  </td>
                  <td>{asset.categoryName}</td>
                  <td>{asset.locationName}</td>
                  <td>{asset.assignedToName ?? <span className="muted">—</span>}</td>
                  <td>
                    <span className={`warranty-text warranty-${warranty.tone}`}>{warranty.label}</span>
                  </td>
                  <td>
                    <StatusPill value={asset.status} />
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => setPrintingAsset(asset)}
                        title="Print barcode label"
                      >
                        <Printer size={13} />
                      </button>
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => setSelectedAsset(asset)}
                      >
                        {canEdit ? 'Manage' : 'Details'}
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
            {!shown.length && (
              <tr>
                <td colSpan={7}>
                  <EmptyState
                    text={assets.length ? 'No assets match your active filters.' : 'No assets have been registered yet.'}
                  />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <AssetModal
          user={user}
          categories={categories}
          locations={locations}
          departments={departments}
          onClose={() => setModal(false)}
          onSaved={() => setModal(false)}
        />
      )}

      {selectedAsset && (
        <AssetDetailModal
          asset={selectedAsset}
          user={user}
          canEdit={canEdit}
          categories={categories}
          locations={locations}
          users={directoryUsers}
          activityLogs={activityLogs}
          onClose={() => setSelectedAsset(null)}
          onSaved={() => setSelectedAsset(null)}
          onPrintTag={(target) => {
            setSelectedAsset(null)
            setPrintingAsset(target)
          }}
        />
      )}

      {printingAsset && (
        <AssetTagPrintModal
          asset={printingAsset}
          departmentName={
            departments.find((d) => d.id === printingAsset.departmentId)?.name ??
            user.departmentName
          }
          onClose={() => setPrintingAsset(null)}
        />
      )}
    </>
  )
}

function InventoryPage({
  user,
  items,
  transactions,
  categories,
  locations,
  departments,
  filterMode,
  setFilterMode,
  onRefreshLedger,
}: {
  user: User
  items: InventoryItem[]
  transactions: StockTransaction[]
  categories: Category[]
  locations: Location[]
  departments: Department[]
  filterMode: 'all' | 'low'
  setFilterMode: (mode: 'all' | 'low') => void
  onRefreshLedger: () => void
}) {
  const [viewTab, setViewTab] = useState<'levels' | 'ledger'>('levels')
  const [modal, setModal] = useState(false)
  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null)
  const [search, setSearch] = useState('')

  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const shown = useMemo(
    () =>
      items.filter((item) => {
        if (filterMode === 'low' && !item.isLowStock) return false
        if (search.trim()) {
          const hay = `${item.name} ${item.sku} ${item.locationName}`.toLowerCase()
          if (!hay.includes(search.toLowerCase())) return false
        }
        return true
      }),
    [filterMode, items, search],
  )

  const lowStockItems = useMemo(() => items.filter((i) => i.isLowStock), [items])
  const totalValue = useMemo(
    () => items.reduce((acc, item) => acc + (item.unitCost ?? 0) * item.quantity, 0),
    [items],
  )

  function exportReorderCsv() {
    downloadCsv(
      `unitrack-reorder-list-${new Date().toISOString().slice(0, 10)}.csv`,
      ['SKU', 'Item Name', 'Location', 'On Hand', 'Minimum Required', 'Recommended Order Qty', 'Unit'],
      lowStockItems.map((i) => [
        i.sku,
        i.name,
        i.locationName,
        i.quantity,
        i.minimumQuantity,
        Math.max(1, i.minimumQuantity * 2 - i.quantity),
        i.unit,
      ]),
    )
  }

  return (
    <>
      <PageHeading
        eyebrow="STOCK CONTROL"
        title="Inventory"
        description="Monitor consumables, reorder alerts, and immutable stock movement history."
        action={
          <>
            <button
              className="button button-subtle"
              onClick={exportReorderCsv}
              disabled={!lowStockItems.length}
            >
              <ArrowDownRight size={16} /> Reorder CSV ({lowStockItems.length})
            </button>
            {canEdit && (
              <button className="button button-primary" onClick={() => setModal(true)}>
                <PackagePlus size={17} /> Add stock item
              </button>
            )}
          </>
        }
      />

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="segmented" role="tablist" aria-label="Inventory view">
            <button
              type="button"
              className={viewTab === 'levels' ? 'seg-active' : ''}
              onClick={() => setViewTab('levels')}
            >
              Stock levels
            </button>
            <button
              type="button"
              className={viewTab === 'ledger' ? 'seg-active' : ''}
              onClick={() => setViewTab('ledger')}
            >
              Stock ledger ({transactions.length})
            </button>
          </div>

          {viewTab === 'levels' && (
            <>
              <div className="search-field">
                <Search size={16} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Search stock by name or SKU"
                />
              </div>
              <div className="segmented" role="tablist" aria-label="Stock filter">
                <button
                  type="button"
                  className={filterMode === 'all' ? 'seg-active' : ''}
                  onClick={() => setFilterMode('all')}
                >
                  All items
                </button>
                <button
                  type="button"
                  className={filterMode === 'low' ? 'seg-active' : ''}
                  onClick={() => setFilterMode('low')}
                >
                  Reorder needed ({lowStockItems.length})
                </button>
              </div>
            </>
          )}
        </div>
        <span className="result-count">
          {viewTab === 'levels' ? `${shown.length} items` : `${transactions.length} entries`}
        </span>
      </div>

      <div className="inventory-summary">
        <div className="inventory-summary-group">
          <span className="inventory-summary-item">
            <Boxes size={17} /> <b className="tabular-nums">{items.length}</b> stock SKUs
          </span>
          <span className="inventory-summary-item tabular-nums">
            Estimated stock value: <b>${totalValue.toLocaleString(undefined, { maximumFractionDigits: 2 })}</b>
          </span>
        </div>
        <span className="low-stock-summary tabular-nums">
          <i /> {lowStockItems.length} below minimum threshold
        </span>
      </div>

      {viewTab === 'levels' ? (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>ITEM</th>
                <th>CATEGORY</th>
                <th>LOCATION</th>
                <th>ON HAND</th>
                <th>MINIMUM</th>
                <th>STOCK LEVEL</th>
                {canEdit && <th />}
              </tr>
            </thead>
            <tbody>
              {shown.map((item) => (
                <tr key={item.id}>
                  <td>
                    <div className="entity-cell">
                      <span className="table-icon table-icon-blue">
                        <Boxes size={16} />
                      </span>
                      <span>
                        <b>{item.name}</b>
                        <small className="mono">{item.sku}</small>
                      </span>
                    </div>
                  </td>
                  <td>{item.categoryName}</td>
                  <td>{item.locationName}</td>
                  <td className="tabular-nums">
                    <b>{item.quantity}</b> <span className="muted">{item.unit}</span>
                  </td>
                  <td className="tabular-nums">{item.minimumQuantity}</td>
                  <td>
                    <span className={`stock-label ${item.isLowStock ? 'stock-low' : 'stock-ok'}`}>
                      <i />
                      {item.isLowStock ? 'Reorder soon' : 'In stock'}
                    </span>
                  </td>
                  {canEdit && (
                    <td>
                      <button
                        className="button button-small button-subtle"
                        onClick={() => setAdjusting(item)}
                      >
                        Adjust
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={canEdit ? 7 : 6}>
                    <EmptyState
                      text={
                        items.length
                          ? 'No stock items match your filter.'
                          : 'No inventory has been recorded yet.'
                      }
                    />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="panel table-panel">
          <table>
            <thead>
              <tr>
                <th>DATE</th>
                <th>ITEM</th>
                <th>CHANGE</th>
                <th>REASON</th>
                <th>RECORDED BY</th>
              </tr>
            </thead>
            <tbody>
              {transactions.map((tx) => (
                <tr key={tx.id}>
                  <td className="tabular-nums">{new Date(tx.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}</td>
                  <td><b>{tx.itemName}</b></td>
                  <td className={`tabular-nums ${tx.quantityChange > 0 ? 'delta-in' : 'delta-out'}`}>
                    {tx.quantityChange > 0 ? `+${tx.quantityChange}` : tx.quantityChange} {tx.unit}
                  </td>
                  <td>{tx.reason}</td>
                  <td>{tx.createdByName}</td>
                </tr>
              ))}
              {!transactions.length && (
                <tr>
                  <td colSpan={5}>
                    <EmptyState text="No stock adjustments have been recorded yet." />
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <InventoryModal
          user={user}
          categories={categories}
          locations={locations}
          departments={departments}
          onClose={() => setModal(false)}
          onSaved={() => {
            setModal(false)
            onRefreshLedger()
          }}
        />
      )}

      {adjusting && (
        <AdjustStockModal
          user={user}
          item={adjusting}
          onClose={() => setAdjusting(null)}
          onSaved={() => {
            setAdjusting(null)
            onRefreshLedger()
          }}
        />
      )}
    </>
  )
}

function RequestsPage({
  user,
  requests,
  assets,
  items,
  onReviewed,
}: {
  user: User
  requests: RequestRecord[]
  assets: Asset[]
  items: InventoryItem[]
  onReviewed: () => void
}) {
  const [modal, setModal] = useState(false)
  const [reviewing, setReviewing] = useState<{ request: RequestRecord; decision: 'approved' | 'rejected' } | null>(null)
  const [reviewNote, setReviewNote] = useState('')
  const [busyReview, setBusyReview] = useState(false)
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'approved' | 'rejected'>('all')
  const [error, setError] = useState('')

  const canReview = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const shown = useMemo(
    () => requests.filter((r) => statusFilter === 'all' || r.status === statusFilter),
    [requests, statusFilter],
  )

  async function confirmReview(event: FormEvent) {
    event.preventDefault()
    if (!reviewing) return
    setBusyReview(true)
    setError('')
    try {
      await reviewRequest(user, reviewing.request, reviewing.decision, reviewNote, assets, items)
      setReviewing(null)
      setReviewNote('')
      onReviewed()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request could not be updated.')
    } finally {
      setBusyReview(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="REQUESTS"
        title="Requests"
        description="Submit equipment checkouts, stock requisitions, returns, and maintenance reports."
        action={
          user.role !== 'auditor' ? (
            <button className="button button-primary" onClick={() => setModal(true)}>
              <Plus size={17} /> New request
            </button>
          ) : undefined
        }
      />

      {error && <div className="error-banner">{error}</div>}

      <div className="toolbar">
        <div className="segmented" role="tablist" aria-label="Request status filter">
          {[
            { id: 'all', label: 'All' },
            { id: 'pending', label: 'Pending' },
            { id: 'approved', label: 'Approved' },
            { id: 'rejected', label: 'Rejected' },
          ].map((tab) => (
            <button
              key={tab.id}
              type="button"
              className={statusFilter === tab.id ? 'seg-active' : ''}
              onClick={() => setStatusFilter(tab.id as typeof statusFilter)}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <span className="result-count">{shown.length} requests</span>
      </div>

      <div className="panel table-panel">
        <table>
          <thead>
            <tr>
              <th>REQUEST</th>
              <th>QTY</th>
              <th>SUBMITTED BY</th>
              <th>DATE</th>
              <th>STATUS</th>
              {canReview && <th>ACTION</th>}
            </tr>
          </thead>
          <tbody>
            {shown.map((request) => (
              <tr key={request.id}>
                <td>
                  <div className="entity-cell">
                    <span className="table-icon table-icon-amber">
                      <ClipboardList size={16} />
                    </span>
                    <span>
                      <b>{request.subject}</b>
                      <small>
                        {request.kind} · {request.note || 'No requester note'}
                        {request.reviewNote ? ` · Review: ${request.reviewNote}` : ''}
                      </small>
                    </span>
                  </div>
                </td>
                <td className="tabular-nums">{request.quantity}</td>
                <td>{request.requesterName}</td>
                <td className="tabular-nums">{new Date(request.createdAt).toLocaleDateString()}</td>
                <td>
                  <StatusPill value={request.status} />
                </td>
                {canReview && (
                  <td>
                    {request.status === 'pending' ? (
                      <div className="row-actions">
                        <button
                          title="Approve"
                          className="action-button approve"
                          onClick={() => {
                            setReviewNote('')
                            setReviewing({ request, decision: 'approved' })
                          }}
                        >
                          <Check size={16} />
                        </button>
                        <button
                          title="Reject"
                          className="action-button reject"
                          onClick={() => {
                            setReviewNote('')
                            setReviewing({ request, decision: 'rejected' })
                          }}
                        >
                          <X size={16} />
                        </button>
                      </div>
                    ) : (
                      <span className="muted">
                        {request.reviewedByName ? `By ${request.reviewedByName}` : 'Reviewed'}
                      </span>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {!shown.length && (
              <tr>
                <td colSpan={canReview ? 6 : 5}>
                  <EmptyState text="There are no requests matching this view." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {modal && (
        <RequestModal
          user={user}
          assets={assets}
          items={items}
          onClose={() => setModal(false)}
          onSaved={() => setModal(false)}
        />
      )}

      {reviewing && (
        <Modal
          title={`${reviewing.decision === 'approved' ? 'Approve' : 'Reject'} request`}
          onClose={() => setReviewing(null)}
        >
          <form className="modal-form" onSubmit={confirmReview}>
            <p className="muted modal-intro">
              {reviewing.request.kind.toUpperCase()} · <b>{reviewing.request.subject}</b> (requested by{' '}
              {reviewing.request.requesterName})
            </p>
            <label className="field">
              Reviewer note (optional)
              <textarea
                rows={3}
                value={reviewNote}
                onChange={(e) => setReviewNote(e.target.value)}
                placeholder={
                  reviewing.decision === 'approved'
                    ? 'e.g. Pickup at Science Lab Desk B'
                    : 'e.g. Scheduled for annual maintenance'
                }
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="button button-subtle"
                onClick={() => setReviewing(null)}
              >
                Cancel
              </button>
              <button className="button button-primary" disabled={busyReview}>
                {busyReview
                  ? 'Saving…'
                  : reviewing.decision === 'approved'
                    ? 'Confirm approval'
                    : 'Confirm rejection'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </>
  )
}

function LocationsPage({
  user,
  departments,
  locations,
  categories,
  onRefresh,
}: {
  user: User
  departments: Department[]
  locations: Location[]
  categories: Category[]
  onRefresh: () => void
}) {
  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)
  const [locName, setLocName] = useState('')
  const [locBuilding, setLocBuilding] = useState('')
  const [locRoom, setLocRoom] = useState('')
  const [locDeptId, setLocDeptId] = useState(user.departmentId || departments[0]?.id || '')
  const [catName, setCatName] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function handleAddLocation(event: FormEvent) {
    event.preventDefault()
    if (!canEdit) return
    setBusy(true)
    setError('')
    try {
      await createLocation(user, {
        name: locName,
        building: locBuilding,
        room: locRoom,
        departmentId: user.isAdmin ? locDeptId || user.departmentId : user.departmentId,
      })
      setLocName('')
      setLocBuilding('')
      setLocRoom('')
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Location could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  async function handleAddCategory(event: FormEvent) {
    event.preventDefault()
    if (!canEdit) return
    setBusy(true)
    setError('')
    try {
      await createCategory(user, catName)
      setCatName('')
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Category could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="FACILITIES & TAXONOMY"
        title="Locations & Units"
        description="Organize storage rooms, laboratories, buildings, and equipment categories."
      />

      {error && <div className="error-banner">{error}</div>}

      <div className="admin-grid">
        <section className="panel admin-card">
          <div className="panel-heading">
            <div>
              <h3>Rooms & storage locations</h3>
              <p>Physical places where departmental equipment and supplies live</p>
            </div>
          </div>
          {canEdit && (
            <form className="admin-inline-form" onSubmit={handleAddLocation}>
              <input
                value={locName}
                onChange={(e) => setLocName(e.target.value)}
                placeholder="Location name (e.g. Optics Lab)"
                required
                minLength={2}
              />
              <input
                value={locBuilding}
                onChange={(e) => setLocBuilding(e.target.value)}
                placeholder="Building"
              />
              <input
                value={locRoom}
                onChange={(e) => setLocRoom(e.target.value)}
                placeholder="Room #"
                style={{ maxWidth: '90px' }}
              />
              {user.isAdmin && (
                <select value={locDeptId} onChange={(e) => setLocDeptId(e.target.value)}>
                  {departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              )}
              <button className="button button-primary" disabled={busy || locName.trim().length < 2}>
                <Plus size={15} /> Add
              </button>
            </form>
          )}
          <div className="admin-list">
            {locations.map((loc) => (
              <div className="admin-list-row" key={loc.id}>
                <span className="admin-list-row-main">
                  <MapPin size={15} />
                  <span>
                    <b>{loc.name}</b>{' '}
                    <small>
                      {[loc.building, loc.room ? `Room ${loc.room}` : ''].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                </span>
                <small>{departments.find((d) => d.id === loc.departmentId)?.code ?? ''}</small>
              </div>
            ))}
            {!locations.length && <EmptyState text="No locations recorded yet." />}
          </div>
        </section>

        <section className="panel admin-card">
          <div className="panel-heading">
            <div>
              <h3>Equipment & stock categories</h3>
              <p>Standardized classifications across your inventory</p>
            </div>
          </div>
          {canEdit && (
            <form className="admin-inline-form" onSubmit={handleAddCategory}>
              <input
                value={catName}
                onChange={(e) => setCatName(e.target.value)}
                placeholder="New category (e.g. Audio Visual)"
                required
                minLength={2}
              />
              <button className="button button-primary" disabled={busy || catName.trim().length < 2}>
                <Plus size={15} /> Add
              </button>
            </form>
          )}
          <div className="admin-list">
            {categories.map((cat) => (
              <div className="admin-list-row" key={cat.id}>
                <span className="admin-list-row-main">
                  <Tag size={15} />
                  <b>{cat.name}</b>
                </span>
              </div>
            ))}
            {!categories.length && <EmptyState text="No categories recorded yet." />}
          </div>
        </section>
      </div>
    </>
  )
}

function AdminPage({
  user,
  departments,
  users,
  bootstrapSeeded,
  onSeed,
  onRefresh,
}: {
  user: User
  departments: Department[]
  users: DirectoryUser[]
  bootstrapSeeded: boolean
  onSeed: () => Promise<void>
  onRefresh: () => void
}) {
  const [departmentName, setDepartmentName] = useState('')
  const [departmentCode, setDepartmentCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!user.isAdmin) {
    return <EmptyState text="You do not have access to the Admin panel." />
  }

  async function handleCreateDepartment(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await createDepartment(user, departmentName, departmentCode)
      setDepartmentName('')
      setDepartmentCode('')
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Department could not be created.')
    } finally {
      setBusy(false)
    }
  }

  async function handleUserUpdate(
    account: DirectoryUser,
    patch: Partial<{ role: UserRole; departmentId: string; isActive: boolean }>,
  ) {
    setError('')
    const nextDeptId = patch.departmentId !== undefined ? patch.departmentId : account.departmentId
    const nextDeptName = departments.find((d) => d.id === nextDeptId)?.name ?? account.departmentName
    try {
      await adminUpdateUserAccount(user, account, {
        role: patch.role ?? account.role,
        departmentId: nextDeptId,
        departmentName: nextDeptName,
        isActive: patch.isActive ?? account.isActive,
      })
      onRefresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update member account.')
    }
  }

  return (
    <>
      <PageHeading
        eyebrow="ADMINISTRATION"
        title="Admin panel"
        description="Manage academic departments, workspace roles, and account permissions."
        action={
          !bootstrapSeeded ? (
            <button className="button button-subtle" onClick={() => void onSeed()}>
              <Sparkles size={15} /> Initialize starter data
            </button>
          ) : undefined
        }
      />

      {error && <div className="error-banner">{error}</div>}

      <div className="admin-grid">
        <section className="panel admin-card">
          <div className="panel-heading">
            <div>
              <h3>Departments</h3>
              <p>Create university units and their initial office locations</p>
            </div>
          </div>
          <form className="admin-inline-form" onSubmit={handleCreateDepartment}>
            <input
              value={departmentName}
              onChange={(event) => setDepartmentName(event.target.value)}
              placeholder="Department name"
              required
              minLength={2}
            />
            <input
              value={departmentCode}
              onChange={(event) => setDepartmentCode(event.target.value)}
              placeholder="Code (e.g. PHY)"
              style={{ maxWidth: '120px' }}
            />
            <button className="button button-primary" disabled={busy || departmentName.trim().length < 2}>
              <Plus size={16} /> Add
            </button>
          </form>
          <div className="admin-list">
            {departments.map((department) => (
              <div className="admin-list-row" key={department.id}>
                <span className="admin-list-row-main">
                  <Building2 size={15} />
                  <b>{department.name}</b>
                </span>
                <small className="mono">{department.code}</small>
              </div>
            ))}
          </div>
        </section>

        <section className="panel admin-card">
          <div className="panel-heading">
            <div>
              <h3>Governance summary</h3>
              <p>Departmental RBAC and access rules</p>
            </div>
          </div>
          <div className="admin-list" style={{ marginTop: '12px' }}>
            <div className="admin-list-row">
              <span>Total members</span>
              <b className="tabular-nums">{users.length}</b>
            </div>
            <div className="admin-list-row">
              <span>Inventory officers & admins</span>
              <b className="tabular-nums">
                {users.filter((u) => ['super_admin', 'departmental_admin', 'inventory_officer'].includes(u.role)).length}
              </b>
            </div>
            <div className="admin-list-row">
              <span>Active departments</span>
              <b className="tabular-nums">{departments.length}</b>
            </div>
          </div>
        </section>
      </div>

      <section className="panel table-panel admin-users">
        <table>
          <thead>
            <tr>
              <th>MEMBER</th>
              <th>ROLE</th>
              <th>DEPARTMENT</th>
              <th>STATUS</th>
              <th>ACCESS</th>
            </tr>
          </thead>
          <tbody>
            {users.map((account) => (
              <tr key={account.uid}>
                <td>
                  <div className="entity-cell">
                    <span className="table-icon">
                      <ShieldCheck size={15} />
                    </span>
                    <span>
                      <b>{account.fullName}</b>
                      <small>{account.email || account.uid.slice(0, 12)}</small>
                    </span>
                  </div>
                </td>
                <td>
                  <select
                    className="inline-select"
                    value={account.role}
                    disabled={account.uid === user.uid}
                    onChange={(e) => void handleUserUpdate(account, { role: e.target.value as UserRole })}
                  >
                    <option value="super_admin">Super administrator</option>
                    <option value="departmental_admin">Department administrator</option>
                    <option value="inventory_officer">Inventory officer</option>
                    <option value="staff_member">Staff member</option>
                    <option value="auditor">Read-only auditor</option>
                  </select>
                </td>
                <td>
                  <select
                    className="inline-select"
                    value={account.departmentId}
                    onChange={(e) => void handleUserUpdate(account, { departmentId: e.target.value })}
                  >
                    <option value="">University-wide</option>
                    {departments.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.name}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <StatusPill value={account.isActive ? 'available' : 'missing'} />
                </td>
                <td>
                  {account.uid !== user.uid ? (
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={() => void handleUserUpdate(account, { isActive: !account.isActive })}
                    >
                      {account.isActive ? 'Suspend' : 'Activate'}
                    </button>
                  ) : (
                    <span className="muted">Current session</span>
                  )}
                </td>
              </tr>
            ))}
            {!users.length && (
              <tr>
                <td colSpan={5}>
                  <EmptyState text="No workspace accounts found yet." />
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </section>
    </>
  )
}

function ActivityPage({ rows }: { rows: ActivityRecord[] }) {
  const [search, setSearch] = useState('')

  const shown = useMemo(() => {
    if (!search.trim()) return rows
    const q = search.toLowerCase()
    return rows.filter(
      (r) =>
        r.details.toLowerCase().includes(q) ||
        r.actorName.toLowerCase().includes(q) ||
        r.entityType.toLowerCase().includes(q),
    )
  }, [rows, search])

  function exportActivityCsv() {
    downloadCsv(
      `unitrack-audit-log-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Timestamp', 'Actor', 'Action', 'Entity', 'Details'],
      shown.map((r) => [r.createdAt, r.actorName, r.action, r.entityType, r.details]),
    )
  }

  return (
    <>
      <PageHeading
        eyebrow="AUDIT TRAIL"
        title="Activity log"
        description="Immutable history of equipment custody, stock changes, and approvals."
        action={
          <button className="button button-subtle" onClick={exportActivityCsv} disabled={!shown.length}>
            <ArrowDownRight size={16} /> Export audit CSV
          </button>
        }
      />

      <div className="toolbar">
        <div className="search-field">
          <Search size={16} />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter audit events by actor or details"
          />
        </div>
        <span className="result-count">{shown.length} events</span>
      </div>

      <section className="panel activity-panel">
        <ActivityRows rows={shown} />
      </section>
    </>
  )
}

function ActivityRows({ rows }: { rows: ActivityRecord[] }) {
  if (!rows.length) return <EmptyState text="No activity has been recorded yet." />
  return (
    <div className="activity-list">
      {rows.map((row) => (
        <div className="activity-row" key={row.id}>
          <div className="activity-mark">
            <Activity size={15} />
          </div>
          <div className="activity-copy">
            <b>{row.details || row.action.replaceAll('.', ' ')}</b>
            <span>
              {row.actorName} · {row.entityType.replaceAll('_', ' ')}
            </span>
          </div>
          <time className="tabular-nums">
            {new Date(row.createdAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}
          </time>
        </div>
      ))}
    </div>
  )
}

function AssetModal({
  user,
  categories,
  locations,
  departments,
  onClose,
  onSaved,
}: {
  user: User
  categories: Category[]
  locations: Location[]
  departments: Department[]
  onClose: () => void
  onSaved: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const defaultDept = user.departmentId || departments[0]?.id || ''
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<AssetForm, unknown, z.output<typeof assetSchema>>({
    resolver: zodResolver(assetSchema),
    defaultValues: {
      condition: 'good',
      departmentId: defaultDept,
      categoryId: categories[0]?.id ?? '',
      locationId: locations.find((l) => l.departmentId === defaultDept)?.id ?? locations[0]?.id ?? '',
    },
  })

  const selectedDeptId = watch('departmentId') || defaultDept
  const filteredLocations = locations.filter((l) => !selectedDeptId || l.departmentId === selectedDeptId)

  const submit = handleSubmit(async (values) => {
    setBusy(true)
    setError('')
    try {
      const cat = categories.find((c) => c.id === values.categoryId)
      const loc = locations.find((l) => l.id === values.locationId)
      const deptId = (user.isAdmin ? values.departmentId : user.departmentId) || loc?.departmentId || defaultDept
      if (!cat || !loc || !deptId) {
        setError('Select a valid department, category, and location.')
        setBusy(false)
        return
      }
      await createAsset(user, {
        assetTag: values.assetTag,
        name: values.name,
        categoryId: cat.id,
        categoryName: cat.name,
        locationId: loc.id,
        locationName: loc.name,
        departmentId: deptId,
        condition: values.condition,
        purchaseDate: values.purchaseDate || null,
        purchaseCost: values.purchaseCost === '' || values.purchaseCost === undefined ? null : Number(values.purchaseCost),
        warrantyExpiry: values.warrantyExpiry || null,
        serialNumber: values.serialNumber || null,
        notes: values.notes || '',
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asset could not be saved.')
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal title="Register an asset" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Asset name" error={errors.name?.message}>
            <input {...register('name')} placeholder="e.g. MacBook Pro 14”" />
          </Field>
          <Field label="Asset tag" error={errors.assetTag?.message}>
            <input className="mono" {...register('assetTag')} placeholder="e.g. CS-2026-014" />
          </Field>
          <Field label="Category" error={errors.categoryId?.message}>
            <select {...register('categoryId')}>
              <option value="" disabled>
                Select category
              </option>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Location" error={errors.locationId?.message}>
            <select {...register('locationId')}>
              <option value="" disabled>
                Select location
              </option>
              {(filteredLocations.length ? filteredLocations : locations).map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          {user.isAdmin && (
            <Field label="Department" error={errors.departmentId?.message}>
              <select {...register('departmentId')}>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Condition">
            <select {...register('condition')}>
              <option value="new">New</option>
              <option value="good">Good</option>
              <option value="fair">Fair</option>
              <option value="poor">Poor</option>
              <option value="damaged">Damaged</option>
            </select>
          </Field>
          <Field label="Serial number (optional)">
            <input className="mono" {...register('serialNumber')} placeholder="Manufacturer S/N" />
          </Field>
          <Field label="Purchase cost (optional)">
            <input type="number" min="0" step="0.01" {...register('purchaseCost')} placeholder="0.00" />
          </Field>
          <Field label="Purchase date (optional)">
            <input type="date" {...register('purchaseDate')} />
          </Field>
          <Field label="Warranty expiry (optional)">
            <input type="date" {...register('warrantyExpiry')} />
          </Field>
        </div>
        <Field label="Notes (optional)">
          <textarea rows={2} {...register('notes')} placeholder="Accessories, grant code, or lab details" />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save asset'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function InventoryModal({
  user,
  categories,
  locations,
  departments,
  onClose,
  onSaved,
}: {
  user: User
  categories: Category[]
  locations: Location[]
  departments: Department[]
  onClose: () => void
  onSaved: () => void
}) {
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const defaultDept = user.departmentId || departments[0]?.id || ''

  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm<InventoryForm, unknown, z.output<typeof inventorySchema>>({
    resolver: zodResolver(inventorySchema),
    defaultValues: {
      unit: 'units',
      quantity: 0,
      minimumQuantity: 5,
      departmentId: defaultDept,
      categoryId: categories[0]?.id ?? '',
      locationId: locations.find((l) => l.departmentId === defaultDept)?.id ?? locations[0]?.id ?? '',
    },
  })

  const selectedDeptId = watch('departmentId') || defaultDept
  const filteredLocations = locations.filter((l) => !selectedDeptId || l.departmentId === selectedDeptId)

  const submit = handleSubmit(async (values) => {
    setBusy(true)
    setError('')
    try {
      const cat = categories.find((c) => c.id === values.categoryId)
      const loc = locations.find((l) => l.id === values.locationId)
      const deptId = (user.isAdmin ? values.departmentId : user.departmentId) || loc?.departmentId || defaultDept
      if (!cat || !loc || !deptId) {
        setError('Select a valid department, category, and location.')
        setBusy(false)
        return
      }
      await createInventoryItem(user, {
        sku: values.sku,
        name: values.name,
        categoryId: cat.id,
        categoryName: cat.name,
        locationId: loc.id,
        locationName: loc.name,
        departmentId: deptId,
        quantity: values.quantity,
        minimumQuantity: values.minimumQuantity,
        unit: values.unit,
        unitCost: values.unitCost === '' || values.unitCost === undefined ? null : Number(values.unitCost),
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Stock item could not be saved.')
    } finally {
      setBusy(false)
    }
  })

  return (
    <Modal title="Add a stock item" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <div className="form-grid">
          <Field label="Item name" error={errors.name?.message}>
            <input {...register('name')} placeholder="e.g. A4 copy paper" />
          </Field>
          <Field label="Item code (SKU)" error={errors.sku?.message}>
            <input className="mono" {...register('sku')} placeholder="e.g. ST-0082" />
          </Field>
          <Field label="Category" error={errors.categoryId?.message}>
            <select {...register('categoryId')}>
              {categories.map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Location" error={errors.locationId?.message}>
            <select {...register('locationId')}>
              {(filteredLocations.length ? filteredLocations : locations).map((location) => (
                <option key={location.id} value={location.id}>
                  {location.name}
                </option>
              ))}
            </select>
          </Field>
          {user.isAdmin && (
            <Field label="Department" error={errors.departmentId?.message}>
              <select {...register('departmentId')}>
                {departments.map((department) => (
                  <option key={department.id} value={department.id}>
                    {department.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          <Field label="Initial quantity" error={errors.quantity?.message}>
            <input type="number" min="0" {...register('quantity')} />
          </Field>
          <Field label="Minimum stock threshold" error={errors.minimumQuantity?.message}>
            <input type="number" min="0" {...register('minimumQuantity')} />
          </Field>
          <Field label="Unit" error={errors.unit?.message}>
            <input {...register('unit')} placeholder="boxes, reams, units…" />
          </Field>
          <Field label="Unit cost (USD, optional)">
            <input type="number" min="0" step="0.01" {...register('unitCost')} placeholder="0.00" />
          </Field>
        </div>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Save item'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function AdjustStockModal({
  user,
  item,
  onClose,
  onSaved,
}: {
  user: User
  item: InventoryItem
  onClose: () => void
  onSaved: () => void
}) {
  const [quantity, setQuantity] = useState('')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      await adjustInventoryStock(user, item, Number(quantity), reason)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Adjust stock" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <p className="muted modal-intro">
          {item.name} · current balance{' '}
          <b className="tabular-nums">
            {item.quantity} {item.unit}
          </b>
        </p>
        <Field label="Change in quantity">
          <input
            type="number"
            required
            value={quantity}
            onChange={(event) => setQuantity(event.target.value)}
            placeholder="Positive to restock, minus sign for stock out"
          />
        </Field>
        <Field label="Reason">
          <input
            required
            minLength={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder="e.g. Received PO #204 or Issued to Chemistry Lab"
          />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : 'Record adjustment'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function RequestModal({
  user,
  assets,
  items,
  onClose,
  onSaved,
}: {
  user: User
  assets: Asset[]
  items: InventoryItem[]
  onClose: () => void
  onSaved: () => void
}) {
  const [kind, setKind] = useState<'asset' | 'inventory' | 'maintenance' | 'return'>('asset')
  const [subjectId, setSubjectId] = useState('')
  const [quantity, setQuantity] = useState('1')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const options = useMemo(() => {
    if (kind === 'inventory') return items
    if (kind === 'asset') return assets.filter((a) => a.status === 'available')
    if (kind === 'return') return assets.filter((a) => a.status === 'assigned' && a.assignedToId === user.uid)
    return assets.filter((a) => a.status !== 'disposed' && a.status !== 'missing')
  }, [assets, items, kind, user.uid])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const selected = options.find((opt) => opt.id === subjectId)
      if (!selected) {
        setError('Select a valid item.')
        setBusy(false)
        return
      }
      await submitRequest(user, {
        kind,
        departmentId: selected.departmentId,
        assetId: kind === 'inventory' ? null : selected.id,
        inventoryItemId: kind === 'inventory' ? selected.id : null,
        subject: selected.name,
        quantity: kind === 'inventory' ? Number(quantity) : 1,
        note,
      })
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request could not be submitted.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Create a request" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <Field label="Request type">
          <select
            value={kind}
            onChange={(event) => {
              setKind(event.target.value as typeof kind)
              setSubjectId('')
            }}
          >
            <option value="asset">Request asset checkout</option>
            <option value="inventory">Request consumable stock</option>
            <option value="maintenance">Report equipment maintenance</option>
            <option value="return">Return assigned asset</option>
          </select>
        </Field>
        <Field label={kind === 'inventory' ? 'Stock item' : 'Asset'}>
          <select required value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
            <option value="" disabled>
              {options.length ? 'Select an item' : 'No eligible items available'}
            </option>
            {options.map((item) => (
              <option key={item.id} value={item.id}>
                {item.name}
                {'assetTag' in item ? ` (${item.assetTag})` : ` (${item.quantity} ${item.unit} left)`}
              </option>
            ))}
          </select>
        </Field>
        {kind === 'inventory' && (
          <Field label="Quantity">
            <input
              type="number"
              min="1"
              required
              value={quantity}
              onChange={(event) => setQuantity(event.target.value)}
            />
          </Field>
        )}
        <Field label="Context / justification">
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder="Course lab, project timeline, or issue description"
            rows={3}
          />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy || !options.length}>
            {busy ? 'Submitting…' : 'Submit request'}
          </button>
        </div>
      </form>
    </Modal>
  )
}

function Field({
  label,
  error,
  children,
}: {
  label: string
  error?: string
  children: ReactNode
}) {
  return (
    <label className="field">
      {label}
      {children}
      {error && <small className="field-error">{error}</small>}
    </label>
  )
}

function Modal({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="modal-backdrop"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
        <div className="modal-heading">
          <h2 id="modal-title">{title}</h2>
          <button className="icon-button" onClick={onClose} aria-label="Close dialog">
            <X size={19} />
          </button>
        </div>
        {children}
      </section>
    </div>
  )
}

function StatusPill({ value }: { value: string }) {
  return (
    <span className={`status-pill status-${value.replaceAll('_', '-')}`}>
      <i />
      {value.replaceAll('_', ' ')}
    </span>
  )
}

function EmptyState({ text }: { text: string }) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Archive size={20} />
      </span>
      <p>{text}</p>
    </div>
  )
}

export default App
