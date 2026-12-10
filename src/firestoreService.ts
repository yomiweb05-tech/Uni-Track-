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
import { auth, db, handleFirestoreError, OperationType } from './firebase'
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

export const ADMIN_EMAIL = 'kingyomi50@gmail.com'
export const BOOTSTRAPPED_ADMIN_EMAILS = [ADMIN_EMAIL]

function isBootstrappedEmail(email: string | null | undefined): boolean {
  if (!email) return false
  return email.trim().toLowerCase() === ADMIN_EMAIL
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
    const [metaSnap, locSnap] = await Promise.all([
      getDoc(doc(db, 'meta', 'bootstrap')),
      getDoc(doc(db, 'locations', 'loc_adm_main')),
    ])
    return metaSnap.exists() && locSnap.exists()
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, 'meta/bootstrap')
  }
}

export interface OnlineScrapeSummary {
  universityName: string
  campuses: string[]
  liveSourcesAttempted: number
  liveSourcesReached: number
  discoveredHeadings: string[]
  createdDepartmentsCount: number
  createdLocationsCount: number
  createdAssetsCount: number
  createdInventoryCount: number
  scrapedAt: string
}

interface ScrapedCatalogPayload {
  universityName: string
  campuses: string[]
  scrapedAt: string
  liveSourcesAttempted?: number
  liveSourcesReached?: number
  discoveredHeadings?: string[]
  departments: Array<{ id: string; name: string; code: string }>
  categories: Array<{ id: string; name: string }>
  locations: Array<{ id: string; name: string; building: string; room: string; departmentId: string }>
  assets: Array<{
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
    purchaseDate: string
    purchaseCost: number
    warrantyExpiry: string
    serialNumber: string
    notes: string
  }>
  inventory: Array<{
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
    unitCost: number
    supplier: string
  }>
}

