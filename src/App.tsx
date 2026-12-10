import { zodResolver } from '@hookform/resolvers/zod'
import type { User as FirebaseUser } from 'firebase/auth'
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth'
import { collection, limit, onSnapshot, query, where } from 'firebase/firestore'
import {
  Activity,
  AlertTriangle,
  Archive,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowUpRight,
  Bell,
  Boxes,
  Building2,
  Check,
  ClipboardCheck,
  ClipboardList,
  Database,
  Eye,
  EyeOff,
  FileBarChart2,
  FilePlus2,
  GraduationCap,
  LayoutDashboard,
  Lock,
  LogOut,
  MailCheck,
  MapPin,
  Menu,
  PackagePlus,
  Plus,
  Printer,
  QrCode,
  RefreshCw,
  Search,
  ShieldCheck,
  Tag,
  Upload,
  UserCheck,
  Wrench,
  X,
} from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { useLocation, useNavigate } from 'react-router-dom'
import { z } from 'zod'
import { AssetAllocationPage } from './components/AssetAllocationPage'
import { AssetCustodyModal } from './components/AssetCustodyModal'
import type { CustodyMode } from './components/AssetCustodyModal'
import { AssetDetailModal } from './components/AssetDetailModal'
import { AssetRegistrationPage } from './components/AssetRegistrationPage'
import { AssetTagPrintModal } from './components/AssetTagPrintModal'
import { BulkImportModal } from './components/BulkImportModal'
import { CustodyReceiptModal } from './components/CustodyReceiptModal'
import { MaintenanceLossPage } from './components/MaintenanceLossPage'
import { QuickScanModal } from './components/QuickScanModal'
import { ReportsPage } from './components/ReportsPage'
import { RoomAuditModal } from './components/RoomAuditModal'
import { StockReconcileModal } from './components/StockReconcileModal'
import { StudentPortalPage } from './components/StudentPortalPage'
import { getDueState, getWarrantyState } from './utils/warranty'
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase'
import {
  ADMIN_EMAIL,
  adminUpdateUserAccount,
  adjustInventoryStock,
  BOOTSTRAPPED_ADMIN_EMAILS,
  checkIsBootstrapSeeded,
  checkIsLasuSeeded,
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
  scrapeAndSeedOnlineUniversityAssets,
  submitRequest,
  toIsoString,
  verifyAssetInAudit,
} from './firestoreService'
import type { OnlineScrapeSummary } from './firestoreService'
import type {
  ActivityRecord,
  Asset,
  Category,
  Dashboard,
  Department,
  DirectoryUser,
  InventoryItem,
  Location,
  RequestKind,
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
  supplier: z.string().max(120).optional(),
})
type InventoryForm = z.input<typeof inventorySchema>

const roleLabels: Record<string, string> = {
  super_admin: 'Super administrator',
  departmental_admin: 'Department administrator',
  inventory_officer: 'Inventory officer',
  staff_member: 'Staff member',
  student: 'Student',
  auditor: 'Read-only auditor',
}

const routeLabels: Record<string, string> = {
  '/': 'Overview',
  '/student': 'Student portal',
  '/registration': 'Asset Registration',
  '/tracking': 'Asset Tracking',
  '/assets': 'Asset Tracking',
  '/allocation': 'Asset Allocation',
  '/maintenance': 'Maintenance Management',
  '/inventory': 'Inventory',
  '/requests': 'Requests',
  '/reports': 'Report Generation',
  '/locations': 'Locations & Units',
  '/activity': 'Activity log',
  '/admin': 'Admin panel',
}

const routePaths: Record<string, string> = {
  Overview: '/',
  'Student portal': '/student',
  'Asset Registration': '/registration',
  'Asset Tracking': '/tracking',
  'Asset Allocation': '/allocation',
  'Maintenance Management': '/maintenance',
  Inventory: '/inventory',
  Requests: '/requests',
  'Report Generation': '/reports',
  'Locations & Units': '/locations',
  'Activity log': '/activity',
  'Admin panel': '/admin',
}

const PORTAL_INTENT_KEY = 'unitrack.portal_intent'

const STARTER_DEPARTMENT_CHOICES: Department[] = [
  { id: 'computer_science', name: 'LASU Computing & Information Technology', code: 'CSC' },
  { id: 'dict_ict', name: 'LASU Directorate of ICT & CBT Centre', code: 'DICT' },
  { id: 'engineering', name: 'LASU Faculty of Engineering (Epe)', code: 'ENG' },
  { id: 'agriculture', name: 'LASU School of Agriculture (Epe)', code: 'AGR' },
  { id: 'natural_sciences', name: 'LASU Faculty of Science (Ojo)', code: 'SCI' },
  { id: 'aceitse_stem', name: 'LASU ACEITSE STEM Excellence Centre', code: 'STEM' },
  { id: 'mass_communication', name: 'LASU School of Communication', code: 'SOC' },
  { id: 'law_faculty', name: 'LASU Faculty of Law & T.O. Elias Library', code: 'LAW' },
  { id: 'library_services', name: 'Fatiu Ademola Akesode Library', code: 'LIB' },
  { id: 'lasucom_medicine', name: 'LASU College of Medicine (LASUCOM Ikeja)', code: 'MED' },
  { id: 'administration', name: 'LASU Senate & Registry (Ojo)', code: 'ADM' },
]

interface PendingStudentDraft {
  fullName: string
  departmentId: string
  role: 'student' | 'staff_member'
}