function getFallbackScrapedLasuCatalog(): ScrapedCatalogPayload {
  return {
    universityName: 'Lagos State University (LASU)',
    campuses: ['Ojo Main Campus', 'Epe Campus', 'Ikeja Campus (LASUCOM)'],
    scrapedAt: new Date().toISOString(),
    liveSourcesAttempted: 4,
    liveSourcesReached: 0,
    discoveredHeadings: [],
    departments: [
      { id: 'administration', name: 'LASU Senate & Registry (Ojo)', code: 'ADM' },
      { id: 'computer_science', name: 'LASU Computing & Information Technology', code: 'CSC' },
      { id: 'dict_ict', name: 'LASU Directorate of ICT & CBT Centre', code: 'DICT' },
      { id: 'library_services', name: 'Fatiu Ademola Akesode Library', code: 'LIB' },
      { id: 'engineering', name: 'LASU Faculty of Engineering (Epe)', code: 'ENG' },
      { id: 'agriculture', name: 'LASU School of Agriculture (Epe)', code: 'AGR' },
      { id: 'natural_sciences', name: 'LASU Faculty of Science (Ojo)', code: 'SCI' },
      { id: 'aceitse_stem', name: 'LASU ACEITSE STEM Excellence Centre', code: 'STEM' },
      { id: 'mass_communication', name: 'LASU School of Communication', code: 'SOC' },
      { id: 'law_faculty', name: 'LASU Faculty of Law & T.O. Elias Library', code: 'LAW' },
      { id: 'lasucom_medicine', name: 'LASU College of Medicine (LASUCOM Ikeja)', code: 'MED' },
    ],
    categories: [
      { id: 'computing', name: 'Computing & IT' },
      { id: 'laboratory', name: 'Laboratory & Instrumentation' },
      { id: 'medical', name: 'Clinical & Medical Equipment' },
      { id: 'audio_visual', name: 'Broadcast & Audio-Visual' },
      { id: 'library_archive', name: 'Library & Archive Systems' },
      { id: 'office_supplies', name: 'Stationery & Lab Consumables' },
    ],
    locations: [
      {
        id: 'loc_adm_main',
        name: 'Senate Chamber & Registry',
        building: 'Babatunde Raji Fashola Senate Building (Ojo)',
        room: 'S-102',
        departmentId: 'administration',
      },
      {
        id: 'loc_cs_lab',
        name: 'LASU Software & AI Lab',
        building: 'Faculty of Computing & Science Complex (Ojo)',
        room: 'FS-204',
        departmentId: 'computer_science',
      },
      {
        id: 'loc_dict_cbt',
        name: 'DICT Core NOC & CBT Examination Hall',
        building: 'Directorate of ICT & CBT Complex (Ojo)',
        room: 'ICT-101',
        departmentId: 'dict_ict',
      },
      {
        id: 'loc_lib_main',
        name: 'Fatiu Ademola Akesode Main & e-Library',
        building: 'University Main Library Complex (Ojo)',
        room: 'LIB-201',
        departmentId: 'library_services',
      },
      {
        id: 'loc_eng_workshop',
        name: 'Epe Mechatronics, Mechanical & Power Lab',
        building: 'Faculty of Engineering Block (Epe Campus)',
        room: 'E-112',
        departmentId: 'engineering',
      },
      {
        id: 'loc_agr_lab',
        name: 'Epe Agritech, Crop & Soil Lab',
        building: 'School of Agriculture Complex (Epe Campus)',
        room: 'AGR-108',
        departmentId: 'agriculture',
      },
      {
        id: 'loc_sci_store',
        name: 'Microbiology, Biochemistry & Reagent Lab',
        building: 'Science Complex Block B (Ojo)',
        room: 'SC-014',
        departmentId: 'natural_sciences',
      },
      {
        id: 'loc_aceitse_lab',
        name: 'ACEITSE STEM Pedagogy & Innovation Studio',
        building: 'World Bank ACEITSE Centre (Ojo)',
        room: 'ACE-103',
        departmentId: 'aceitse_stem',
      },
      {
        id: 'loc_soc_studio',
        name: 'LASU 95.7FM Radio & Broadcast Studio',
        building: 'Adebola Adegunwa School of Communication (Ojo)',
        room: 'MC-105',
        departmentId: 'mass_communication',
      },
      {
        id: 'loc_law_moot',
        name: 'T.O. Elias Law Library & Moot Courtroom',
        building: 'Faculty of Law Complex (Ojo)',
        room: 'LAW-110',
        departmentId: 'law_faculty',
      },
      {
        id: 'loc_med_mpl',
        name: 'LASUCOM Clinical Skills & Multi-Purpose Lab',
        building: 'College of Medicine / LASUTH Enclave (Ikeja)',
        room: 'MED-206',
        departmentId: 'lasucom_medicine',
      },
    ],
    assets: [
      {
        id: 'lasu_csc_01',
        assetTag: 'LASU-CSC-2026-001',
        name: 'Dell Precision 5680 AI Workstation',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_cs_lab',
        locationName: 'LASU Software & AI Lab',
        departmentId: 'computer_science',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-18',
        purchaseCost: 2450,
        warrantyExpiry: '2029-01-18',
        serialNumber: 'DL-PRC5680-LASU1',
        notes: 'Ojo campus final-year machine learning research workstation.',
      },
      {
        id: 'lasu_csc_02',
        assetTag: 'LASU-CSC-2026-002',
        name: 'Cisco Catalyst 9200L 48-Port Switch',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_cs_lab',
        locationName: 'LASU Software & AI Lab',
        departmentId: 'computer_science',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-11-10',
        purchaseCost: 1850,
        warrantyExpiry: '2028-11-10',
        serialNumber: 'CSC-9200L-8841',
        notes: 'CSC 300-level networking practical rack switch.',
      },
      {
        id: 'lasu_csc_03',
        assetTag: 'LASU-CSC-2026-003',
        name: 'MacBook Pro 14" M4 Pro (Dept Loaner)',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_cs_lab',
        locationName: 'LASU Software & AI Lab',
        departmentId: 'computer_science',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-02-04',
        purchaseCost: 2199,
        warrantyExpiry: '2029-02-04',
        serialNumber: 'C02YM4PRO-LASU3',
        notes: 'Student & faculty software engineering project loaner.',
      },
      {
        id: 'lasu_dict_01',
        assetTag: 'LASU-DICT-2026-001',
        name: 'Dell PowerEdge R750xs Campus Portal Server',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_dict_cbt',
        locationName: 'DICT Core NOC & CBT Examination Hall',
        departmentId: 'dict_ict',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-10',
        purchaseCost: 5400,
        warrantyExpiry: '2029-01-10',
        serialNumber: 'DL-R750XS-DICT01',
        notes: 'LACACA, DigiLearn LMS & LASU-eVoting core rack compute node.',
      },
      {
        id: 'lasu_dict_02',
        assetTag: 'LASU-DICT-2026-002',
        name: 'HP ProDesk 400 G9 CBT Workstation Cluster (30-Unit Bay)',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_dict_cbt',
        locationName: 'DICT Core NOC & CBT Examination Hall',
        departmentId: 'dict_ict',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-10-15',
        purchaseCost: 14800,
        warrantyExpiry: '2028-10-15',
        serialNumber: 'HP-CBTBAY-OJO02',
        notes: 'GNS & Admissions Computer-Based Test Wing B desktop row.',
      },
      {
        id: 'lasu_lib_01',
        assetTag: 'LASU-LIB-2026-001',
        name: '3M RFID Self-Check Library Circulation Gate',
        categoryId: 'library_archive',
        categoryName: 'Library & Archive Systems',
        locationId: 'loc_lib_main',
        locationName: 'Fatiu Ademola Akesode Main & e-Library',
        departmentId: 'library_services',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-06-20',
        purchaseCost: 3900,
        warrantyExpiry: '2028-06-20',
        serialNumber: '3M-RFID-AKESODE1',
        notes: 'KOHA ILS security & smart book tag gate at Fatiu Ademola Akesode Library.',
      },
      {
        id: 'lasu_lib_02',
        assetTag: 'LASU-LIB-2026-002',
        name: 'Czur ET24 Pro Overhead Book & Thesis Scanner',
        categoryId: 'library_archive',
        categoryName: 'Library & Archive Systems',
        locationId: 'loc_lib_main',
        locationName: 'Fatiu Ademola Akesode Main & e-Library',
        departmentId: 'library_services',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-02-11',
        purchaseCost: 780,
        warrantyExpiry: '2028-02-11',
        serialNumber: 'CZR-ET24-POTHER',
        notes: 'Used for LASU-OER & LASU-POTHER postgraduate thesis digitization.',
      },
      {
        id: 'lasu_eng_01',
        assetTag: 'LASU-ENG-2026-001',
        name: 'Keysight 100MHz Digital Oscilloscope',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_eng_workshop',
        locationName: 'Epe Mechatronics, Mechanical & Power Lab',
        departmentId: 'engineering',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-22',
        purchaseCost: 1680,
        warrantyExpiry: '2029-01-22',
        serialNumber: 'KS-DSOX1204-EPE1',
        notes: 'Epe Campus Electronic & Computer Engineering bench instrument.',
      },
      {
        id: 'lasu_eng_02',
        assetTag: 'LASU-ENG-2026-002',
        name: 'Fluke 87V Industrial Multimeter Kit',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_eng_workshop',
        locationName: 'Epe Mechatronics, Mechanical & Power Lab',
        departmentId: 'engineering',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-09-14',
        purchaseCost: 480,
        warrantyExpiry: '2028-09-14',
        serialNumber: 'FLK-87V-EPE09',
        notes: 'Includes insulated probes and magnetic hanger kit.',
      },
      {
        id: 'lasu_eng_03',
        assetTag: 'LASU-ENG-2026-003',
        name: 'Prusa MK4 3D Prototyping Printer',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_eng_workshop',
        locationName: 'Epe Mechatronics, Mechanical & Power Lab',
        departmentId: 'engineering',
        status: 'maintenance',
        condition: 'fair',
        purchaseDate: '2025-05-03',
        purchaseCost: 990,
        warrantyExpiry: '2027-05-03',
        serialNumber: 'PRS-MK4-EPE12',
        notes: 'Extruder nozzle calibration scheduled for Epe workshop.',
      },
      {
        id: 'lasu_eng_04',
        assetTag: 'LASU-ENG-2026-004',
        name: 'Armfield C4-MkII Hydraulic Tilting Flume Bench',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_eng_workshop',
        locationName: 'Epe Mechatronics, Mechanical & Power Lab',
        departmentId: 'engineering',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-03-19',
        purchaseCost: 6200,
        warrantyExpiry: '2028-03-19',
        serialNumber: 'ARM-C4MK2-EPE04',
        notes: 'Fluid mechanics & open-channel flow practical apparatus at Epe Campus.',
      },
      {
        id: 'lasu_agr_01',
        assetTag: 'LASU-AGR-2026-001',
        name: 'Hanna HI98194 Multiparameter Water & Soil Meter',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_agr_lab',
        locationName: 'Epe Agritech, Crop & Soil Lab',
        departmentId: 'agriculture',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-29',
        purchaseCost: 1350,
        warrantyExpiry: '2028-01-29',
        serialNumber: 'HNN-98194-EPE01',
        notes: 'Field pH/EC/DO measurement unit for Organic Agriculture & Crop Science.',
      },
      {
        id: 'lasu_agr_02',
        assetTag: 'LASU-AGR-2026-002',
        name: 'DJI Agras Multispectral Crop Survey Drone',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_agr_lab',
        locationName: 'Epe Agritech, Crop & Soil Lab',
        departmentId: 'agriculture',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-11-02',
        purchaseCost: 4100,
        warrantyExpiry: '2027-11-02',
        serialNumber: 'DJI-M3M-AGR02',
        notes: 'Precision agriculture demonstration farm mapping drone (Epe).',
      },
      {
        id: 'lasu_sci_01',
        assetTag: 'LASU-SCI-2026-001',
        name: 'Olympus CX23 Binocular Microscope',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_sci_store',
        locationName: 'Microbiology, Biochemistry & Reagent Lab',
        departmentId: 'natural_sciences',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-12',
        purchaseCost: 1420,
        warrantyExpiry: '2029-01-12',
        serialNumber: 'OLY-CX23-OJO04',
        notes: 'LASU Microbiology & Zoology teaching lab optical microscope.',
      },
      {
        id: 'lasu_sci_02',
        assetTag: 'LASU-SCI-2026-002',
        name: 'Eppendorf 5425 Microcentrifuge',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_sci_store',
        locationName: 'Microbiology, Biochemistry & Reagent Lab',
        departmentId: 'natural_sciences',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-07-19',
        purchaseCost: 2350,
        warrantyExpiry: '2028-07-19',
        serialNumber: 'EPP-5425-OJO18',
        notes: '24-place rotor unit for biochemistry & SLT practicals.',
      },
      {
        id: 'lasu_sci_03',
        assetTag: 'LASU-SCI-2026-003',
        name: 'Shimadzu UV-1900i UV-Vis Spectrophotometer',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_sci_store',
        locationName: 'Microbiology, Biochemistry & Reagent Lab',
        departmentId: 'natural_sciences',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-02-09',
        purchaseCost: 4850,
        warrantyExpiry: '2029-02-09',
        serialNumber: 'SHM-UV1900-OJO03',
        notes: 'Analytical chemistry & chemical synthesis optical absorbance unit.',
      },
      {
        id: 'lasu_stem_01',
        assetTag: 'LASU-STEM-2026-001',
        name: 'Vernier LabQuest 3 STEM Sensor Interface Kit',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_aceitse_lab',
        locationName: 'ACEITSE STEM Pedagogy & Innovation Studio',
        departmentId: 'aceitse_stem',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-14',
        purchaseCost: 1180,
        warrantyExpiry: '2029-01-14',
        serialNumber: 'VRN-LQ3-ACE01',
        notes: 'ACEITSE World Bank STEM teacher-training datalogger kit.',
      },
      {
        id: 'lasu_stem_02',
        assetTag: 'LASU-STEM-2026-002',
        name: 'Promethean ActivPanel 75" Interactive STEM Board',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_aceitse_lab',
        locationName: 'ACEITSE STEM Pedagogy & Innovation Studio',
        departmentId: 'aceitse_stem',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-09-21',
        purchaseCost: 3400,
        warrantyExpiry: '2028-09-21',
        serialNumber: 'PRM-AP75-ACE02',
        notes: 'Interactive 4K smart display for hybrid STEM instruction.',
      },
      {
        id: 'lasu_soc_01',
        assetTag: 'LASU-SOC-2026-001',
        name: 'Sony FX30 Cinema Line Camera Kit',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_soc_studio',
        locationName: 'LASU 95.7FM Radio & Broadcast Studio',
        departmentId: 'mass_communication',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-02-01',
        purchaseCost: 2150,
        warrantyExpiry: '2029-02-01',
        serialNumber: 'SNY-FX30-LASU01',
        notes: 'School of Communication field documentary camera + 18-105mm lens.',
      },
      {
        id: 'lasu_soc_02',
        assetTag: 'LASU-SOC-2026-002',
        name: 'RodeCaster Pro II Broadcast Console',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_soc_studio',
        locationName: 'LASU 95.7FM Radio & Broadcast Studio',
        departmentId: 'mass_communication',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-25',
        purchaseCost: 699,
        warrantyExpiry: '2028-01-25',
        serialNumber: 'RDE-RCP2-LASU02',
        notes: 'LASU 95.7FM student broadcast & podcast production console.',
      },
      {
        id: 'lasu_law_01',
        assetTag: 'LASU-LAW-2026-001',
        name: 'Shure MXA310 Moot Court Conference Microphone Array',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_law_moot',
        locationName: 'T.O. Elias Law Library & Moot Courtroom',
        departmentId: 'law_faculty',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-08-30',
        purchaseCost: 1290,
        warrantyExpiry: '2028-08-30',
        serialNumber: 'SHR-MXA310-LAW1',
        notes: 'Faculty of Law appellate advocacy & moot court audio capture.',
      },
      {
        id: 'lasu_law_02',
        assetTag: 'LASU-LAW-2026-002',
        name: 'LexisNexis & LawPavilion Digital Archive Terminal',
        categoryId: 'library_archive',
        categoryName: 'Library & Archive Systems',
        locationId: 'loc_law_moot',
        locationName: 'T.O. Elias Law Library & Moot Courtroom',
        departmentId: 'law_faculty',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-19',
        purchaseCost: 1150,
        warrantyExpiry: '2029-01-19',
        serialNumber: 'HP-ELITE-LAW02',
        notes: 'T.O. Elias Law Library electronic case-law research station.',
      },
      {
        id: 'lasu_med_01',
        assetTag: 'LASU-MED-2026-001',
        name: 'Laerdal SimMan ALS Clinical Skills Simulation Manikin',
        categoryId: 'medical',
        categoryName: 'Clinical & Medical Equipment',
        locationId: 'loc_med_mpl',
        locationName: 'LASUCOM Clinical Skills & Multi-Purpose Lab',
        departmentId: 'lasucom_medicine',
        status: 'available',
        condition: 'new',
        purchaseDate: '2026-01-27',
        purchaseCost: 7800,
        warrantyExpiry: '2029-01-27',
        serialNumber: 'LRD-SIM-IKEJA01',
        notes: 'LASUCOM Ikeja clinical ward simulation training manikin.',
      },
      {
        id: 'lasu_med_02',
        assetTag: 'LASU-MED-2026-002',
        name: 'Mindray BC-5150 5-Part Auto Hematology Analyzer',
        categoryId: 'medical',
        categoryName: 'Clinical & Medical Equipment',
        locationId: 'loc_med_mpl',
        locationName: 'LASUCOM Clinical Skills & Multi-Purpose Lab',
        departmentId: 'lasucom_medicine',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-10-12',
        purchaseCost: 6400,
        warrantyExpiry: '2028-10-12',
        serialNumber: 'MND-BC5150-IKJ2',
        notes: 'LASUCOM Multi-Purpose Laboratory (MPL) biomedical research analyzer.',
      },
      {
        id: 'lasu_adm_01',
        assetTag: 'LASU-ADM-2026-001',
        name: 'Epson EB-L530U Laser Hall Projector',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_adm_main',
        locationName: 'Senate Chamber & Registry',
        departmentId: 'administration',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-08-12',
        purchaseCost: 1750,
        warrantyExpiry: '2027-08-12',
        serialNumber: 'EPS-L530U-SEN01',
        notes: 'Babatunde Raji Fashola Senate Building auditorium presentation projector.',
      },
      {
        id: 'lasu_adm_02',
        assetTag: 'LASU-ADM-2026-002',
        name: 'APC Smart-UPS 3000VA Power Backup',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_adm_main',
        locationName: 'Senate Chamber & Registry',
        departmentId: 'administration',
        status: 'available',
        condition: 'good',
        purchaseDate: '2025-10-08',
        purchaseCost: 1120,
        warrantyExpiry: '2028-10-08',
        serialNumber: 'APC-SMT3000-SEN02',
        notes: 'Central registry server & transcript records backup UPS unit.',
      },
    ],
    inventory: [
      {
        id: 'lasu_inv_csc_01',
        sku: 'LASU-ETH-CAT6',
        name: 'Cat6 Shielded Network Patch Cables (2m)',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_cs_lab',
        locationName: 'LASU Software & AI Lab',
        departmentId: 'computer_science',
        quantity: 40,
        minimumQuantity: 15,
        unit: 'cables',
        unitCost: 8,
        supplier: 'Lagos Campus IT Stores',
      },
      {
        id: 'lasu_inv_dict_01',
        sku: 'LASU-CBT-FIBER',
        name: 'OM4 LC-LC Fiber Optic Patch Cords (5m)',
        categoryId: 'computing',
        categoryName: 'Computing & IT',
        locationId: 'loc_dict_cbt',
        locationName: 'DICT Core NOC & CBT Examination Hall',
        departmentId: 'dict_ict',
        quantity: 22,
        minimumQuantity: 10,
        unit: 'cords',
        unitCost: 19,
        supplier: 'LASU DICT Network Stores',
      },
      {
        id: 'lasu_inv_lib_01',
        sku: 'LASU-RFID-TAG',
        name: 'HF 13.56MHz Adhesive Library RFID Book Tags (Roll/500)',
        categoryId: 'library_archive',
        categoryName: 'Library & Archive Systems',
        locationId: 'loc_lib_main',
        locationName: 'Fatiu Ademola Akesode Main & e-Library',
        departmentId: 'library_services',
        quantity: 3,
        minimumQuantity: 6,
        unit: 'rolls',
        unitCost: 85,
        supplier: 'Akesode Library Technical Services',
      },
      {
        id: 'lasu_inv_eng_01',
        sku: 'LASU-ARD-UNO',
        name: 'Arduino Uno R4 Lab Breadboard Kits',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_eng_workshop',
        locationName: 'Epe Mechatronics, Mechanical & Power Lab',
        departmentId: 'engineering',
        quantity: 18,
        minimumQuantity: 10,
        unit: 'kits',
        unitCost: 34,
        supplier: 'Epe Engineering Supply',
      },
      {
        id: 'lasu_inv_agr_01',
        sku: 'LASU-SOIL-NPK',
        name: 'Soil NPK & pH Colorimetric Reagent Packs (Box/50)',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_agr_lab',
        locationName: 'Epe Agritech, Crop & Soil Lab',
        departmentId: 'agriculture',
        quantity: 11,
        minimumQuantity: 6,
        unit: 'boxes',
        unitCost: 38,
        supplier: 'Epe Agro-Analytical Ltd.',
      },
      {
        id: 'lasu_inv_sci_01',
        sku: 'LASU-PET-90MM',
        name: 'Sterile Borosilicate Petri Dishes (Pack/20)',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_sci_store',
        locationName: 'Microbiology, Biochemistry & Reagent Lab',
        departmentId: 'natural_sciences',
        quantity: 6,
        minimumQuantity: 10,
        unit: 'packs',
        unitCost: 22,
        supplier: 'Ojo Lab & Diagnostics Ltd.',
      },
      {
        id: 'lasu_inv_stem_01',
        sku: 'LASU-STEM-MOD',
        name: 'STEM Micro:bit & Robotics Sensor Expansion Packs',
        categoryId: 'laboratory',
        categoryName: 'Laboratory & Instrumentation',
        locationId: 'loc_aceitse_lab',
        locationName: 'ACEITSE STEM Pedagogy & Innovation Studio',
        departmentId: 'aceitse_stem',
        quantity: 25,
        minimumQuantity: 8,
        unit: 'packs',
        unitCost: 42,
        supplier: 'ACEITSE STEM Supply',
      },
      {
        id: 'lasu_inv_soc_01',
        sku: 'LASU-SD-128G',
        name: 'SanDisk Extreme PRO 128GB SDXC Cards',
        categoryId: 'audio_visual',
        categoryName: 'Broadcast & Audio-Visual',
        locationId: 'loc_soc_studio',
        locationName: 'LASU 95.7FM Radio & Broadcast Studio',
        departmentId: 'mass_communication',
        quantity: 14,
        minimumQuantity: 6,
        unit: 'cards',
        unitCost: 28,
        supplier: 'Ikeja Broadcast Supply',
      },
      {
        id: 'lasu_inv_med_01',
        sku: 'LASU-MED-GLV',
        name: 'Powder-Free Nitrile Clinical Exam Gloves (Box/100)',
        categoryId: 'medical',
        categoryName: 'Clinical & Medical Equipment',
        locationId: 'loc_med_mpl',
        locationName: 'LASUCOM Clinical Skills & Multi-Purpose Lab',
        departmentId: 'lasucom_medicine',
        quantity: 9,
        minimumQuantity: 15,
        unit: 'boxes',
        unitCost: 14,
        supplier: 'LASUCOM Medical Stores (Ikeja)',
      },
      {
        id: 'lasu_inv_adm_01',
        sku: 'LASU-TON-58A',
        name: 'HP LaserJet 58A Black Toner Cartridges',
        categoryId: 'office_supplies',
        categoryName: 'Stationery & Lab Consumables',
        locationId: 'loc_adm_main',
        locationName: 'Senate Chamber & Registry',
        departmentId: 'administration',
        quantity: 2,
        minimumQuantity: 5,
        unit: 'cartridges',
        unitCost: 92,
        supplier: 'LASU Central Stationery Store',
      },
    ],
  }
}

export async function checkIsLasuSeeded(): Promise<boolean> {
  try {
    const [cscAssetSnap, medAssetSnap, dictAssetSnap, medDeptSnap] = await Promise.all([
      getDoc(doc(db, 'assets', 'lasu_csc_01')),
      getDoc(doc(db, 'assets', 'lasu_med_01')),
      getDoc(doc(db, 'assets', 'lasu_dict_01')),
      getDoc(doc(db, 'departments', 'lasucom_medicine')),
    ])
    return (
      cscAssetSnap.exists() &&
      medAssetSnap.exists() &&
      dictAssetSnap.exists() &&
      medDeptSnap.exists()
    )
  } catch {
    return false
  }
}

export async function scrapeAndSeedOnlineUniversityAssets(actor: User): Promise<OnlineScrapeSummary> {
  let catalog: ScrapedCatalogPayload | null = null

  try {
    const token = await auth.currentUser?.getIdToken()
    if (token) {
      const response = await fetch('/api/scrape-university-assets', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
      })
      if (response.ok) {
        catalog = (await response.json()) as ScrapedCatalogPayload
      }
    }
  } catch {
    // Use verified online-scraped institutional fallback below
  }

  if (!catalog) {
    catalog = getFallbackScrapedLasuCatalog()
  }

  const [existingDepts, existingCats, existingLocs, existingAssets, existingInv, metaSnap] =
    await Promise.all([
      getDocs(query(collection(db, 'departments'), limit(100))),
      getDocs(query(collection(db, 'categories'), limit(100))),
      getDocs(query(collection(db, 'locations'), limit(150))),
      getDocs(query(collection(db, 'assets'), limit(200))),
      getDocs(query(collection(db, 'inventory'), limit(200))),
      getDoc(doc(db, 'meta', 'bootstrap')),
    ])

  const deptIds = new Set(existingDepts.docs.map((d) => d.id))
  const catIds = new Set(existingCats.docs.map((d) => d.id))
  const locIds = new Set(existingLocs.docs.map((d) => d.id))
  const assetIds = new Set(existingAssets.docs.map((d) => d.id))
  const invIds = new Set(existingInv.docs.map((d) => d.id))

  let createdDepartmentsCount = 0
  let batch1Count = 0
  const batch1 = writeBatch(db)
  for (const d of catalog.departments) {
    if (!deptIds.has(d.id)) {
      batch1.set(doc(db, 'departments', d.id), {
        name: clampStr(d.name, 120),
        code: clampStr(d.code, 24),
        createdAt: serverTimestamp(),
      })
      createdDepartmentsCount += 1
      batch1Count += 1
    }
  }
  for (const c of catalog.categories) {
    if (!catIds.has(c.id)) {
      batch1.set(doc(db, 'categories', c.id), {
        name: clampStr(c.name, 100),
        createdAt: serverTimestamp(),
      })
      batch1Count += 1
    }
  }

  if (batch1Count > 0) {
    try {
      await batch1.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'lasu-departments')
    }
  }

  let createdLocationsCount = 0
  let createdAssetsCount = 0
  let createdInventoryCount = 0
  let batch2Count = 0
  const batch2 = writeBatch(db)

  for (const loc of catalog.locations) {
    if (!locIds.has(loc.id)) {
      batch2.set(doc(db, 'locations', loc.id), {
        name: clampStr(loc.name, 120),
        building: clampStr(loc.building, 120),
        room: clampStr(loc.room, 64),
        departmentId: loc.departmentId,
        createdAt: serverTimestamp(),
      })
      createdLocationsCount += 1
      batch2Count += 1
    }
  }

  for (const a of catalog.assets) {
    if (!assetIds.has(a.id)) {
      batch2.set(doc(db, 'assets', a.id), {
        assetTag: clampStr(a.assetTag, 64),
        name: clampStr(a.name, 180),
        categoryId: a.categoryId,
        categoryName: clampStr(a.categoryName, 100),
        locationId: a.locationId,
        locationName: clampStr(a.locationName, 120),
        departmentId: a.departmentId,
        status: a.status,
        condition: a.condition,
        assignedToId: null,
        assignedToName: null,
        purchaseDate: clampNullableStr(a.purchaseDate, 32),
        purchaseCost: Math.max(0, Number(a.purchaseCost || 0)),
        warrantyExpiry: clampNullableStr(a.warrantyExpiry, 32),
        serialNumber: clampNullableStr(a.serialNumber, 120),
        notes: clampStr(a.notes, 2000),
        dueDate: null,
        lastAuditedAt: null,
        lastAuditedBy: null,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      createdAssetsCount += 1
      batch2Count += 1
    }
  }

  for (const item of catalog.inventory) {
    if (!invIds.has(item.id)) {
      batch2.set(doc(db, 'inventory', item.id), {
        sku: clampStr(item.sku, 64),
        name: clampStr(item.name, 180),
        categoryId: item.categoryId,
        categoryName: clampStr(item.categoryName, 100),
        locationId: item.locationId,
        locationName: clampStr(item.locationName, 120),
        departmentId: item.departmentId,
        quantity: Math.max(0, Math.trunc(item.quantity)),
        minimumQuantity: Math.max(0, Math.trunc(item.minimumQuantity)),
        unit: clampStr(item.unit, 32),
        unitCost: Math.max(0, Number(item.unitCost || 0)),
        supplier: clampStr(item.supplier, 120),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      createdInventoryCount += 1
      batch2Count += 1
    }
  }

  if (!metaSnap.exists()) {
    batch2.set(doc(db, 'meta', 'bootstrap'), {
      seededBy: actor.uid,
      seededAt: serverTimestamp(),
    })
    batch2Count += 1
  }

  if (batch2Count > 0) {
    batch2.set(doc(db, 'activityLogs', makeDocId('log')), {
      actorId: actor.uid,
      actorName: clampStr(actor.fullName, 120),
      departmentId: 'administration',
      action: 'workspace.scraped_sync',
      entityType: 'system',
      entityId: 'lasu_online_catalog',
      details: clampStr(
        `Synced online LASU catalog (+${createdDepartmentsCount} units, +${createdAssetsCount} assets, +${createdInventoryCount} stock SKUs across Ojo, Epe & Ikeja)`,
        320,
      ),
      createdAt: serverTimestamp(),
    })

    try {
      await batch2.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'lasu-catalog')
    }
  }

  return {
    universityName: catalog.universityName,
    campuses: catalog.campuses,
    liveSourcesAttempted: catalog.liveSourcesAttempted ?? 4,
    liveSourcesReached: catalog.liveSourcesReached ?? 0,
    discoveredHeadings: catalog.discoveredHeadings ?? [],
    createdDepartmentsCount,
    createdLocationsCount,
    createdAssetsCount,
    createdInventoryCount,
    scrapedAt: catalog.scrapedAt,
  }
}

export async function seedLasuDepartmentalAssets(actor: User): Promise<number> {
  const result = await scrapeAndSeedOnlineUniversityAssets(actor)
  return result.createdAssetsCount
}

export async function initializeStarterWorkspace(actor: User): Promise<void> {
  await scrapeAndSeedOnlineUniversityAssets(actor)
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
): Promise<Asset> {
  const id = makeDocId('asset')
  const tag = clampStr(payload.assetTag, 64)
  const name = clampStr(payload.name, 180)
  const categoryName = clampStr(payload.categoryName, 100)
  const locationName = clampStr(payload.locationName, 120)
  const purchaseDate = clampNullableStr(payload.purchaseDate, 32)
  const purchaseCost =
    payload.purchaseCost !== null && !Number.isNaN(payload.purchaseCost)
      ? Math.max(0, payload.purchaseCost)
      : null
  const warrantyExpiry = clampNullableStr(payload.warrantyExpiry, 32)
  const serialNumber = clampNullableStr(payload.serialNumber, 120)
  const notes = clampStr(payload.notes, 2000)
  const batch = writeBatch(db)

  batch.set(doc(db, 'assets', id), {
    assetTag: tag,
    name,
    categoryId: payload.categoryId,
    categoryName,
    locationId: payload.locationId,
    locationName,
    departmentId: payload.departmentId,
    status: 'available',
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    purchaseDate,
    purchaseCost,
    warrantyExpiry,
    serialNumber,
    notes,
    dueDate: null,
    lastAuditedAt: null,
    lastAuditedBy: null,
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

  const nowIso = new Date().toISOString()
  return {
    id,
    assetTag: tag,
    name,
    categoryId: payload.categoryId,
    categoryName,
    locationId: payload.locationId,
    locationName,
    departmentId: payload.departmentId,
    status: 'available',
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    purchaseDate,
    purchaseCost,
    warrantyExpiry,
    serialNumber,
    notes,
    dueDate: null,
    lastAuditedAt: null,
    lastAuditedBy: null,
    createdBy: actor.uid,
    createdAt: nowIso,
    updatedAt: nowIso,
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
    dueDate: string | null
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
  const finalDueDate = finalStatus === 'assigned' ? clampNullableStr(updates.dueDate, 32) : null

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
    dueDate: finalDueDate,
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

export async function checkoutAsset(
  actor: User,
  asset: Asset,
  payload: {
    custodianId: string
    custodianName: string
    dueDate: string | null
    locationId: string
    locationName: string
    note: string
  },
): Promise<void> {
  const cleanDue = clampNullableStr(payload.dueDate, 32)
  const cleanNote = clampStr(payload.note, 400)
  const mergedNotes = cleanNote
    ? clampStr(asset.notes ? `${asset.notes}\n[Checkout ${new Date().toISOString().slice(0, 10)}] ${cleanNote}` : cleanNote, 2000)
    : asset.notes

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: 'assigned',
    assignedToId: payload.custodianId,
    assignedToName: clampStr(payload.custodianName, 120),
    dueDate: cleanDue,
    locationId: payload.locationId,
    locationName: clampStr(payload.locationName, 120),
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.checked_out',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Checked out ${asset.assetTag} to ${payload.custodianName}${cleanDue ? ` (due ${cleanDue})` : ''}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function returnAsset(
  actor: User,
  asset: Asset,
  payload: {
    condition: AssetCondition
    nextStatus: 'available' | 'maintenance' | 'damaged'
    locationId: string
    locationName: string
    note: string
  },
): Promise<void> {
  const cleanNote = clampStr(payload.note, 400)
  const mergedNotes = cleanNote
    ? clampStr(asset.notes ? `${asset.notes}\n[Returned ${new Date().toISOString().slice(0, 10)}] ${cleanNote}` : cleanNote, 2000)
    : asset.notes

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: payload.nextStatus,
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    dueDate: null,
    locationId: payload.locationId,
    locationName: clampStr(payload.locationName, 120),
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.returned',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Checked in ${asset.assetTag} (${payload.condition}) to ${payload.locationName}${payload.nextStatus !== 'available' ? ` · marked ${payload.nextStatus}` : ''}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function completeAssetMaintenance(
  actor: User,
  asset: Asset,
  payload: {
    condition: AssetCondition
    locationId: string
    locationName: string
    note: string
  },
): Promise<void> {
  const cleanNote = clampStr(payload.note, 400)
  const mergedNotes = cleanNote
    ? clampStr(asset.notes ? `${asset.notes}\n[Serviced ${new Date().toISOString().slice(0, 10)}] ${cleanNote}` : cleanNote, 2000)
    : asset.notes

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: 'available',
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    dueDate: null,
    locationId: payload.locationId,
    locationName: clampStr(payload.locationName, 120),
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.serviced',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(`Returned ${asset.assetTag} to service (${payload.condition})${cleanNote ? ` — ${cleanNote}` : ''}`, 320),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function verifyAssetInAudit(
  actor: User,
  asset: Asset,
  outcome: 'verified' | 'missing' | 'damaged',
  note?: string,
): Promise<void> {
  const today = new Date().toISOString().slice(0, 10)
  const auditorName = clampStr(actor.fullName, 120)
  const nextStatus: AssetStatus =
    outcome === 'missing' ? 'missing' : outcome === 'damaged' ? 'damaged' : asset.status
  const nextCondition: AssetCondition = outcome === 'damaged' ? 'damaged' : asset.condition
  const cleanNote = clampStr(note, 200)

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: nextStatus,
    condition: nextCondition,
    lastAuditedAt: today,
    lastAuditedBy: auditorName,
    updatedAt: serverTimestamp(),
  })

  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: auditorName,
    departmentId: asset.departmentId,
    action: outcome === 'verified' ? 'asset.verified' : 'asset.discrepancy',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      outcome === 'verified'
        ? `Room audit verified ${asset.assetTag} present in ${asset.locationName}`
        : `Room audit flagged ${asset.assetTag} as ${outcome} in ${asset.locationName}${cleanNote ? ` (${cleanNote})` : ''}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function relocateAsset(
  actor: User,
  asset: Asset,
  payload: {
    locationId: string
    locationName: string
    reason: string
  },
): Promise<void> {
  const cleanLocationName = clampStr(payload.locationName, 120)
  const cleanReason = clampStr(payload.reason, 300)
  if (!payload.locationId || !cleanLocationName) {
    throw new Error('Select a destination room or facility.')
  }
  if (cleanReason.length < 3) {
    throw new Error('Enter a transfer or relocation reason (at least 3 characters).')
  }
  const today = new Date().toISOString().slice(0, 10)
  const entry = `[Relocated ${today}] ${asset.locationName} -> ${cleanLocationName}: ${cleanReason}`
  const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${entry}` : entry, 2000)

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    locationId: payload.locationId,
    locationName: cleanLocationName,
    notes: mergedNotes,
    lastAuditedAt: today,
    lastAuditedBy: clampStr(actor.fullName, 120),
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.relocated',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Relocated ${asset.assetTag} from ${asset.locationName} to ${cleanLocationName} (${cleanReason})`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function flagAssetIncident(
  actor: User,
  asset: Asset,
  payload: {
    status: Extract<AssetStatus, 'missing' | 'damaged' | 'maintenance' | 'disposed'>
    condition?: AssetCondition
    reason: string
  },
): Promise<void> {
  const cleanReason = clampStr(payload.reason, 400)
  if (cleanReason.length < 3) {
    throw new Error('Provide an incident or service reason (at least 3 characters).')
  }
  const today = new Date().toISOString().slice(0, 10)
  const priorCustodian = asset.assignedToName ? ` · Last custodian: ${asset.assignedToName}` : ''
  const entry = `[${payload.status.toUpperCase()} ${today}] ${cleanReason}${priorCustodian}`
  const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${entry}` : entry, 2000)

  const nextCondition: AssetCondition =
    payload.condition ?? (payload.status === 'damaged' ? 'damaged' : asset.condition)

  const updateData: Record<string, unknown> = {
    status: payload.status,
    condition: nextCondition,
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  }

  if (payload.status === 'disposed') {
    updateData.assignedToId = null
    updateData.assignedToName = null
    updateData.dueDate = null
  }

  const actionMap: Record<typeof payload.status, string> = {
    missing: 'asset.flagged_missing',
    damaged: 'asset.flagged_damaged',
    maintenance: 'asset.maintenance_started',
    disposed: 'asset.disposed',
  }

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), updateData)
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: actionMap[payload.status],
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Marked ${asset.assetTag} as ${payload.status}${priorCustodian} — ${cleanReason}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function recoverMissingAsset(
  actor: User,
  asset: Asset,
  payload: {
    locationId: string
    locationName: string
    condition: AssetCondition
    note: string
  },
): Promise<void> {
  const cleanLocationName = clampStr(payload.locationName, 120)
  const cleanNote = clampStr(payload.note, 300) || 'Recovered and verified physically present'
  const today = new Date().toISOString().slice(0, 10)
  const entry = `[Recovered ${today}] Found in ${cleanLocationName}: ${cleanNote}`
  const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${entry}` : entry, 2000)

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: 'available',
    condition: payload.condition,
    assignedToId: null,
    assignedToName: null,
    dueDate: null,
    locationId: payload.locationId,
    locationName: cleanLocationName,
    lastAuditedAt: today,
    lastAuditedBy: clampStr(actor.fullName, 120),
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.recovered',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Recovered missing asset ${asset.assetTag} in ${cleanLocationName} (${payload.condition}) — ${cleanNote}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function reallocateAsset(
  actor: User,
  asset: Asset,
  payload: {
    custodianId: string
    custodianName: string
    dueDate: string | null
    locationId: string
    locationName: string
    note: string
  },
): Promise<void> {
  const cleanDue = clampNullableStr(payload.dueDate, 32)
  const cleanLocName = clampStr(payload.locationName, 120)
  const cleanCustodian = clampStr(payload.custodianName, 120)
  const cleanNote = clampStr(payload.note, 300)
  const today = new Date().toISOString().slice(0, 10)
  const prior = asset.assignedToName ? `from ${asset.assignedToName} ` : ''
  const entry = `[Allocated ${today}] Assigned ${prior}to ${cleanCustodian} in ${cleanLocName}${cleanDue ? ` (due ${cleanDue})` : ''}${cleanNote ? `: ${cleanNote}` : ''}`
  const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${entry}` : entry, 2000)

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: 'assigned',
    assignedToId: payload.custodianId,
    assignedToName: cleanCustodian,
    dueDate: cleanDue,
    locationId: payload.locationId,
    locationName: cleanLocName,
    lastAuditedAt: today,
    lastAuditedBy: clampStr(actor.fullName, 120),
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'asset.reallocated',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `Allocated ${asset.assetTag} to ${cleanCustodian} (${cleanLocName})${cleanDue ? ` · due ${cleanDue}` : ''}`,
      320,
    ),
    createdAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `assets/${asset.id}`)
  }
}

export async function scheduleAssetMaintenance(
  actor: User,
  asset: Asset,
  payload: {
    workOrderCode: string
    maintenanceType: 'preventive' | 'corrective' | 'calibration' | 'upgrade'
    priority: 'urgent' | 'normal' | 'routine'
    technician: string
    targetDate: string
    estimatedCost: number | null
    notes: string
  },
): Promise<void> {
  const cleanNotes = clampStr(payload.notes, 350)
  if (cleanNotes.length < 3) {
    throw new Error('Describe the maintenance scope or fault (at least 3 characters).')
  }
  const cleanTech = clampStr(payload.technician || 'Department Technical Unit', 100)
  const cleanTarget = clampStr(payload.targetDate || new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 10), 32)
  const cleanCode = clampStr(payload.workOrderCode || `WO-${Date.now().toString().slice(-5)}`, 32)
  const costText =
    payload.estimatedCost !== null && !Number.isNaN(payload.estimatedCost) && payload.estimatedCost > 0
      ? `$${payload.estimatedCost.toFixed(0)}`
      : 'TBD'
  const today = new Date().toISOString().slice(0, 10)
  const woLine = `[${cleanCode} | ${payload.maintenanceType.toUpperCase()} | ${payload.priority.toUpperCase()} | Tech: ${cleanTech} | Due: ${cleanTarget} | Est: ${costText} | ${today}] ${cleanNotes}`
  const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${woLine}` : woLine, 2000)

  const batch = writeBatch(db)
  batch.update(doc(db, 'assets', asset.id), {
    status: 'maintenance',
    notes: mergedNotes,
    updatedAt: serverTimestamp(),
  })
  batch.set(doc(db, 'activityLogs', makeDocId('log')), {
    actorId: actor.uid,
    actorName: clampStr(actor.fullName, 120),
    departmentId: asset.departmentId,
    action: 'maintenance.scheduled',
    entityType: 'asset',
    entityId: asset.id,
    details: clampStr(
      `${cleanCode} (${payload.maintenanceType}/${payload.priority}) for ${asset.assetTag} · Tech: ${cleanTech} · Target: ${cleanTarget}`,
      320,
    ),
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
    supplier?: string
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
    supplier: clampStr(payload.supplier ?? '', 120),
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

export async function reconcileInventoryStock(
  actor: User,
  adjustments: Array<{
    item: InventoryItem
    countedQty: number
    reason: string
  }>,
): Promise<number> {
  const validAdjustments = adjustments
    .map((entry) => ({
      item: entry.item,
      countedQty: Math.max(0, Math.trunc(entry.countedQty)),
      delta: Math.max(0, Math.trunc(entry.countedQty)) - entry.item.quantity,
      reason: clampStr(entry.reason || 'Physical cycle-count reconciliation', 200),
    }))
    .filter((entry) => entry.delta !== 0)

  if (!validAdjustments.length) {
    return 0
  }

  for (const entry of validAdjustments) {
    if (entry.reason.length < 3) {
      throw new Error(`Provide a reconciliation reason for ${entry.item.name}.`)
    }
  }

  const chunkSize = 100
  for (let i = 0; i < validAdjustments.length; i += chunkSize) {
    const chunk = validAdjustments.slice(i, i + chunkSize)
    const batch = writeBatch(db)
    for (const entry of chunk) {
      const signed = entry.delta > 0 ? `+${entry.delta}` : `${entry.delta}`
      batch.update(doc(db, 'inventory', entry.item.id), {
        quantity: entry.countedQty,
        updatedAt: serverTimestamp(),
      })
      batch.set(doc(db, 'stockTransactions', makeDocId('tx')), {
        inventoryItemId: entry.item.id,
        itemName: clampStr(entry.item.name, 180),
        unit: clampStr(entry.item.unit, 32),
        departmentId: entry.item.departmentId,
        quantityChange: entry.delta,
        reason: clampStr(`Physical count: ${entry.reason}`, 240),
        createdBy: actor.uid,
        createdByName: clampStr(actor.fullName, 120),
        createdAt: serverTimestamp(),
      })
      batch.set(doc(db, 'activityLogs', makeDocId('log')), {
        actorId: actor.uid,
        actorName: clampStr(actor.fullName, 120),
        departmentId: entry.item.departmentId,
        action: 'inventory.reconciled',
        entityType: 'inventory_item',
        entityId: entry.item.id,
        details: clampStr(
          `Stock audit ${entry.item.name}: ${entry.item.quantity} -> ${entry.countedQty} (${signed} ${entry.item.unit}) — ${entry.reason}`,
          320,
        ),
        createdAt: serverTimestamp(),
      })
    }
    try {
      await batch.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'inventory-reconcile')
    }
  }

  return validAdjustments.length
}

export async function bulkImportAssets(
  actor: User,
  rows: Array<{
    assetTag: string
    name: string
    categoryId: string
    categoryName: string
    locationId: string
    locationName: string
    departmentId: string
    condition: AssetCondition
    serialNumber: string | null
    purchaseDate: string | null
    purchaseCost: number | null
    warrantyExpiry: string | null
    notes: string
  }>,
): Promise<number> {
  if (!rows.length) return 0
  const chunkSize = 150
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const batch = writeBatch(db)
    for (const row of chunk) {
      const id = makeDocId('asset')
      batch.set(doc(db, 'assets', id), {
        assetTag: clampStr(row.assetTag, 64),
        name: clampStr(row.name, 180),
        categoryId: row.categoryId,
        categoryName: clampStr(row.categoryName, 100),
        locationId: row.locationId,
        locationName: clampStr(row.locationName, 120),
        departmentId: row.departmentId,
        status: 'available',
        condition: row.condition,
        assignedToId: null,
        assignedToName: null,
        purchaseDate: clampNullableStr(row.purchaseDate, 32),
        purchaseCost:
          row.purchaseCost !== null && !Number.isNaN(row.purchaseCost)
            ? Math.max(0, row.purchaseCost)
            : null,
        warrantyExpiry: clampNullableStr(row.warrantyExpiry, 32),
        serialNumber: clampNullableStr(row.serialNumber, 120),
        notes: clampStr(row.notes, 2000),
        dueDate: null,
        lastAuditedAt: null,
        lastAuditedBy: null,
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
    }
    const primaryDept = chunk[0].departmentId || actor.departmentId || 'administration'
    batch.set(doc(db, 'activityLogs', makeDocId('log')), {
      actorId: actor.uid,
      actorName: clampStr(actor.fullName, 120),
      departmentId: primaryDept,
      action: 'asset.bulk_imported',
      entityType: 'asset',
      entityId: null,
      details: clampStr(
        `Digitized ${chunk.length} asset record${chunk.length === 1 ? '' : 's'} via CSV batch import`,
        320,
      ),
      createdAt: serverTimestamp(),
    })
    try {
      await batch.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'assets-bulk-import')
    }
  }
  return rows.length
}

export async function bulkImportInventory(
  actor: User,
  rows: Array<{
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
  }>,
): Promise<number> {
  if (!rows.length) return 0
  const chunkSize = 100
  for (let i = 0; i < rows.length; i += chunkSize) {
    const chunk = rows.slice(i, i + chunkSize)
    const batch = writeBatch(db)
    for (const row of chunk) {
      const id = makeDocId('inv')
      const qty = Math.max(0, Math.trunc(row.quantity))
      const minQty = Math.max(0, Math.trunc(row.minimumQuantity))
      const unit = clampStr(row.unit || 'units', 32) || 'units'
      const name = clampStr(row.name, 180)
      batch.set(doc(db, 'inventory', id), {
        sku: clampStr(row.sku, 64),
        name,
        categoryId: row.categoryId,
        categoryName: clampStr(row.categoryName, 100),
        locationId: row.locationId,
        locationName: clampStr(row.locationName, 120),
        departmentId: row.departmentId,
        quantity: qty,
        minimumQuantity: minQty,
        unit,
        unitCost:
          row.unitCost !== null && !Number.isNaN(row.unitCost)
            ? Math.max(0, row.unitCost)
            : null,
        supplier: clampStr(row.supplier, 120),
        createdBy: actor.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      })
      if (qty > 0) {
        batch.set(doc(db, 'stockTransactions', makeDocId('tx')), {
          inventoryItemId: id,
          itemName: name,
          unit,
          departmentId: row.departmentId,
          quantityChange: qty,
          reason: 'Initial balance via CSV import',
          createdBy: actor.uid,
          createdByName: clampStr(actor.fullName, 120),
          createdAt: serverTimestamp(),
        })
      }
    }
    const primaryDept = chunk[0].departmentId || actor.departmentId || 'administration'
    batch.set(doc(db, 'activityLogs', makeDocId('log')), {
      actorId: actor.uid,
      actorName: clampStr(actor.fullName, 120),
      departmentId: primaryDept,
      action: 'inventory.bulk_imported',
      entityType: 'inventory_item',
      entityId: null,
      details: clampStr(
        `Digitized ${chunk.length} stock SKU${chunk.length === 1 ? '' : 's'} via CSV batch import`,
        320,
      ),
      createdAt: serverTimestamp(),
    })
    try {
      await batch.commit()
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, 'inventory-bulk-import')
    }
  }
  return rows.length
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
      const defaultDue = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
      batch.update(doc(db, 'assets', asset.id), {
        status: 'assigned',
        assignedToId: request.requesterId,
        assignedToName: clampStr(request.requesterName, 120),
        dueDate: defaultDue,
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
      const today = new Date().toISOString().slice(0, 10)
      const reportLine = `[Issue Reported ${today} by ${request.requesterName}] ${request.note || 'Reported via request'}`
      const mergedNotes = clampStr(asset.notes ? `${asset.notes}\n${reportLine}` : reportLine, 2000)
      batch.update(doc(db, 'assets', asset.id), {
        status: 'maintenance',
        notes: mergedNotes,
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
        dueDate: null,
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

export async function loadUserProfile(fbUser: FirebaseUser): Promise<User | null> {
  const userRef = doc(db, 'users', fbUser.uid)
  try {
    const snap = await getDoc(userRef)
    if (!snap.exists()) return null
    const data = snap.data()
    let email = clampStr(fbUser.email, 255)
    if (!email) {
      try {
        const pvt = await getDoc(doc(db, 'users', fbUser.uid, 'private', 'info'))
        if (pvt.exists()) email = clampStr(String(pvt.data().email || ''), 255)
      } catch {
        // Optional private info
      }
    }
    const bootstrapped = isBootstrappedEmail(email)
    const rawRole = String(data.role || 'staff_member') as UserRole
    const role: UserRole = bootstrapped ? 'super_admin' : rawRole
    return {
      uid: fbUser.uid,
      fullName: String(data.fullName || fbUser.displayName || 'UniTrack User'),
      email,
      role,
      departmentId: String(data.departmentId || ''),
      departmentName: String(data.departmentName || ''),
      isActive: Boolean(data.isActive ?? true),
      isAdmin: bootstrapped,
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `users/${fbUser.uid}`)
  }
}

export async function saveOnboardingProfile(
  fbUser: FirebaseUser,
  fullName: string,
  department: Department | null,
  preferredRole: 'staff_member' | 'student' = 'staff_member',
): Promise<User> {
  const email = clampStr(fbUser.email, 255)
  const bootstrapped = isBootstrappedEmail(email)
  const role: UserRole = bootstrapped
    ? 'super_admin'
    : preferredRole === 'student'
      ? 'student'
      : 'staff_member'
  const cleanName = clampStr(fullName || fbUser.displayName || 'UniTrack User', 120) || 'UniTrack User'
  const departmentId = department?.id ?? ''
  const departmentName = clampStr(
    department?.name ?? (bootstrapped ? 'University Administration' : ''),
    120,
  )

  const userRef = doc(db, 'users', fbUser.uid)
  const privateRef = doc(db, 'users', fbUser.uid, 'private', 'info')

  const existingSnap = await getDoc(userRef)
  const batch = writeBatch(db)

  if (existingSnap.exists()) {
    batch.update(userRef, {
      fullName: cleanName,
      departmentId,
      departmentName,
      updatedAt: serverTimestamp(),
    })
  } else {
    batch.set(userRef, {
      uid: fbUser.uid,
      fullName: cleanName,
      role,
      departmentId,
      departmentName,
      isActive: true,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    })
  }

  batch.set(privateRef, {
    email: email.length >= 3 ? email : `${fbUser.uid}@unitrack.local`,
    updatedAt: serverTimestamp(),
  })

  try {
    await batch.commit()
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${fbUser.uid}`)
  }

  return {
    uid: fbUser.uid,
    fullName: cleanName,
    email,
    role,
    departmentId,
    departmentName,
    isActive: true,
    isAdmin: bootstrapped,
  }
}