function App() {
  const [fbUser, setFbUser] = useState<FirebaseUser | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [needsOnboarding, setNeedsOnboarding] = useState(false)
  const [needsEmailVerification, setNeedsEmailVerification] = useState(false)
  const [authLoading, setAuthLoading] = useState(true)
  const [authGateError, setAuthGateError] = useState('')
  const [onboardingDraft, setOnboardingDraft] = useState<PendingStudentDraft | null>(null)
  const pendingDraftRef = useRef<PendingStudentDraft | null>(null)

  const syncSignedInUser = useCallback(async (nextFbUser: FirebaseUser | null) => {
    setFbUser(nextFbUser)
    if (!nextFbUser) {
      setUser(null)
      setNeedsOnboarding(false)
      setNeedsEmailVerification(false)
      setAuthLoading(false)
      return
    }
    try {
      const intent = sessionStorage.getItem(PORTAL_INTENT_KEY) as 'student' | 'admin' | null
      const emailLower = (nextFbUser.email || '').trim().toLowerCase()
      const isBootstrapped = emailLower === ADMIN_EMAIL

      if (!isBootstrapped && !nextFbUser.emailVerified) {
        setUser(null)
        setNeedsOnboarding(false)
        setNeedsEmailVerification(true)
        setAuthLoading(false)
        return
      }
      setNeedsEmailVerification(false)

      if (isBootstrapped) {
        await ensureAdminDocForBootstrappedUser(nextFbUser.uid)
      }
      let profile = await loadUserProfile(nextFbUser)

      if (intent === 'admin') {
        if (!isBootstrapped) {
          sessionStorage.removeItem(PORTAL_INTENT_KEY)
          await signOut(auth)
          setAuthGateError(
            `Access denied. Only the designated administrator (${ADMIN_EMAIL}) can access the Admin panel.`,
          )
          setUser(null)
          setNeedsOnboarding(false)
          return
        }
        if (!profile) {
          profile = await saveOnboardingProfile(
            nextFbUser,
            nextFbUser.displayName || 'System Administrator',
            null,
            'staff_member',
          )
        }
      }

      if (!profile && pendingDraftRef.current) {
        const draft = pendingDraftRef.current
        pendingDraftRef.current = null
        try {
          const liveDepts = await fetchDepartments()
          const matchedDept = liveDepts.find((d) => d.id === draft.departmentId) ?? null
          if (matchedDept || isBootstrapped) {
            profile = await saveOnboardingProfile(nextFbUser, draft.fullName, matchedDept, draft.role)
          } else {
            setOnboardingDraft(draft)
          }
        } catch {
          setOnboardingDraft(draft)
        }
      } else {
        pendingDraftRef.current = null
      }

      setAuthGateError('')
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

  async function handleStudentPortalSignIn(studentDraft?: PendingStudentDraft) {
    setAuthGateError('')
    sessionStorage.setItem(PORTAL_INTENT_KEY, 'student')
    pendingDraftRef.current = studentDraft ?? null
    try {
      await signInWithPopup(auth, googleProvider)
    } catch (err) {
      pendingDraftRef.current = null
      throw err
    }
  }

  async function handleAdminEmailSignIn(email: string, password: string, mode: 'signin' | 'setup' = 'signin') {
    setAuthGateError('')
    const cleanEmail = email.trim().toLowerCase()
    if (cleanEmail !== ADMIN_EMAIL) {
      throw new Error(`Access denied. Only ${ADMIN_EMAIL} is authorized to sign in to the Admin panel.`)
    }
    sessionStorage.setItem(PORTAL_INTENT_KEY, 'admin')
    pendingDraftRef.current = null
    try {
      if (mode === 'setup') {
        await createUserWithEmailAndPassword(auth, cleanEmail, password)
      } else {
        await signInWithEmailAndPassword(auth, cleanEmail, password)
      }
    } catch (err) {
      sessionStorage.removeItem(PORTAL_INTENT_KEY)
      throw err
    }
  }

  async function handleAdminGoogleSignIn() {
    setAuthGateError('')
    sessionStorage.setItem(PORTAL_INTENT_KEY, 'admin')
    pendingDraftRef.current = null
    try {
      const cred = await signInWithPopup(auth, googleProvider)
      const signedEmail = (cred.user.email || '').trim().toLowerCase()
      if (signedEmail !== ADMIN_EMAIL) {
        sessionStorage.removeItem(PORTAL_INTENT_KEY)
        await signOut(auth)
        throw new Error(`Access denied. Only ${ADMIN_EMAIL} is authorized for Admin Console access.`)
      }
    } catch (err) {
      sessionStorage.removeItem(PORTAL_INTENT_KEY)
      throw err
    }
  }

  async function handleSignOut() {
    sessionStorage.removeItem(PORTAL_INTENT_KEY)
    setOnboardingDraft(null)
    setNeedsEmailVerification(false)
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
    return (
      <LoginPage
        externalError={authGateError}
        onClearExternalError={() => setAuthGateError('')}
        onStudentSignIn={handleStudentPortalSignIn}
        onAdminSignIn={handleAdminEmailSignIn}
        onAdminGoogleSignIn={handleAdminGoogleSignIn}
      />
    )
  }

  if (needsEmailVerification) {
    return (
      <EmailVerificationGate
        fbUser={fbUser}
        onRefresh={() => void syncSignedInUser(auth.currentUser)}
        onSignOut={handleSignOut}
      />
    )
  }

  if (needsOnboarding || !user) {
    return (
      <OnboardingPage
        fbUser={fbUser}
        initialDraft={onboardingDraft}
        onCompleted={(createdUser) => {
          setOnboardingDraft(null)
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

function EmailVerificationGate({
  fbUser,
  onRefresh,
  onSignOut,
}: {
  fbUser: FirebaseUser
  onRefresh: () => void
  onSignOut: () => Promise<void>
}) {
  const [busy, setBusy] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  async function resendEmail() {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await sendEmailVerification(fbUser)
      setNotice(`Verification link sent to ${fbUser.email}. Check your inbox and click refresh once verified.`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to send verification email right now.')
    } finally {
      setBusy(false)
    }
  }

  async function checkVerified() {
    setBusy(true)
    setError('')
    try {
      await fbUser.reload()
      if (auth.currentUser?.emailVerified) {
        onRefresh()
      } else {
        setError('Your email address is not verified yet. Open the link sent to your inbox first.')
      }
    } catch {
      setError('Could not refresh verification status.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="boot-screen" style={{ padding: '24px' }}>
      <div className="panel" style={{ maxWidth: '440px', padding: '28px', textAlign: 'center' }}>
        <span className="table-icon" style={{ margin: '0 auto 12px', width: '44px', height: '44px' }}>
          <MailCheck size={20} />
        </span>
        <h2 style={{ margin: '0 0 8px', fontFamily: 'Manrope, sans-serif', fontSize: '19px' }}>
          Verify your email address
        </h2>
        <p className="muted" style={{ fontSize: '13px', marginBottom: '16px', lineHeight: 1.5 }}>
          Security rules require a verified email before accessing departmental records. Signed in as{' '}
          <b>{fbUser.email}</b>.
        </p>
        {notice && (
          <div className="bootstrap-banner" style={{ marginBottom: '14px', textAlign: 'left', padding: '12px' }}>
            <p style={{ margin: 0, fontSize: '12px' }}>{notice}</p>
          </div>
        )}
        {error && (
          <div className="form-error" style={{ marginBottom: '14px' }}>
            {error}
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <button type="button" className="button button-primary button-wide" disabled={busy} onClick={() => void checkVerified()}>
            <RefreshCw size={15} /> {busy ? 'Checking…' : "I've verified — continue"}
          </button>
          <button type="button" className="button button-subtle button-wide" disabled={busy} onClick={() => void resendEmail()}>
            Resend verification email
          </button>
          <button type="button" className="text-button" style={{ marginTop: '6px' }} onClick={() => void onSignOut()}>
            Sign out & use another account
          </button>
        </div>
      </div>
    </div>
  )
}

function LoginPage({
  externalError,
  onClearExternalError,
  onStudentSignIn,
  onAdminSignIn,
  onAdminGoogleSignIn,
}: {
  externalError: string
  onClearExternalError: () => void
  onStudentSignIn: (studentDraft?: PendingStudentDraft) => Promise<void>
  onAdminSignIn: (email: string, password: string, mode?: 'signin' | 'setup') => Promise<void>
  onAdminGoogleSignIn: () => Promise<void>
}) {
  const [portal, setPortal] = useState<'student' | 'admin'>('student')
  const [studentMode, setStudentMode] = useState<'login' | 'register'>('login')
  const [fullName, setFullName] = useState('')
  const [departmentId, setDepartmentId] = useState(STARTER_DEPARTMENT_CHOICES[0].id)
  const [memberRole, setMemberRole] = useState<'student' | 'staff_member'>('student')
  const [adminEmail, setAdminEmail] = useState('')
  const [adminPassword, setAdminPassword] = useState('')
  const [showAdminPassword, setShowAdminPassword] = useState(false)
  const [adminSetupMode, setAdminSetupMode] = useState(false)
  const [adminNotice, setAdminNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const displayError = error || externalError

  function switchPortal(next: 'student' | 'admin') {
    setPortal(next)
    setError('')
    setAdminNotice('')
    onClearExternalError()
  }

  function switchStudentMode(next: 'login' | 'register') {
    setStudentMode(next)
    setError('')
    onClearExternalError()
  }

  async function handleStudentSignIn() {
    setError('')
    onClearExternalError()
    setBusy(true)
    try {
      await onStudentSignIn()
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

  async function handleStudentCreate(event: FormEvent) {
    event.preventDefault()
    setError('')
    onClearExternalError()
    if (fullName.trim().length < 2) {
      setError('Enter your full name to create your account.')
      return
    }
    setBusy(true)
    try {
      await onStudentSignIn({
        fullName: fullName.trim(),
        departmentId,
        role: memberRole,
      })
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('popup-closed-by-user')) {
        setError('Account creation was cancelled before completion.')
      } else {
        setError('Unable to create your account right now. Please allow popups and try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleAdminSubmit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setAdminNotice('')
    onClearExternalError()
    if (adminSetupMode && adminPassword.length < 6) {
      setError('Choose a password of at least 6 characters.')
      return
    }
    setBusy(true)
    try {
      await onAdminSignIn(adminEmail, adminPassword, adminSetupMode ? 'setup' : 'signin')
    } catch (err) {
      const code = (err as { code?: string })?.code || ''
      const msg = err instanceof Error ? err.message : ''
      if (code === 'auth/operation-not-allowed') {
        setError(
          'Email/Password provider is not enabled in Firebase Authentication. You can sign in directly below using Google verification as the designated administrator.',
        )
      } else if (code === 'auth/email-already-in-use') {
        setAdminSetupMode(false)
        setError('This administrator password account already exists. Sign in with your password or reset it below.')
      } else if (code === 'auth/user-not-found') {
        setError(
          'No password account found for this admin email yet. Switch to "First-time password setup" or sign in with Google below.',
        )
      } else if (code === 'auth/invalid-credential' || code === 'auth/wrong-password') {
        setError('Invalid admin email or password. Use "Reset password" or Google verification below if needed.')
      } else if (code === 'auth/too-many-requests') {
        setError('Too many failed sign-in attempts. Please wait a moment and try again.')
      } else {
        setError(msg || 'Unable to verify administrator credentials.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleAdminResetPassword() {
    setError('')
    setAdminNotice('')
    onClearExternalError()
    const clean = adminEmail.trim().toLowerCase()
    if (clean !== ADMIN_EMAIL) {
      setError(`Enter the designated administrator email (${ADMIN_EMAIL}) to receive a password reset link.`)
      return
    }
    setBusy(true)
    try {
      await sendPasswordResetEmail(auth, clean)
      setAdminNotice(`Password reset link sent to ${clean}. Check your inbox.`)
    } catch (err) {
      const code = (err as { code?: string })?.code || ''
      if (code === 'auth/operation-not-allowed') {
        setError('Email/Password reset is disabled. Use Google Admin Verification below.')
      } else {
        setError('Could not send password reset email right now.')
      }
    } finally {
      setBusy(false)
    }
  }

  async function handleAdminGoogle() {
    setError('')
    setAdminNotice('')
    onClearExternalError()
    setBusy(true)
    try {
      await onAdminGoogleSignIn()
    } catch (err) {
      const msg = err instanceof Error ? err.message : ''
      if (msg.includes('popup-closed-by-user')) {
        setError('Admin verification popup was closed before completion.')
      } else {
        setError(msg || 'Admin Google verification failed.')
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
          <div className="eyebrow">
            {portal === 'student'
              ? 'LAGOS STATE UNIVERSITY · STUDENT & STAFF PORTAL'
              : 'LAGOS STATE UNIVERSITY · ADMIN CONSOLE'}
          </div>
          <h1>
            {portal === 'student'
              ? 'Borrow LASU lab gear and track activity.'
              : 'LASU departmental assets in one place.'}
          </h1>
          <p>
            {portal === 'student'
              ? 'View equipment assigned to you across Ojo and Epe campuses, submit checkout or return requests, browse available lab supplies, and follow department activity.'
              : 'One accountable system for LASU equipment registration, room tracking, allocation, maintenance work orders, and audit-ready reports.'}
          </p>
          <img
            src="/student.jpg"
            alt="University student using department equipment"
            className="login-student-image"
            referrerPolicy="no-referrer"
          />
        </div>
        <div className="art-footer">
          <span className="art-grid" />
          <span>Built for departmental accountability.</span>
        </div>
      </div>

      <section className="login-panel">
        <div className="login-card">
          <div className="portal-switcher" role="tablist" aria-label="Select sign-in portal">
            <button
              type="button"
              role="tab"
              aria-selected={portal === 'student'}
              className={`portal-tab ${portal === 'student' ? 'portal-tab-active' : ''}`}
              onClick={() => switchPortal('student')}
            >
              <GraduationCap size={15} />
              <span>Student & Staff</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={portal === 'admin'}
              className={`portal-tab ${portal === 'admin' ? 'portal-tab-active' : ''}`}
              onClick={() => switchPortal('admin')}
            >
              <ShieldCheck size={15} />
              <span>Admin Login</span>
            </button>
          </div>

          {portal === 'student' ? (
            <>
              <span className="eyebrow">DEPARTMENTAL ACCESS</span>
              <h2>{studentMode === 'login' ? 'Student & staff sign in' : 'Create member account'}</h2>
              <p className="muted">
                {studentMode === 'login'
                  ? 'Sign in with Google to check your borrowed gear, submit requests, and track department activity.'
                  : 'Register your LASU profile to request department equipment and track lab activities.'}
              </p>

              <div className="login-subtabs" role="tablist" aria-label="Student authentication mode">
                <button
                  type="button"
                  role="tab"
                  aria-selected={studentMode === 'login'}
                  className={`login-subtab ${studentMode === 'login' ? 'login-subtab-active' : ''}`}
                  onClick={() => switchStudentMode('login')}
                >
                  Sign in
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={studentMode === 'register'}
                  className={`login-subtab ${studentMode === 'register' ? 'login-subtab-active' : ''}`}
                  onClick={() => switchStudentMode('register')}
                >
                  Create an account
                </button>
              </div>

              {displayError && (
                <div className="form-error" role="alert" style={{ marginTop: '14px' }}>
                  {displayError}
                </div>
              )}

              {studentMode === 'login' ? (
                <>
                  <div className="login-highlights">
                    <div>
                      <GraduationCap size={14} />
                      <span>Track equipment checked out in your name and return dates</span>
                    </div>
                    <div>
                      <ClipboardList size={14} />
                      <span>Browse available lab equipment and submit checkout requests</span>
                    </div>
                    <div>
                      <Activity size={14} />
                      <span>Monitor live checkouts, stock updates, and room audits</span>
                    </div>
                  </div>

                  <button
                    type="button"
                    className="button button-primary button-wide"
                    disabled={busy}
                    onClick={() => void handleStudentSignIn()}
                  >
                    {busy ? 'Signing in…' : 'Continue with Google'}
                    <ArrowUpRight size={17} />
                  </button>

                  <div className="login-footer-switch">
                    New to your department?{' '}
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => switchStudentMode('register')}
                    >
                      Create member account
                    </button>
                  </div>
                </>
              ) : (
                <form className="login-form" onSubmit={handleStudentCreate}>
                  <label>
                    Full name
                    <input
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g. Tunde Adebayo"
                      required
                      minLength={2}
                    />
                  </label>
                  <label>
                    Role in department
                    <select
                      value={memberRole}
                      onChange={(e) => setMemberRole(e.target.value as 'student' | 'staff_member')}
                    >
                      <option value="student">Student</option>
                      <option value="staff_member">Staff / Lecturer</option>
                    </select>
                  </label>
                  <label>
                    Academic department
                    <select
                      value={departmentId}
                      onChange={(e) => setDepartmentId(e.target.value)}
                    >
                      {STARTER_DEPARTMENT_CHOICES.map((dept) => (
                        <option key={dept.id} value={dept.id}>
                          {dept.name} ({dept.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <button
                    type="submit"
                    className="button button-primary button-wide"
                    disabled={busy}
                  >
                    {busy ? 'Creating account…' : 'Create account with Google'}
                    <ArrowUpRight size={17} />
                  </button>

                  <div className="login-footer-switch">
                    Already registered?{' '}
                    <button
                      type="button"
                      className="text-button"
                      onClick={() => switchStudentMode('login')}
                    >
                      Sign in
                    </button>
                  </div>
                </form>
              )}
            </>
          ) : (
            <>
              <span className="eyebrow">RESTRICTED ADMINISTRATOR ACCESS</span>
              <h2>{adminSetupMode ? 'Create admin password' : 'Admin login'}</h2>
              <p className="muted">
                {adminSetupMode
                  ? 'Register a Firebase password for the designated administrator email.'
                  : 'Sign in with the designated administrator email and password or verify with Google.'}
              </p>

              {displayError && (
                <div className="form-error" role="alert" style={{ marginTop: '14px' }}>
                  {displayError}
                </div>
              )}

              {adminNotice && (
                <div className="bootstrap-banner" style={{ marginTop: '14px', padding: '12px' }}>
                  <p style={{ margin: 0, fontSize: '12px' }}>{adminNotice}</p>
                </div>
              )}

              <form className="login-form" onSubmit={handleAdminSubmit}>
                <label>
                  Admin email
                  <input
                    type="email"
                    autoComplete="username"
                    value={adminEmail}
                    onChange={(e) => setAdminEmail(e.target.value)}
                    placeholder="admin@university.edu"
                    required
                  />
                </label>
                <label>
                  Password
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      type={showAdminPassword ? 'text' : 'password'}
                      autoComplete={adminSetupMode ? 'new-password' : 'current-password'}
                      value={adminPassword}
                      onChange={(e) => setAdminPassword(e.target.value)}
                      placeholder={adminSetupMode ? 'Choose password (min 6 chars)' : 'Enter admin password'}
                      required
                      style={{ width: '100%', paddingRight: '42px' }}
                    />
                    <button
                      type="button"
                      className="icon-button"
                      aria-label={showAdminPassword ? 'Hide password' : 'Show password'}
                      onClick={() => setShowAdminPassword((s) => !s)}
                      style={{ position: 'absolute', right: '6px', width: '32px', height: '32px' }}
                    >
                      {showAdminPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                    </button>
                  </div>
                </label>
                <button
                  type="submit"
                  className="button button-primary button-wide"
                  disabled={busy}
                >
                  <Lock size={15} />{' '}
                  {busy
                    ? 'Verifying…'
                    : adminSetupMode
                      ? 'Create admin password'
                      : 'Sign in to Admin Panel'}
                </button>
              </form>

              <div style={{ display: 'flex', justifyContent: 'space-between', flexWrap: 'wrap', gap: '8px', marginTop: '10px' }}>
                <button
                  type="button"
                  className="text-button"
                  onClick={() => {
                    setAdminSetupMode((m) => !m)
                    setError('')
                    setAdminNotice('')
                  }}
                >
                  {adminSetupMode ? 'Back to password sign in' : 'First-time password setup'}
                </button>
                {!adminSetupMode && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={busy}
                    onClick={() => void handleAdminResetPassword()}
                  >
                    Forgot password?
                  </button>
                )}
              </div>

              <div style={{ marginTop: '14px', paddingTop: '14px', borderTop: '1px solid #ecebf2' }}>
                <button
                  type="button"
                  className="button button-subtle button-wide"
                  disabled={busy}
                  onClick={() => void handleAdminGoogle()}
                >
                  <ShieldCheck size={15} /> Verify as Admin with Google
                </button>
              </div>

              <div className="login-footer-switch">
                Are you a student or staff member?{' '}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => switchPortal('student')}
                >
                  Go to Student & Staff Portal
                </button>
              </div>
            </>
          )}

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
  initialDraft,
  onCompleted,
  onSignOut,
}: {
  fbUser: FirebaseUser
  initialDraft: PendingStudentDraft | null
  onCompleted: (user: User) => void
  onSignOut: () => Promise<void>
}) {
  const [departments, setDepartments] = useState<Department[]>([])
  const [fullName, setFullName] = useState(initialDraft?.fullName || fbUser.displayName || '')
  const [departmentId, setDepartmentId] = useState(initialDraft?.departmentId || '')
  const [accountRole, setAccountRole] = useState<'student' | 'staff_member'>(initialDraft?.role ?? 'student')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [seeding, setSeeding] = useState(false)
  const [seeded, setSeeded] = useState(false)
  const [error, setError] = useState('')

  const isBootstrappedAdmin = BOOTSTRAPPED_ADMIN_EMAILS.includes(
    (fbUser.email || '').trim().toLowerCase(),
  )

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
          setDepartmentId((prev) =>
            prev && depts.some((d) => d.id === prev) ? prev : depts[0].id,
          )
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
    if (!isBootstrappedAdmin && departments.length > 0 && !departmentId) {
      setError('Select your department to continue.')
      return
    }
    setBusy(true)
    setError('')
    try {
      const selectedDept = departments.find((d) => d.id === departmentId) ?? null
      const profile = await saveOnboardingProfile(fbUser, fullName.trim(), selectedDept, accountRole)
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
          <h2>{isBootstrappedAdmin ? 'Complete admin setup' : 'Complete member profile'}</h2>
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
                <Database size={14} /> {seeding ? 'Seeding…' : 'Initialize'}
              </button>
            </div>
          )}

          {!isBootstrappedAdmin && !loading && departments.length === 0 && (
            <div className="bootstrap-banner" style={{ marginTop: '18px', marginBottom: '0' }}>
              <div>
                <h3>Departments pending initialization</h3>
                <p>Your administrator has not seeded university units yet. You can enter now and get assigned once initialized.</p>
              </div>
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
                value={departments.some((d) => d.id === departmentId) ? departmentId : ''}
                onChange={(e) => setDepartmentId(e.target.value)}
                required={!isBootstrappedAdmin && departments.length > 0}
                disabled={loading}
              >
                <option value="">
                  {isBootstrappedAdmin
                    ? 'University-wide super admin access'
                    : departments.length === 0
                      ? 'Pending department assignment'
                      : 'Select department'}
                </option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
            {!isBootstrappedAdmin && (
              <label>
                Account role
                <select
                  value={accountRole}
                  onChange={(e) => setAccountRole(e.target.value as 'student' | 'staff_member')}
                >
                  <option value="student">Student</option>
                  <option value="staff_member">Staff / Faculty member</option>
                </select>
              </label>
            )}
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
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)

  function toggleSidebar() {
    if (window.matchMedia('(max-width: 1080px)').matches) {
      setMobileMenu((open) => !open)
    } else {
      setDesktopSidebarCollapsed((collapsed) => !collapsed)
    }
  }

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
  const [lasuSeeded, setLasuSeeded] = useState(true)
  const [seeding, setSeeding] = useState(false)
  const [scrapeSummary, setScrapeSummary] = useState<OnlineScrapeSummary | null>(null)
  const [referenceError, setReferenceError] = useState('')
  const autoSyncAttemptedRef = useRef(false)

  const [assetStatusFilter, setAssetStatusFilter] = useState<string>('all')
  const [inventoryFilter, setInventoryFilter] = useState<'all' | 'low'>('all')
  const [quickLookup, setQuickLookup] = useState('')
  const [lookupFocusAsset, setLookupFocusAsset] = useState<Asset | null>(null)
  const [lookupFocusItem, setLookupFocusItem] = useState<InventoryItem | null>(null)
  const [studentRequestDraft, setStudentRequestDraft] = useState<{ kind: RequestKind; subjectId: string } | null>(null)
  const [scanModalOpen, setScanModalOpen] = useState(false)
  const [globalCustodyTarget, setGlobalCustodyTarget] = useState<{ asset: Asset; mode: CustodyMode } | null>(null)
  const [globalPrintAssets, setGlobalPrintAssets] = useState<Asset[] | null>(null)
  const [receiptState, setReceiptState] = useState<{ asset: Asset; actionLabel: string } | null>(null)
  const [accountModalOpen, setAccountModalOpen] = useState(false)

  useEffect(() => {
    const intent = sessionStorage.getItem(PORTAL_INTENT_KEY)
    if (intent === 'student') {
      sessionStorage.removeItem(PORTAL_INTENT_KEY)
      if (path !== '/student') navigate('/student', { replace: true })
      return
    }
    if (intent === 'admin') {
      sessionStorage.removeItem(PORTAL_INTENT_KEY)
      if (user.isAdmin) {
        if (path !== '/admin') navigate('/admin', { replace: true })
      } else if (path !== '/') {
        navigate('/', { replace: true })
      }
      return
    }
    if (user.role === 'student' && path === '/') {
      navigate('/student', { replace: true })
    }
  }, [navigate, path, user.isAdmin, user.role])

  const refreshReferences = useCallback(async () => {
    try {
      const [depts, cats, locs, usersList, txs, seeded, hasLasu] = await Promise.all([
        fetchDepartments(),
        fetchCategories(),
        fetchLocations(user),
        fetchDepartmentUsers(user),
        fetchStockTransactions(user),
        checkIsBootstrapSeeded(),
        checkIsLasuSeeded(),
      ])
      setDepartments(depts)
      setCategories(cats)
      setLocations(locs)
      setDirectoryUsers(usersList)
      setStockTransactions(txs)
      setBootstrapSeeded(seeded)
      setLasuSeeded(hasLasu)
      setReferenceError('')
    } catch {
      setReferenceError('Some workspace directories could not be refreshed.')
    }
  }, [user])

  useEffect(() => {
    void refreshReferences()
  }, [refreshReferences])

  useEffect(() => {
    if (!user.isAdmin || autoSyncAttemptedRef.current || seeding) return
    if (bootstrapSeeded && lasuSeeded) return
    autoSyncAttemptedRef.current = true
    setSeeding(true)
    void scrapeAndSeedOnlineUniversityAssets(user)
      .then((summary) => {
        setScrapeSummary(summary)
        return refreshReferences()
      })
      .catch(() => {
        setReferenceError('Online university asset sync will retry when triggered manually.')
      })
      .finally(() => {
        setSeeding(false)
      })
  }, [bootstrapSeeded, lasuSeeded, refreshReferences, seeding, user])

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
              dueDate: v.dueDate ? String(v.dueDate) : null,
              lastAuditedAt: v.lastAuditedAt ? String(v.lastAuditedAt) : null,
              lastAuditedBy: v.lastAuditedBy ? String(v.lastAuditedBy) : null,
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
              supplier: String(v.supplier || ''),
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
      : user.role === 'staff_member' || user.role === 'student'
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
    let overdueAssets = 0
    let auditedAssets = 0
    for (const a of assets) {
      statusCounts[a.status] = (statusCounts[a.status] || 0) + 1
      if (typeof a.purchaseCost === 'number') totalAssetValue += a.purchaseCost
      const warranty = getWarrantyState(a.warrantyExpiry)
      if (warranty.tone === 'warn' || warranty.tone === 'expired') {
        expiringWarranties += 1
      }
      if (getDueState(a.status, a.dueDate).isOverdue) {
        overdueAssets += 1
      }
      if (a.lastAuditedAt) {
        auditedAssets += 1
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
      missing_assets: statusCounts.missing || 0,
      disposed_assets: statusCounts.disposed || 0,
      total_asset_value: totalAssetValue,
      expiring_warranties: expiringWarranties,
      overdue_assets: overdueAssets,
      audited_assets: auditedAssets,
      inventory_items: inventory.length,
      low_stock_items: lowStockItems,
      total_stock_value: totalStockValue,
      pending_requests: pendingRequests,
      asset_statuses: statusCounts,
      inventory_by_category: invByCat,
      recent_activity: activityLogs.slice(0, 6),
    }
  }, [activityLogs, assets, inventory, requests])

  const lookupMatches = useMemo(() => {
    const q = quickLookup.trim().toLowerCase()
    if (!q) return { assets: [] as Asset[], items: [] as InventoryItem[] }
    return {
      assets: assets
        .filter((a) =>
          `${a.assetTag} ${a.name} ${a.serialNumber ?? ''} ${a.assignedToName ?? ''}`.toLowerCase().includes(q),
        )
        .slice(0, 5),
      items: inventory
        .filter((i) => `${i.sku} ${i.name} ${i.supplier}`.toLowerCase().includes(q))
        .slice(0, 4),
    }
  }, [assets, inventory, quickLookup])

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
        { label: 'Student portal', icon: GraduationCap },
        { label: 'Asset Registration', icon: FilePlus2 },
        { label: 'Asset Tracking', icon: Tag },
        { label: 'Asset Allocation', icon: UserCheck },
        { label: 'Maintenance Management', icon: Wrench },
        { label: 'Inventory', icon: Archive },
        { label: 'Requests', icon: ClipboardList },
      ],
    },
    {
      title: 'MANAGEMENT',
      items: [
        { label: 'Report Generation', icon: FileBarChart2 },
        { label: 'Locations & Units', icon: MapPin },
        { label: 'Activity log', icon: Activity },
        { label: 'Admin panel', icon: ShieldCheck },
      ],
    },
  ]

  async function handleBootstrapWorkspace() {
    setSeeding(true)
    try {
      const summary = await scrapeAndSeedOnlineUniversityAssets(user)
      setScrapeSummary(summary)
      await refreshReferences()
    } finally {
      setSeeding(false)
    }
  }

  async function handleLoadLasuCatalog() {
    setSeeding(true)
    try {
      const summary = await scrapeAndSeedOnlineUniversityAssets(user)
      setScrapeSummary(summary)
      await refreshReferences()
    } finally {
      setSeeding(false)
    }
  }

  return (
    <div className={`app-shell ${desktopSidebarCollapsed ? 'sidebar-collapsed' : ''}`}>
      <aside className={`sidebar ${mobileMenu ? 'sidebar-open' : ''}`}>
        <div className="brand">
          <span className="brand-mark">
            <Boxes size={20} />
          </span>
          <span>unitrack</span>
          <button
            type="button"
            className="icon-button mobile-sidebar-close"
            onClick={() => setMobileMenu(false)}
            aria-label="Close navigation menu"
          >
            <X size={18} />
          </button>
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
                  {label === 'Asset Allocation' && dashboard.overdue_assets > 0 && (
                    <span className="nav-count">{dashboard.overdue_assets}</span>
                  )}
                  {label === 'Inventory' && dashboard.low_stock_items > 0 && (
                    <span className="nav-count">{dashboard.low_stock_items}</span>
                  )}
                  {label === 'Maintenance Management' &&
                    dashboard.maintenance_assets + dashboard.damaged_assets + dashboard.missing_assets > 0 && (
                      <span className="nav-count">
                        {dashboard.maintenance_assets + dashboard.damaged_assets + dashboard.missing_assets}
                      </span>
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
            <button
              type="button"
              className="user-card-trigger"
              onClick={() => setAccountModalOpen(true)}
              title="Open account & security settings"
            >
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
            </button>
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
            type="button"
            className="mobile-menu-button"
            onClick={toggleSidebar}
            aria-label="Toggle navigation sidebar"
            title="Toggle sidebar"
            aria-expanded={!desktopSidebarCollapsed || mobileMenu}
          >
            <Menu size={20} />
          </button>
          <div className="breadcrumbs">
            <span>Workspace</span>
            <span className="crumb-slash">/</span>
            <b>{active}</b>
          </div>
          <div className="topbar-actions">
            <div className="topbar-lookup">
              <div className="topbar-lookup-field">
                <Search size={14} />
                <input
                  value={quickLookup}
                  onChange={(e) => setQuickLookup(e.target.value)}
                  placeholder="Quick tag, serial, or SKU lookup"
                  aria-label="Quick tag, serial, or SKU lookup"
                />
                {quickLookup && (
                  <button
                    type="button"
                    className="icon-button"
                    style={{ width: '20px', height: '20px' }}
                    aria-label="Clear lookup"
                    onClick={() => setQuickLookup('')}
                  >
                    <X size={12} />
                  </button>
                )}
              </div>
              {quickLookup.trim() && (
                <div className="lookup-dropdown" role="listbox">
                  {lookupMatches.assets.map((asset) => (
                    <button
                      key={asset.id}
                      type="button"
                      className="lookup-item"
                      onClick={() => {
                        setQuickLookup('')
                        setLookupFocusAsset(asset)
                        setActive('Asset Tracking')
                      }}
                    >
                      <span className="lookup-item-main">
                        <b>{asset.name}</b>
                        <small className="mono">
                          {asset.assetTag} · {asset.locationName}
                        </small>
                      </span>
                      <span className="lookup-item-kind">{asset.status}</span>
                    </button>
                  ))}
                  {lookupMatches.items.map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      className="lookup-item"
                      onClick={() => {
                        setQuickLookup('')
                        setLookupFocusItem(item)
                        setActive('Inventory')
                      }}
                    >
                      <span className="lookup-item-main">
                        <b>{item.name}</b>
                        <small className="mono">
                          {item.sku} · {item.quantity} {item.unit} left
                        </small>
                      </span>
                      <span className="lookup-item-kind">Stock</span>
                    </button>
                  ))}
                  {!lookupMatches.assets.length && !lookupMatches.items.length && (
                    <div className="lookup-empty">No matching tag, serial, or SKU found.</div>
                  )}
                </div>
              )}
            </div>
            <button
              type="button"
              className="button button-subtle button-small"
              onClick={() => setScanModalOpen(true)}
              title="Scan asset barcode or lookup tag"
            >
              <QrCode size={15} /> Scan tag
            </button>
            <div className="date-chip">{todayLabel}</div>
            <div className="notification-wrap">
              <button
                className="icon-button notification-button"
                aria-label="Notifications"
                aria-expanded={notificationsOpen}
                onClick={() => setNotificationsOpen((open) => !open)}
              >
                <Bell size={18} />
                {(dashboard.pending_requests > 0 || dashboard.low_stock_items > 0 || dashboard.overdue_assets > 0) && <i />}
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
                  <p>
                    {dashboard.overdue_assets > 0
                      ? `${dashboard.overdue_assets} loaned asset${dashboard.overdue_assets === 1 ? '' : 's'} past return due date.`
                      : 'No overdue asset returns.'}
                  </p>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: '10px', marginTop: '8px' }}>
                    {dashboard.pending_requests > 0 && (
                      <button
                        className="text-button"
                        onClick={() => {
                          setNotificationsOpen(false)
                          navigate('/requests')
                        }}
                      >
                        Requests <ArrowUpRight size={13} />
                      </button>
                    )}
                    {dashboard.low_stock_items > 0 && (
                      <button
                        className="text-button"
                        onClick={() => {
                          setNotificationsOpen(false)
                          setInventoryFilter('low')
                          navigate('/inventory')
                        }}
                      >
                        Reorder list <ArrowUpRight size={13} />
                      </button>
                    )}
                    {dashboard.overdue_assets > 0 && (
                      <button
                        className="text-button"
                        onClick={() => {
                          setNotificationsOpen(false)
                          setAssetStatusFilter('overdue')
                          navigate('/tracking')
                        }}
                      >
                        Overdue loans <ArrowUpRight size={13} />
                      </button>
                    )}
                  </div>
                </div>
              )}
            </div>
            <div className="topbar-divider" />
            <button
              type="button"
              className="topbar-user topbar-user-btn"
              onClick={() => setAccountModalOpen(true)}
              title="Account & security"
              aria-label="Open account and security settings"
            >
              <div className="avatar avatar-small">{user.fullName.slice(0, 1).toUpperCase()}</div>
              <span>{user.fullName.split(' ')[0]}</span>
            </button>
          </div>
        </header>

        <div className="page-content">
          {referenceError && <div className="error-banner">{referenceError}</div>}
          {user.isAdmin && (!bootstrapSeeded || !lasuSeeded) && (
            <div className="bootstrap-banner">
              <div>
                <h3>
                  {seeding
                    ? 'Scraping & syncing online LASU university assets…'
                    : !bootstrapSeeded
                      ? 'Initialize LASU university workspace'
                      : 'Sync online LASU all-campus assets'}
                </h3>
                <p>
                  Pulling live institutional records across Ojo, Epe, and Ikeja (LASUCOM) campuses—faculties, ICT/CBT centers, libraries, laboratories, and equipment.
                </p>
              </div>
              <button
                type="button"
                className="button button-primary"
                disabled={seeding}
                onClick={() =>
                  void (!bootstrapSeeded ? handleBootstrapWorkspace() : handleLoadLasuCatalog())
                }
              >
                <Database size={15} />{' '}
                {seeding
                  ? 'Scraping & syncing…'
                  : 'Sync online LASU assets'}
              </button>
            </div>
          )}

          {active === 'Overview' && (
            <DashboardPage
              user={user}
              greeting={greeting}
              data={dashboard}
              assets={assets}
              inventory={inventory}
              onNavigateSection={setActive}
              onOpenScan={() => setScanModalOpen(true)}
              onRequestEquipment={(kind) => setStudentRequestDraft({ kind, subjectId: '' })}
              onInspectAsset={(asset) => {
                setLookupFocusAsset(asset)
                setActive('Asset Tracking')
              }}
              onJumpLowStock={() => {
                setInventoryFilter('low')
                setActive('Inventory')
              }}
              onJumpMaintenance={() => setActive('Maintenance Management')}
              onJumpOverdue={() => {
                setAssetStatusFilter('overdue')
                setActive('Asset Tracking')
              }}
            />
          )}

          {active === 'Student portal' && (
            <StudentPortalPage
              user={user}
              assets={assets}
              inventory={inventory}
              locations={locations}
              requests={requests}
              activityLogs={activityLogs}
              onOpenRequestModal={(kind = 'asset', subjectId = '') =>
                setStudentRequestDraft({ kind, subjectId })
              }
            />
          )}

          {active === 'Asset Registration' && (
            <AssetRegistrationPage
              user={user}
              assets={assets}
              categories={categories}
              locations={locations}
              departments={departments}
              onInspectAsset={(asset) => {
                setLookupFocusAsset(asset)
                setActive('Asset Tracking')
              }}
              onPrintTag={(asset) => setGlobalPrintAssets([asset])}
              onOpenAllocation={(asset) => setGlobalCustodyTarget({ asset, mode: 'checkout' })}
              onRefresh={() => void refreshReferences()}
            />
          )}

          {active === 'Asset Tracking' && (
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
              externalFocusAsset={lookupFocusAsset}
              onClearExternalFocus={() => setLookupFocusAsset(null)}
              onOpenScan={() => setScanModalOpen(true)}
              onOpenReceipt={(asset, actionLabel) => setReceiptState({ asset, actionLabel })}
            />
          )}

          {active === 'Asset Allocation' && (
            <AssetAllocationPage
              user={user}
              assets={assets}
              locations={locations}
              directoryUsers={directoryUsers}
              requests={requests}
              onInspectAsset={(asset) => {
                setLookupFocusAsset(asset)
                setActive('Asset Tracking')
              }}
              onOpenCustody={(asset, mode) => setGlobalCustodyTarget({ asset, mode })}
              onOpenReceipt={(asset, actionLabel) => setReceiptState({ asset, actionLabel })}
              onRefresh={() => void refreshReferences()}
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
              externalFocusItem={lookupFocusItem}
              onClearExternalFocus={() => setLookupFocusItem(null)}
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

          {active === 'Maintenance Management' && (
            <MaintenanceLossPage
              user={user}
              assets={assets}
              locations={locations}
              directoryUsers={directoryUsers}
              requests={requests}
              activityLogs={activityLogs}
              onOpenAssetDetail={(asset) => {
                setLookupFocusAsset(asset)
                setActive('Asset Tracking')
              }}
              onOpenCustody={(asset, mode) => setGlobalCustodyTarget({ asset, mode })}
              onRefresh={() => void refreshReferences()}
            />
          )}

          {active === 'Locations & Units' && (
            <LocationsPage
              user={user}
              departments={departments}
              locations={locations}
              categories={categories}
              assets={assets}
              inventory={inventory}
              onInspectAsset={(asset) => {
                setLookupFocusAsset(asset)
                setActive('Asset Tracking')
              }}
              onRefresh={() => void refreshReferences()}
            />
          )}

          {active === 'Report Generation' && (
            <ReportsPage
              user={user}
              departments={departments}
              assets={assets}
              inventory={inventory}
              stockTransactions={stockTransactions}
              directoryUsers={directoryUsers}
              activityLogs={activityLogs}
            />
          )}

          {active === 'Activity log' && <ActivityPage rows={activityLogs} />}

          {active === 'Admin panel' && (
            <AdminPage
              user={user}
              departments={departments}
              users={directoryUsers}
              seeding={seeding}
              scrapeSummary={scrapeSummary}
              onSeed={handleLoadLasuCatalog}
              onSignOut={onSignOut}
              onRefresh={() => {
                void refreshReferences()
                onRefreshUser()
              }}
            />
          )}
        </div>
      </main>

      {scanModalOpen && (
        <QuickScanModal
          user={user}
          assets={assets}
          locations={locations}
          canEdit={['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)}
          onClose={() => setScanModalOpen(false)}
          onOpenDetail={(asset) => {
            setScanModalOpen(false)
            setLookupFocusAsset(asset)
            setActive('Asset Tracking')
          }}
          onOpenCustody={(asset, mode) => {
            setScanModalOpen(false)
            setGlobalCustodyTarget({ asset, mode })
          }}
          onPrintTag={(asset) => {
            setScanModalOpen(false)
            setGlobalPrintAssets([asset])
          }}
          onRequestAction={(asset, kind) => {
            setScanModalOpen(false)
            setStudentRequestDraft({ kind, subjectId: asset.id })
          }}
        />
      )}

      {globalCustodyTarget && (
        <AssetCustodyModal
          mode={globalCustodyTarget.mode}
          asset={globalCustodyTarget.asset}
          user={user}
          locations={locations}
          users={directoryUsers}
          onClose={() => setGlobalCustodyTarget(null)}
          onCompleted={() => {
            const target = globalCustodyTarget
            setGlobalCustodyTarget(null)
            setReceiptState({
              asset: target.asset,
              actionLabel:
                target.mode === 'checkout'
                  ? 'Checked out'
                  : target.mode === 'return'
                    ? 'Checked in'
                    : 'Returned to service',
            })
          }}
        />
      )}

      {globalPrintAssets && (
        <AssetTagPrintModal
          assets={globalPrintAssets}
          departments={departments}
          fallbackDepartmentName={user.departmentName}
          onClose={() => setGlobalPrintAssets(null)}
        />
      )}

      {receiptState && (
        <CustodyReceiptModal
          asset={assets.find((a) => a.id === receiptState.asset.id) ?? receiptState.asset}
          departmentName={
            departments.find((d) => d.id === receiptState.asset.departmentId)?.name ??
            user.departmentName
          }
          issuedByName={user.fullName}
          actionLabel={receiptState.actionLabel}
          onClose={() => setReceiptState(null)}
        />
      )}

      {studentRequestDraft && (
        <RequestModal
          user={user}
          assets={assets}
          items={inventory}
          initialKind={studentRequestDraft.kind}
          initialSubjectId={studentRequestDraft.subjectId}
          onClose={() => setStudentRequestDraft(null)}
          onSaved={() => {
            setStudentRequestDraft(null)
            void refreshReferences()
          }}
        />
      )}

      {accountModalOpen && (
        <ProfileSecurityModal
          user={user}
          onClose={() => setAccountModalOpen(false)}
          onRefreshUser={onRefreshUser}
          onSignOut={onSignOut}
        />
      )}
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
  user,
  greeting,
  data,
  assets,
  inventory,
  onNavigateSection,
  onOpenScan,
  onRequestEquipment,
  onInspectAsset,
  onJumpLowStock,
  onJumpMaintenance,
  onJumpOverdue,
}: {
  user: User
  greeting: string
  data: Dashboard
  assets: Asset[]
  inventory: InventoryItem[]
  onNavigateSection: (section: string) => void
  onOpenScan: () => void
  onRequestEquipment: (kind: RequestKind) => void
  onInspectAsset: (asset: Asset) => void
  onJumpLowStock: () => void
  onJumpMaintenance: () => void
  onJumpOverdue: () => void
}) {
  function exportReport() {
    downloadCsv(
      `unitrack-summary-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Metric', 'Value'],
      [
        ['Registered assets', data.total_assets],
        ['Available assets', data.available_assets],
        ['Assigned assets', data.assigned_assets],
        ['Overdue asset returns', data.overdue_assets],
        ['In maintenance', data.maintenance_assets],
        ['Damaged assets', data.damaged_assets],
        ['Missing assets', data.missing_assets],
        ['Physically audited assets', data.audited_assets],
        ['Asset book value (USD)', data.total_asset_value.toFixed(2)],
        ['Expiring/expired warranties', data.expiring_warranties],
        ['Stock items', data.inventory_items],
        ['Low stock items', data.low_stock_items],
        ['Stock valuation (USD)', data.total_stock_value.toFixed(2)],
        ['Pending requests', data.pending_requests],
      ],
    )
  }

  const priorityAssets = useMemo(
    () =>
      assets
        .filter(
          (a) =>
            a.status === 'missing' ||
            a.status === 'damaged' ||
            a.status === 'maintenance' ||
            getDueState(a.status, a.dueDate).isOverdue,
        )
        .slice(0, 6),
    [assets],
  )
  const lowStockList = useMemo(() => inventory.filter((i) => i.isLowStock).slice(0, 5), [inventory])
  const auditCoveragePct = data.total_assets ? Math.round((data.audited_assets / data.total_assets) * 100) : 0
  const canManageOperations = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const metrics = [
    {
      label: 'Registered assets',
      value: data.total_assets.toLocaleString(),
      icon: Tag,
      tone: 'violet',
      note: `${data.available_assets} available · $${data.total_asset_value.toLocaleString()} value`,
      targetSection: 'Asset Tracking',
    },
    {
      label: 'Assigned assets',
      value: data.assigned_assets.toLocaleString(),
      icon: ArrowUpRight,
      tone: 'blue',
      note: data.overdue_assets > 0 ? `${data.overdue_assets} past due date` : 'Active custody checkouts',
      targetSection: 'Asset Allocation',
    },
    {
      label: 'Stock items',
      value: data.inventory_items.toLocaleString(),
      icon: Boxes,
      tone: 'green',
      note: `${data.low_stock_items} below reorder threshold`,
      targetSection: 'Inventory',
    },
    {
      label: 'Pending requests',
      value: data.pending_requests.toLocaleString(),
      icon: ClipboardList,
      tone: 'amber',
      note: `${auditCoveragePct}% physical audit verified`,
      targetSection: 'Requests',
    },
  ]

  return (
    <>
      <PageHeading
        eyebrow="DEPARTMENT SNAPSHOT"
        title={greeting}
        description="Real-time equipment custody, loss-prevention alerts, consumable thresholds, and audit readiness."
        action={
          <>
            <button type="button" className="button button-subtle" onClick={onOpenScan}>
              <QrCode size={16} /> Scan tag
            </button>
            <button type="button" className="button button-subtle" onClick={() => onNavigateSection('Report Generation')}>
              <FileBarChart2 size={16} /> Generate report
            </button>
            <button className="button button-subtle" onClick={exportReport}>
              <ArrowDownRight size={16} /> Export CSV
            </button>
          </>
        }
      />

      <section className="metric-grid">
        {metrics.map(({ label, value, icon: Icon, tone, note, targetSection }) => (
          <button
            type="button"
            className="metric-card metric-card-btn"
            key={label}
            onClick={() => onNavigateSection(targetSection)}
          >
            <div className={`metric-icon ${tone}`}>
              <Icon size={18} />
            </div>
            <div className="metric-label">{label}</div>
            <div className="metric-value tabular-nums">{value}</div>
            <div className="metric-note">{note}</div>
          </button>
        ))}
      </section>

      <section className="quick-actions-strip" aria-label="Quick workflow actions">
        {canManageOperations ? (
          <>
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Asset Registration')}>
              <FilePlus2 size={16} />
              <span>Register asset</span>
            </button>
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Asset Allocation')}>
              <UserCheck size={16} />
              <span>Allocate equipment</span>
            </button>
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Maintenance Management')}>
              <Wrench size={16} />
              <span>Schedule maintenance</span>
            </button>
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Report Generation')}>
              <FileBarChart2 size={16} />
              <span>Generate report</span>
            </button>
          </>
        ) : (
          <>
            {user.role !== 'auditor' && (
              <>
                <button type="button" className="quick-action-btn" onClick={() => onRequestEquipment('asset')}>
                  <ClipboardList size={16} />
                  <span>Request equipment</span>
                </button>
                <button type="button" className="quick-action-btn" onClick={() => onRequestEquipment('maintenance')}>
                  <AlertTriangle size={16} />
                  <span>Report damaged gear</span>
                </button>
              </>
            )}
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Student portal')}>
              <GraduationCap size={16} />
              <span>Open student portal</span>
            </button>
            <button type="button" className="quick-action-btn" onClick={() => onNavigateSection('Asset Tracking')}>
              <Tag size={16} />
              <span>Track campus assets</span>
            </button>
          </>
        )}
      </section>

      <section className="alert-strip">
        <button
          type="button"
          className={`alert-item ${data.low_stock_items > 0 ? 'warn' : 'ok'}`}
          onClick={onJumpLowStock}
        >
          <span className="alert-item-copy">
            <b>Reorder alerts</b>
            <span>{data.low_stock_items > 0 ? 'Items at or below minimum' : 'All stock levels healthy'}</span>
          </span>
          <span className="alert-item-count">{data.low_stock_items}</span>
        </button>

        <button
          type="button"
          className={`alert-item ${data.overdue_assets > 0 ? 'danger' : 'ok'}`}
          onClick={onJumpOverdue}
        >
          <span className="alert-item-copy">
            <b>Overdue returns</b>
            <span>{data.overdue_assets > 0 ? 'Loaned gear past due date' : 'All checkouts on schedule'}</span>
          </span>
          <span className="alert-item-count">{data.overdue_assets}</span>
        </button>

        <button
          type="button"
          className={`alert-item ${data.maintenance_assets + data.damaged_assets > 0 ? 'danger' : 'ok'}`}
          onClick={onJumpMaintenance}
        >
          <span className="alert-item-copy">
            <b>Maintenance & damaged</b>
            <span>Equipment needing service</span>
          </span>
          <span className="alert-item-count">{data.maintenance_assets + data.damaged_assets}</span>
        </button>

        <button
          type="button"
          className={`alert-item ${data.missing_assets > 0 ? 'danger' : 'ok'}`}
          onClick={onJumpMaintenance}
        >
          <span className="alert-item-copy">
            <b>Missing property</b>
            <span>{data.missing_assets > 0 ? 'Unaccounted items flagged' : `${auditCoveragePct}% room-verified`}</span>
          </span>
          <span className="alert-item-count">{data.missing_assets}</span>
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

      <section className="watchlist-grid">
        <div className="panel activity-panel" style={{ marginTop: 0 }}>
          <div className="panel-heading">
            <div>
              <h3>Equipment needing attention</h3>
              <p>Damaged, under-repair, missing, and overdue items</p>
            </div>
            <button className="text-button" onClick={onJumpMaintenance}>
              Open triage <ArrowUpRight size={15} />
            </button>
          </div>
          {priorityAssets.length ? (
            <div className="activity-list">
              {priorityAssets.map((asset) => {
                const due = getDueState(asset.status, asset.dueDate)
                return (
                  <div
                    className="activity-row clickable-row"
                    key={asset.id}
                    onClick={() => onInspectAsset(asset)}
                  >
                    <div className="activity-mark">
                      <AlertTriangle size={15} />
                    </div>
                    <div className="activity-copy">
                      <b>{asset.name}</b>
                      <span>
                        <span className="mono">{asset.assetTag}</span> · {asset.locationName}
                        {asset.assignedToName ? ` · ${asset.assignedToName}` : ''}
                        {due.label ? ` · ${due.label}` : ''}
                      </span>
                    </div>
                    <StatusPill value={asset.status} />
                  </div>
                )
              })}
            </div>
          ) : (
            <EmptyState text="All registered equipment is accounted for and operational." />
          )}
        </div>

        <div className="panel activity-panel" style={{ marginTop: 0 }}>
          <div className="panel-heading">
            <div>
              <h3>Low-stock reorder watchlist</h3>
              <p>Consumables below minimum quantity threshold</p>
            </div>
            <button className="text-button" onClick={onJumpLowStock}>
              Reconcile / restock <ArrowUpRight size={15} />
            </button>
          </div>
          {lowStockList.length ? (
            <div className="activity-list">
              {lowStockList.map((item) => (
                <div
                  className="activity-row clickable-row"
                  key={item.id}
                  onClick={onJumpLowStock}
                >
                  <div className="activity-mark">
                    <Boxes size={15} />
                  </div>
                  <div className="activity-copy">
                    <b>{item.name}</b>
                    <span>
                      <span className="mono">{item.sku}</span> · {item.locationName}
                    </span>
                  </div>
                  <span className="stock-low tabular-nums">
                    {item.quantity} / {item.minimumQuantity} {item.unit}
                  </span>
                </div>
              ))}
            </div>
          ) : (
            <EmptyState text="All consumable supplies are above minimum stock levels." />
          )}
        </div>
      </section>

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
  externalFocusAsset,
  onClearExternalFocus,
  onOpenScan,
  onOpenReceipt,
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
  externalFocusAsset: Asset | null
  onClearExternalFocus: () => void
  onOpenScan: () => void
  onOpenReceipt: (asset: Asset, actionLabel: string) => void
}) {
  const [search, setSearch] = useState('')
  const [departmentFilter, setDepartmentFilter] = useState('all')
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [locationFilter, setLocationFilter] = useState('all')
  const [modal, setModal] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [selectedAsset, setSelectedAsset] = useState<Asset | null>(null)
  const [custodyTarget, setCustodyTarget] = useState<{ asset: Asset; mode: CustodyMode } | null>(null)
  const [printingAssets, setPrintingAssets] = useState<Asset[] | null>(null)
  const [quickRequest, setQuickRequest] = useState<{ asset: Asset; kind: 'return' | 'maintenance' } | null>(null)
  const [verifyingId, setVerifyingId] = useState<string | null>(null)
  const [auditError, setAuditError] = useState('')
  const [auditNotice, setAuditNotice] = useState('')

  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)
  const activeDetailAsset = selectedAsset ?? externalFocusAsset

  async function handleQuickVerify(asset: Asset) {
    setVerifyingId(asset.id)
    setAuditError('')
    setAuditNotice('')
    try {
      await verifyAssetInAudit(user, asset, 'verified')
      setAuditNotice(`Verified ${asset.assetTag} at ${asset.locationName}.`)
    } catch (err) {
      setAuditError(err instanceof Error ? err.message : 'Physical verification failed.')
    } finally {
      setVerifyingId(null)
    }
  }

  const shown = useMemo(
    () =>
      assets.filter((asset) => {
        if (statusFilter === 'overdue') {
          if (!getDueState(asset.status, asset.dueDate).isOverdue) return false
        } else if (statusFilter === 'mine') {
          if (asset.assignedToId !== user.uid) return false
        } else if (statusFilter !== 'all' && asset.status !== statusFilter) {
          return false
        }
        if (user.isAdmin && departmentFilter !== 'all' && asset.departmentId !== departmentFilter) return false
        if (categoryFilter !== 'all' && asset.categoryId !== categoryFilter) return false
        if (locationFilter !== 'all' && asset.locationId !== locationFilter) return false
        if (search.trim()) {
          const hay = `${asset.assetTag} ${asset.name} ${asset.serialNumber ?? ''} ${asset.assignedToName ?? ''} ${asset.locationName}`.toLowerCase()
          if (!hay.includes(search.toLowerCase())) return false
        }
        return true
      }),
    [assets, categoryFilter, departmentFilter, locationFilter, search, statusFilter, user.isAdmin, user.uid],
  )

  const overdueCount = useMemo(
    () => assets.filter((a) => getDueState(a.status, a.dueDate).isOverdue).length,
    [assets],
  )
  const missingCount = useMemo(
    () => assets.filter((a) => a.status === 'missing').length,
    [assets],
  )
  const myCustodyCount = useMemo(
    () => assets.filter((a) => a.assignedToId === user.uid).length,
    [assets, user.uid],
  )

  function exportAssetsCsv() {
    downloadCsv(
      `unitrack-assets-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Asset Tag', 'Name', 'Category', 'Location', 'Status', 'Condition', 'Custodian', 'Due Date', 'Last Audited', 'Serial Number', 'Purchase Cost', 'Warranty Expiry'],
      shown.map((a) => [
        a.assetTag,
        a.name,
        a.categoryName,
        a.locationName,
        a.status,
        a.condition,
        a.assignedToName ?? '',
        a.dueDate ?? '',
        a.lastAuditedAt ?? '',
        a.serialNumber ?? '',
        a.purchaseCost ?? '',
        a.warrantyExpiry ?? '',
      ]),
    )
  }

  return (
    <>
      <PageHeading
        eyebrow="LIVE LOCATION & CUSTODY TRACKING"
        title="Asset Tracking"
        description="Track equipment ownership, room location, custody due dates, physical audit stamps, and printable barcode tags in real time."
        action={
          <>
            <button type="button" className="button button-subtle" onClick={onOpenScan}>
              <QrCode size={15} /> Scan tag
            </button>
            <button
              className="button button-subtle"
              onClick={() => setPrintingAssets(shown.slice(0, 24))}
              disabled={!shown.length}
            >
              <Printer size={15} /> Print labels ({Math.min(shown.length, 24)})
            </button>
            <button className="button button-subtle" onClick={exportAssetsCsv} disabled={!shown.length}>
              <ArrowDownRight size={16} /> Export CSV
            </button>
            {canEdit && (
              <>
                <button type="button" className="button button-subtle" onClick={() => setImportOpen(true)}>
                  <Upload size={15} /> Import CSV
                </button>
                <button className="button button-primary" onClick={() => setModal(true)}>
                  <Plus size={17} /> Register asset
                </button>
              </>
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
              placeholder="Search tag, name, serial, room, or custodian"
            />
          </div>
          <div className="segmented" role="tablist" aria-label="Asset status filter">
            {[
              { id: 'all', label: 'All' },
              { id: 'available', label: 'Available' },
              { id: 'assigned', label: 'Assigned' },
              { id: 'overdue', label: `Overdue${overdueCount ? ` (${overdueCount})` : ''}` },
              { id: 'mine', label: `My custody${myCustodyCount ? ` (${myCustodyCount})` : ''}` },
              { id: 'maintenance', label: 'Maintenance' },
              { id: 'damaged', label: 'Damaged' },
              { id: 'missing', label: `Missing${missingCount ? ` (${missingCount})` : ''}` },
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
          {user.isAdmin && departments.length > 0 && (
            <select
              className="filter-select"
              aria-label="Filter by department"
              value={departmentFilter}
              onChange={(e) => setDepartmentFilter(e.target.value)}
            >
              <option value="all">All faculties & units</option>
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          )}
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
          <select
            className="filter-select"
            aria-label="Filter by location or room"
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
        <span className="result-count">{shown.length} records</span>
      </div>

      {auditError && <div className="error-banner">{auditError}</div>}
      {auditNotice && <div className="success-banner">{auditNotice}</div>}

      <div className="panel table-panel">
        <table>
          <thead>
            <tr>
              <th>ASSET</th>
              <th>CATEGORY</th>
              <th>LOCATION & AUDIT</th>
              <th>CUSTODIAN & DUE</th>
              <th>WARRANTY</th>
              <th>STATUS</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {shown.map((asset) => {
              const warranty = getWarrantyState(asset.warrantyExpiry)
              const due = getDueState(asset.status, asset.dueDate)
              const locObj = locations.find((l) => l.id === asset.locationId)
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
                  <td>
                    <div className="entity-cell">
                      <span>
                        <b>{asset.locationName}</b>
                        <small>
                          {[locObj?.room ? `Room ${locObj.room}` : '', asset.lastAuditedAt ? `Audited ${asset.lastAuditedAt}` : 'Not audited']
                            .filter(Boolean)
                            .join(' · ')}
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
                      <span className="muted">—</span>
                    )}
                  </td>
                  <td>
                    <span className={`warranty-text warranty-${warranty.tone}`}>{warranty.label}</span>
                  </td>
                  <td>
                    <StatusPill value={asset.status} />
                  </td>
                  <td onClick={(e) => e.stopPropagation()}>
                    <div className="row-actions">
                      {canEdit && asset.status === 'available' && (
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => setCustodyTarget({ asset, mode: 'checkout' })}
                        >
                          <ArrowLeftRight size={13} /> Check out
                        </button>
                      )}
                      {canEdit && asset.status === 'assigned' && (
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => setCustodyTarget({ asset, mode: 'return' })}
                        >
                          <ArrowLeftRight size={13} /> Check in
                        </button>
                      )}
                      {canEdit && (asset.status === 'maintenance' || asset.status === 'damaged') && (
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => setCustodyTarget({ asset, mode: 'service' })}
                        >
                          <Wrench size={13} /> Service
                        </button>
                      )}
                      {!canEdit && asset.status === 'assigned' && asset.assignedToId === user.uid && (
                        <button
                          type="button"
                          className="button button-subtle button-small"
                          onClick={() => setQuickRequest({ asset, kind: 'return' })}
                        >
                          Return
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          className={`button button-small ${asset.lastAuditedAt ? 'button-verified' : 'button-subtle'}`}
                          disabled={verifyingId === asset.id}
                          onClick={() => void handleQuickVerify(asset)}
                          title="Verify physical presence in room"
                          aria-label={`Verify ${asset.assetTag}`}
                        >
                          <ClipboardCheck size={13} />{' '}
                          {verifyingId === asset.id ? 'Verifying…' : 'Verify'}
                        </button>
                      )}
                      <button
                        type="button"
                        className="button button-subtle button-small"
                        onClick={() => setPrintingAssets([asset])}
                        title="Print barcode label"
                        aria-label={`Print barcode label for ${asset.assetTag}`}
                      >
                        <Printer size={13} />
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

      {importOpen && (
        <BulkImportModal
          kind="assets"
          user={user}
          departments={departments}
          categories={categories}
          locations={locations}
          onClose={() => setImportOpen(false)}
          onImported={() => setImportOpen(false)}
        />
      )}

      {activeDetailAsset && (
        <AssetDetailModal
          asset={activeDetailAsset}
          user={user}
          canEdit={canEdit}
          categories={categories}
          locations={locations}
          users={directoryUsers}
          activityLogs={activityLogs}
          onClose={() => {
            setSelectedAsset(null)
            onClearExternalFocus()
          }}
          onSaved={() => {
            setSelectedAsset(null)
            onClearExternalFocus()
          }}
          onPrintTag={(target) => {
            setSelectedAsset(null)
            onClearExternalFocus()
            setPrintingAssets([target])
          }}
          onOpenCustody={(target, mode) => {
            setSelectedAsset(null)
            onClearExternalFocus()
            setCustodyTarget({ asset: target, mode })
          }}
          onOpenReceipt={(target) => {
            setSelectedAsset(null)
            onClearExternalFocus()
            onOpenReceipt(target, 'Active custody record')
          }}
          onRequestAction={(target, kind) => {
            setSelectedAsset(null)
            onClearExternalFocus()
            setQuickRequest({ asset: target, kind })
          }}
        />
      )}

      {custodyTarget && (
        <AssetCustodyModal
          mode={custodyTarget.mode}
          asset={custodyTarget.asset}
          user={user}
          locations={locations}
          users={directoryUsers}
          onClose={() => setCustodyTarget(null)}
          onCompleted={() => {
            const completed = custodyTarget
            setCustodyTarget(null)
            onOpenReceipt(
              completed.asset,
              completed.mode === 'checkout'
                ? 'Checked out'
                : completed.mode === 'return'
                  ? 'Checked in'
                  : 'Returned to service',
            )
          }}
        />
      )}

      {quickRequest && (
        <RequestModal
          user={user}
          assets={assets}
          items={[]}
          initialKind={quickRequest.kind}
          initialSubjectId={quickRequest.asset.id}
          onClose={() => setQuickRequest(null)}
          onSaved={() => setQuickRequest(null)}
        />
      )}

      {printingAssets && (
        <AssetTagPrintModal
          assets={printingAssets}
          departments={departments}
          fallbackDepartmentName={user.departmentName}
          onClose={() => setPrintingAssets(null)}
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
  externalFocusItem,
  onClearExternalFocus,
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
  externalFocusItem: InventoryItem | null
  onClearExternalFocus: () => void
}) {
  const [viewTab, setViewTab] = useState<'levels' | 'ledger'>('levels')
  const [modal, setModal] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [reconcileOpen, setReconcileOpen] = useState(false)
  const [adjusting, setAdjusting] = useState<InventoryItem | null>(null)
  const [search, setSearch] = useState('')

  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)
  const activeAdjustItem = adjusting ?? (canEdit ? externalFocusItem : null)

  const shown = useMemo(
    () =>
      items.filter((item) => {
        if (filterMode === 'low' && !item.isLowStock) return false
        if (search.trim()) {
          const hay = `${item.name} ${item.sku} ${item.locationName} ${item.supplier}`.toLowerCase()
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
      ['SKU', 'Item Name', 'Supplier', 'Location', 'On Hand', 'Minimum Required', 'Recommended Order Qty', 'Unit', 'Est. Reorder Cost (USD)'],
      lowStockItems.map((i) => {
        const orderQty = Math.max(1, i.minimumQuantity * 2 - i.quantity)
        const estCost = typeof i.unitCost === 'number' ? (orderQty * i.unitCost).toFixed(2) : ''
        return [
          i.sku,
          i.name,
          i.supplier || 'Unspecified',
          i.locationName,
          i.quantity,
          i.minimumQuantity,
          orderQty,
          i.unit,
          estCost,
        ]
      }),
    )
  }

  return (
    <>
      <PageHeading
        eyebrow="STOCK CONTROL"
        title="Inventory"
        description="Monitor consumables, reconcile physical shelf counts against system balances, and log every restock or issue."
        action={
          <>
            {canEdit && (
              <button
                type="button"
                className="button button-subtle"
                onClick={() => setReconcileOpen(true)}
                disabled={!items.length}
              >
                <ClipboardCheck size={16} /> Cycle count / Reconcile
              </button>
            )}
            <button
              className="button button-subtle"
              onClick={exportReorderCsv}
              disabled={!lowStockItems.length}
            >
              <ArrowDownRight size={16} /> Reorder CSV ({lowStockItems.length})
            </button>
            {canEdit && (
              <>
                <button type="button" className="button button-subtle" onClick={() => setImportOpen(true)}>
                  <Upload size={15} /> Import CSV
                </button>
                <button className="button button-primary" onClick={() => setModal(true)}>
                  <PackagePlus size={17} /> Add stock item
                </button>
              </>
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
                  placeholder="Search stock by name, SKU, or supplier"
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
          {lowStockItems.length} below minimum threshold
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
                <th>SUPPLIER</th>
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
                  <td>{item.supplier || <span className="muted">—</span>}</td>
                  <td className="tabular-nums">
                    <b>{item.quantity}</b> <span className="muted">{item.unit}</span>
                  </td>
                  <td className="tabular-nums">{item.minimumQuantity}</td>
                  <td>
                    <span className={`stock-label ${item.isLowStock ? 'stock-low' : 'stock-ok'}`}>
                      {item.isLowStock ? 'Reorder soon' : 'In stock'}
                    </span>
                  </td>
                  {canEdit && (
                    <td>
                      <button
                        className="button button-small button-subtle"
                        onClick={() => setAdjusting(item)}
                      >
                        Restock / Issue
                      </button>
                    </td>
                  )}
                </tr>
              ))}
              {!shown.length && (
                <tr>
                  <td colSpan={canEdit ? 8 : 7}>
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

      {importOpen && (
        <BulkImportModal
          kind="inventory"
          user={user}
          departments={departments}
          categories={categories}
          locations={locations}
          onClose={() => setImportOpen(false)}
          onImported={() => {
            setImportOpen(false)
            onRefreshLedger()
          }}
        />
      )}

      {reconcileOpen && (
        <StockReconcileModal
          user={user}
          items={items}
          onClose={() => setReconcileOpen(false)}
          onReconciled={() => {
            setReconcileOpen(false)
            onRefreshLedger()
          }}
        />
      )}

      {activeAdjustItem && (
        <AdjustStockModal
          user={user}
          item={activeAdjustItem}
          onClose={() => {
            setAdjusting(null)
            onClearExternalFocus()
          }}
          onSaved={() => {
            setAdjusting(null)
            onClearExternalFocus()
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
  const [kindFilter, setKindFilter] = useState<'all' | RequestKind>('all')
  const [error, setError] = useState('')

  const canReview = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)

  const shown = useMemo(
    () =>
      requests.filter(
        (r) =>
          (statusFilter === 'all' || r.status === statusFilter) &&
          (kindFilter === 'all' || r.kind === kindFilter),
      ),
    [kindFilter, requests, statusFilter],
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
        <div className="toolbar-left">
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
          <select
            className="filter-select"
            aria-label="Filter by request type"
            value={kindFilter}
            onChange={(e) => setKindFilter(e.target.value as typeof kindFilter)}
          >
            <option value="all">All request types</option>
            <option value="asset">Asset checkout</option>
            <option value="inventory">Consumable stock</option>
            <option value="maintenance">Maintenance report</option>
            <option value="return">Asset return</option>
          </select>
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
            {shown.map((request) => {
              const linkedAsset = request.assetId ? assets.find((a) => a.id === request.assetId) : null
              const linkedStock = request.inventoryItemId
                ? items.find((i) => i.id === request.inventoryItemId)
                : null
              const availabilityHint =
                request.status === 'pending' && request.kind === 'asset'
                  ? linkedAsset
                    ? linkedAsset.status === 'available'
                      ? 'Ready for checkout'
                      : `Currently ${linkedAsset.status}`
                    : 'Asset record pending'
                  : request.status === 'pending' && request.kind === 'inventory' && linkedStock
                    ? `${linkedStock.quantity} ${linkedStock.unit} in stock`
                    : ''
              return (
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
                          {availabilityHint ? ` · ${availabilityHint}` : ''}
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
              )
            })}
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
  assets,
  inventory,
  onInspectAsset,
  onRefresh,
}: {
  user: User
  departments: Department[]
  locations: Location[]
  categories: Category[]
  assets: Asset[]
  inventory: InventoryItem[]
  onInspectAsset: (asset: Asset) => void
  onRefresh: () => void
}) {
  const canEdit = ['super_admin', 'departmental_admin', 'inventory_officer'].includes(user.role)
  const [locName, setLocName] = useState('')
  const [locBuilding, setLocBuilding] = useState('')
  const [locRoom, setLocRoom] = useState('')
  const [locDeptId, setLocDeptId] = useState(user.departmentId || departments[0]?.id || '')
  const [catName, setCatName] = useState('')
  const [selectedLocId, setSelectedLocId] = useState<string>(locations[0]?.id ?? '')
  const [roomSearch, setRoomSearch] = useState('')
  const [auditingLocation, setAuditingLocation] = useState<Location | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const effectiveSelectedLoc =
    locations.find((l) => l.id === selectedLocId) ?? locations[0] ?? null

  const filteredLocations = useMemo(() => {
    const q = roomSearch.trim().toLowerCase()
    if (!q) return locations
    return locations.filter((l) =>
      `${l.name} ${l.building} ${l.room}`.toLowerCase().includes(q),
    )
  }, [locations, roomSearch])

  const inspectorAssets = useMemo(
    () =>
      effectiveSelectedLoc
        ? assets.filter((a) => a.locationId === effectiveSelectedLoc.id && a.status !== 'disposed')
        : [],
    [assets, effectiveSelectedLoc],
  )
  const inspectorStock = useMemo(
    () =>
      effectiveSelectedLoc
        ? inventory.filter((i) => i.locationId === effectiveSelectedLoc.id)
        : [],
    [effectiveSelectedLoc, inventory],
  )

  async function handleAddLocation(event: FormEvent) {
    event.preventDefault()
    if (!canEdit) return
    setBusy(true)
    setError('')
    try {
      const created = await createLocation(user, {
        name: locName,
        building: locBuilding,
        room: locRoom,
        departmentId: user.isAdmin ? locDeptId || user.departmentId : user.departmentId,
      })
      setLocName('')
      setLocBuilding('')
      setLocRoom('')
      setSelectedLocId(created.id)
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
        eyebrow="EQUIPMENT LOCATOR & FACILITIES"
        title="Locations & Units"
        description="Locate where equipment is physically stationed by building and room, run physical cycle-count audits, and manage categories."
      />

      {error && <div className="error-banner">{error}</div>}

      <div className="locator-split">
        <section className="panel admin-card">
          <div className="panel-heading">
            <div>
              <h3>Rooms & storage directory</h3>
              <p>Select a lab or storage room to inspect equipment inside</p>
            </div>
            <span className="result-count">{filteredLocations.length} rooms</span>
          </div>

          <div className="search-field" style={{ width: '100%', marginTop: '12px' }}>
            <Search size={15} />
            <input
              value={roomSearch}
              onChange={(e) => setRoomSearch(e.target.value)}
              placeholder="Find building, lab, or room #"
            />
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
          <div className="admin-list" style={{ maxHeight: '360px' }}>
            {filteredLocations.map((loc) => {
              const roomAssetCount = assets.filter((a) => a.locationId === loc.id && a.status !== 'disposed').length
              const roomStockCount = inventory.filter((i) => i.locationId === loc.id).length
              const deptCode = departments.find((d) => d.id === loc.departmentId)?.code ?? ''
              const isSelected = effectiveSelectedLoc?.id === loc.id
              return (
                <div
                  className={`admin-list-row clickable-row ${isSelected ? 'locator-row-active' : ''}`}
                  key={loc.id}
                  onClick={() => setSelectedLocId(loc.id)}
                >
                  <span className="admin-list-row-main">
                    <MapPin size={15} />
                    <span>
                      <b>{loc.name}</b>{' '}
                      <small className="tabular-nums">
                        {[
                          loc.building,
                          loc.room ? `Room ${loc.room}` : '',
                          deptCode,
                          `${roomAssetCount} assets`,
                          `${roomStockCount} SKUs`,
                        ]
                          .filter(Boolean)
                          .join(' · ')}
                      </small>
                    </span>
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className="button button-subtle button-small"
                      onClick={(e) => {
                        e.stopPropagation()
                        setAuditingLocation(loc)
                      }}
                    >
                      <ClipboardCheck size={13} /> Audit
                    </button>
                  )}
                </div>
              )
            })}
            {!filteredLocations.length && <EmptyState text="No locations match your search." />}
          </div>
        </section>

        <section className="panel locator-inspector">
          {effectiveSelectedLoc ? (
            <>
              <div className="panel-heading">
                <div>
                  <div className="eyebrow">ROOM EQUIPMENT INSPECTOR</div>
                  <h3 style={{ marginTop: '4px' }}>{effectiveSelectedLoc.name}</h3>
                  <p>
                    {[
                      effectiveSelectedLoc.building,
                      effectiveSelectedLoc.room ? `Room ${effectiveSelectedLoc.room}` : '',
                    ]
                      .filter(Boolean)
                      .join(' · ') || 'Department facility'}
                  </p>
                </div>
                {canEdit && (
                  <button
                    type="button"
                    className="button button-primary button-small"
                    onClick={() => setAuditingLocation(effectiveSelectedLoc)}
                  >
                    <ClipboardCheck size={14} /> Verify room cycle count
                  </button>
                )}
              </div>

              <div className="detail-history-title" style={{ marginTop: '14px' }}>
                Stationed equipment ({inspectorAssets.length})
              </div>
              <div className="admin-list" style={{ maxHeight: '230px' }}>
                {inspectorAssets.map((asset) => (
                  <div
                    key={asset.id}
                    className="admin-list-row clickable-row"
                    onClick={() => onInspectAsset(asset)}
                  >
                    <span className="admin-list-row-main">
                      <Tag size={14} />
                      <span>
                        <b>{asset.name}</b>{' '}
                        <small className="mono">
                          {asset.assetTag}
                          {asset.assignedToName ? ` · Held by ${asset.assignedToName}` : ''}
                        </small>
                      </span>
                    </span>
                    <StatusPill value={asset.status} />
                  </div>
                ))}
                {!inspectorAssets.length && (
                  <EmptyState text="No equipment stationed in this room yet." />
                )}
              </div>

              <div className="detail-history-title" style={{ marginTop: '14px' }}>
                Consumable stock in room ({inspectorStock.length})
              </div>
              <div className="admin-list" style={{ maxHeight: '140px' }}>
                {inspectorStock.map((item) => (
                  <div key={item.id} className="admin-list-row">
                    <span className="admin-list-row-main">
                      <Boxes size={14} />
                      <span>
                        <b>{item.name}</b> <small className="mono">{item.sku}</small>
                      </span>
                    </span>
                    <span className={`tabular-nums ${item.isLowStock ? 'stock-low' : 'stock-ok'}`}>
                      {item.quantity} {item.unit}
                    </span>
                  </div>
                ))}
                {!inspectorStock.length && (
                  <p className="muted" style={{ fontSize: '12px', margin: '6px 0' }}>
                    No consumable stock stored in this room.
                  </p>
                )}
              </div>
            </>
          ) : (
            <EmptyState text="Select a room on the left to inspect stationed equipment." />
          )}
        </section>
      </div>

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

      {auditingLocation && (
        <RoomAuditModal
          location={auditingLocation}
          assets={assets}
          user={user}
          onClose={() => setAuditingLocation(null)}
        />
      )}
    </>
  )
}

function AdminPage({
  user,
  departments,
  users,
  seeding,
  scrapeSummary,
  onSeed,
  onSignOut,
  onRefresh,
}: {
  user: User
  departments: Department[]
  users: DirectoryUser[]
  seeding: boolean
  scrapeSummary: OnlineScrapeSummary | null
  onSeed: () => Promise<void>
  onSignOut: () => Promise<void>
  onRefresh: () => void
}) {
  const [departmentName, setDepartmentName] = useState('')
  const [departmentCode, setDepartmentCode] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  if (!user.isAdmin) {
    return (
      <>
        <PageHeading
          eyebrow="ADMINISTRATION"
          title="Admin panel"
          description="Department administration, role assignment, and member access control."
        />
        <section className="panel" style={{ padding: '24px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '8px' }}>
            <ShieldCheck size={18} style={{ color: '#7664dd' }} />
            <h3 style={{ margin: 0, fontSize: '14px', color: '#2e2d3e' }}>Restricted to designated administrator</h3>
          </div>
          <p className="muted" style={{ fontSize: '12px', margin: '0 0 14px' }}>
            You are signed in as <b>{user.email || user.fullName}</b> ({roleLabels[user.role] ?? user.role}). Only{' '}
            <b>{ADMIN_EMAIL}</b> has access to the Admin panel.
          </p>
          <button
            type="button"
            className="button button-subtle"
            onClick={() => void onSignOut()}
          >
            <LogOut size={15} /> Sign out to use Admin Login
          </button>
        </section>
      </>
    )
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
          <button
            type="button"
            className="button button-subtle"
            disabled={seeding}
            onClick={() => void onSeed()}
          >
            <Database size={15} /> {seeding ? 'Scraping online LASU assets…' : 'Sync online LASU assets'}
          </button>
        }
      />

      {scrapeSummary && (
        <div className="bootstrap-banner">
          <div>
            <h3>Online university catalog synced ({scrapeSummary.universityName})</h3>
            <p>
              Campuses: {scrapeSummary.campuses.join(' · ')} — Added {scrapeSummary.createdDepartmentsCount} departments,{' '}
              {scrapeSummary.createdLocationsCount} locations, {scrapeSummary.createdAssetsCount} assets, and{' '}
              {scrapeSummary.createdInventoryCount} inventory SKUs ({scrapeSummary.liveSourcesReached}/{scrapeSummary.liveSourcesAttempted} live web sources reached).
            </p>
          </div>
        </div>
      )}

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
                    {account.role === 'super_admin' && <option value="super_admin">Super administrator</option>}
                    <option value="departmental_admin">Department administrator</option>
                    <option value="inventory_officer">Inventory officer</option>
                    <option value="staff_member">Staff member</option>
                    <option value="student">Student</option>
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
  const [eventGroup, setEventGroup] = useState<'all' | 'custody' | 'relocation' | 'incidents' | 'stock' | 'requests'>('all')

  const shown = useMemo(() => {
    return rows.filter((r) => {
      if (eventGroup === 'custody' && !['asset.checked_out', 'asset.returned'].includes(r.action)) return false
      if (eventGroup === 'relocation' && r.action !== 'asset.relocated') return false
      if (
        eventGroup === 'incidents' &&
        !['asset.flagged_missing', 'asset.flagged_damaged', 'asset.maintenance_started', 'asset.serviced', 'asset.disposed', 'asset.recovered', 'asset.discrepancy'].includes(r.action)
      ) {
        return false
      }
      if (eventGroup === 'stock' && r.entityType !== 'inventory_item') return false
      if (eventGroup === 'requests' && r.entityType !== 'request' && r.action !== 'asset.verified') return false

      if (search.trim()) {
        const q = search.toLowerCase()
        const match =
          r.details.toLowerCase().includes(q) ||
          r.actorName.toLowerCase().includes(q) ||
          r.entityType.toLowerCase().includes(q) ||
          r.action.toLowerCase().includes(q)
        if (!match) return false
      }
      return true
    })
  }, [eventGroup, rows, search])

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
        eyebrow="ACCOUNTABILITY AUDIT TRAIL"
        title="Activity log"
        description="Immutable, actor-stamped history of custody transfers, room relocations, damage/missing incidents, stock reconciliations, and approvals."
        action={
          <button className="button button-subtle" onClick={exportActivityCsv} disabled={!shown.length}>
            <ArrowDownRight size={16} /> Export audit CSV
          </button>
        }
      />

      <div className="toolbar">
        <div className="toolbar-left">
          <div className="search-field">
            <Search size={16} />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filter audit events by actor, tag, or details"
            />
          </div>
          <div className="segmented" role="tablist" aria-label="Audit event category">
            {[
              { id: 'all', label: 'All events' },
              { id: 'custody', label: 'Custody' },
              { id: 'relocation', label: 'Relocations' },
              { id: 'incidents', label: 'Damage & Missing' },
              { id: 'stock', label: 'Stock & Audits' },
              { id: 'requests', label: 'Approvals' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                className={eventGroup === tab.id ? 'seg-active' : ''}
                onClick={() => setEventGroup(tab.id as typeof eventGroup)}
              >
                {tab.label}
              </button>
            ))}
          </div>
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
        supplier: values.supplier || '',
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
          <Field label="Supplier / vendor (optional)">
            <input {...register('supplier')} placeholder="e.g. Campus Central Stores" />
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
  const [direction, setDirection] = useState<'restock' | 'issue'>('restock')
  const [amount, setAmount] = useState('1')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    const numeric = Math.abs(Math.trunc(Number(amount)))
    if (!numeric || Number.isNaN(numeric)) {
      setError('Enter a valid quantity of 1 or more.')
      return
    }
    const delta = direction === 'restock' ? numeric : -numeric
    setBusy(true)
    try {
      await adjustInventoryStock(user, item, delta, reason)
      onSaved()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Adjustment failed.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal title="Restock or issue supplies" onClose={onClose}>
      <form className="modal-form" onSubmit={submit}>
        <p className="muted modal-intro">
          {item.name} · current balance{' '}
          <b className="tabular-nums">
            {item.quantity} {item.unit}
          </b>
          {item.supplier ? ` · Supplier: ${item.supplier}` : ''}
        </p>
        <div className="segmented" role="tablist" aria-label="Stock movement type">
          <button
            type="button"
            className={direction === 'restock' ? 'seg-active' : ''}
            onClick={() => setDirection('restock')}
          >
            Restock (+)
          </button>
          <button
            type="button"
            className={direction === 'issue' ? 'seg-active' : ''}
            onClick={() => setDirection('issue')}
          >
            Issue / Consume (-)
          </button>
        </div>
        <Field label={direction === 'restock' ? `Quantity received (${item.unit})` : `Quantity issued (${item.unit})`}>
          <input
            type="number"
            min="1"
            max={direction === 'issue' ? Math.max(1, item.quantity) : undefined}
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </Field>
        <Field label="Reason / reference">
          <input
            required
            minLength={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            placeholder={
              direction === 'restock'
                ? 'e.g. Received PO #204 from vendor'
                : 'e.g. Issued to Systems Lab for midterm setup'
            }
          />
        </Field>
        {error && <div className="form-error">{error}</div>}
        <div className="modal-actions">
          <button type="button" className="button button-subtle" onClick={onClose}>
            Cancel
          </button>
          <button className="button button-primary" disabled={busy}>
            {busy ? 'Saving…' : direction === 'restock' ? 'Record restock' : 'Record stock issue'}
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
  initialKind = 'asset',
  initialSubjectId = '',
  onClose,
  onSaved,
}: {
  user: User
  assets: Asset[]
  items: InventoryItem[]
  initialKind?: 'asset' | 'inventory' | 'maintenance' | 'return'
  initialSubjectId?: string
  onClose: () => void
  onSaved: () => void
}) {
  const [kind, setKind] = useState<'asset' | 'inventory' | 'maintenance' | 'return'>(initialKind)
  const [subjectId, setSubjectId] = useState(initialSubjectId)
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

function ProfileSecurityModal({
  user,
  onClose,
  onRefreshUser,
  onSignOut,
}: {
  user: User
  onClose: () => void
  onRefreshUser: () => void
  onSignOut: () => Promise<void>
}) {
  const [busyRefresh, setBusyRefresh] = useState(false)
  const [busyReset, setBusyReset] = useState(false)
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')

  const fbUser = auth.currentUser
  const isVerified = Boolean(fbUser?.emailVerified || user.isAdmin)
  const providers = fbUser?.providerData.map((p) => p.providerId) ?? []
  const hasPasswordProvider = providers.includes('password')

  async function handleRefreshSession() {
    setBusyRefresh(true)
    setNotice('')
    setError('')
    try {
      if (auth.currentUser) {
        await auth.currentUser.reload()
      }
      onRefreshUser()
      setNotice('Session and department profile refreshed.')
    } catch {
      setError('Could not refresh your active session. Please try again.')
    } finally {
      setBusyRefresh(false)
    }
  }

  async function handleSendPasswordReset() {
    if (!user.email) return
    setBusyReset(true)
    setNotice('')
    setError('')
    try {
      await sendPasswordResetEmail(auth, user.email)
      setNotice(`Password reset link sent to ${user.email}.`)
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Could not send password reset email right now.',
      )
    } finally {
      setBusyReset(false)
    }
  }

  return (
    <Modal title="Account & Security" onClose={onClose}>
      <div className="modal-form">
        <div className="security-summary-card">
          <div className="security-summary-top">
            <div className="avatar">
              {user.fullName
                .split(' ')
                .map((part) => part[0])
                .slice(0, 2)
                .join('')
                .toUpperCase()}
            </div>
            <div className="security-summary-copy">
              <b>{user.fullName}</b>
              <span>{user.email}</span>
            </div>
            <span className={`stock-label ${isVerified ? 'stock-ok' : 'stock-low'}`}>
              {isVerified ? 'Verified' : 'Unverified'}
            </span>
          </div>
          <div className="security-grid">
            <div>
              <span>Role</span>
              <b>{roleLabels[user.role] ?? user.role}</b>
            </div>
            <div>
              <span>Department / Unit</span>
              <b>{user.departmentName || 'University-wide access'}</b>
            </div>
            <div>
              <span>Sign-in Method</span>
              <b>
                {providers.includes('google.com') && hasPasswordProvider
                  ? 'Email & Google'
                  : providers.includes('google.com')
                    ? 'Google Account'
                    : 'Email & Password'}
              </b>
            </div>
            <div>
              <span>Status</span>
              <b>{user.isActive ? 'Active' : 'Suspended'}</b>
            </div>
          </div>
        </div>

        {notice && <div className="success-banner">{notice}</div>}
        {error && <div className="form-error">{error}</div>}

        <div className="modal-actions" style={{ justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '8px' }}>
            <button
              type="button"
              className="button button-subtle"
              disabled={busyRefresh}
              onClick={() => void handleRefreshSession()}
            >
              <RefreshCw size={15} /> {busyRefresh ? 'Refreshing…' : 'Refresh session'}
            </button>
            {(hasPasswordProvider || user.isAdmin) && (
              <button
                type="button"
                className="button button-subtle"
                disabled={busyReset}
                onClick={() => void handleSendPasswordReset()}
              >
                <Lock size={15} /> {busyReset ? 'Sending…' : 'Send password reset'}
              </button>
            )}
          </div>
          <button
            type="button"
            className="button button-primary"
            onClick={() => {
              onClose()
              void onSignOut()
            }}
          >
            <LogOut size={15} /> Sign out
          </button>
        </div>
      </div>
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
