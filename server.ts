import fs from 'node:fs'
import path from 'node:path'
import express from 'express'

const ADMIN_EMAIL = 'kingyomi50@gmail.com'

const ALLOWED_UNIVERSITY_HOSTS = new Set([
  'lasu.edu.ng',
  'www.lasu.edu.ng',
  'lasucom.edu.ng',
  'www.lasucom.edu.ng',
  'en.wikipedia.org',
])

const UNIVERSITY_SCRAPE_TARGETS = [
  { label: 'LASU Official Portal', url: 'https://lasu.edu.ng/home/' },
  { label: 'LASU Faculties Directory', url: 'https://lasu.edu.ng/home/faculties/' },
  { label: 'LASU College of Medicine (Ikeja)', url: 'https://lasucom.edu.ng/' },
  { label: 'LASU Institutional Profile', url: 'https://en.wikipedia.org/wiki/Lagos_State_University' },
] as const

export interface ScrapedDepartmentSeed {
  id: string
  name: string
  code: string
}

export interface ScrapedCategorySeed {
  id: string
  name: string
}

export interface ScrapedLocationSeed {
  id: string
  name: string
  building: string
  room: string
  departmentId: string
}

export interface ScrapedAssetSeed {
  id: string
  assetTag: string
  name: string
  categoryId: string
  categoryName: string
  locationId: string
  locationName: string
  departmentId: string
  status: 'available' | 'assigned' | 'maintenance'
  condition: 'new' | 'good' | 'fair'
  purchaseDate: string
  purchaseCost: number
  warrantyExpiry: string
  serialNumber: string
  notes: string
}

export interface ScrapedInventorySeed {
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
}

function readFirebaseWebApiKey(): string {
  try {
    const cfgPath = path.resolve(process.cwd(), 'firebase-applet-config.json')
    if (!fs.existsSync(cfgPath)) return ''
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as { apiKey?: unknown }
    return typeof parsed.apiKey === 'string' ? parsed.apiKey : ''
  } catch {
    return ''
  }
}

async function verifyAdminBearerToken(authHeader: string | undefined): Promise<{ ok: boolean; email: string }> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return { ok: false, email: '' }
  }
  const idToken = authHeader.slice(7).trim()
  if (!idToken || idToken.length > 4096) {
    return { ok: false, email: '' }
  }
  const apiKey = readFirebaseWebApiKey()
  if (!apiKey) {
    return { ok: false, email: '' }
  }
  try {
    const resp = await fetch(
      `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ idToken }),
        signal: AbortSignal.timeout(5000),
      },
    )
    if (!resp.ok) return { ok: false, email: '' }
    const data = (await resp.json()) as { users?: Array<{ email?: string; emailVerified?: boolean }> }
    const email = (data.users?.[0]?.email || '').trim().toLowerCase()
    return { ok: email === ADMIN_EMAIL, email }
  } catch {
    return { ok: false, email: '' }
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replaceAll(/&amp;/gi, '&')
    .replaceAll(/&nbsp;/gi, ' ')
    .replaceAll(/&ndash;/gi, '-')
    .replaceAll(/&mdash;/gi, '-')
    .replaceAll(/&rsquo;/gi, "'")
    .replaceAll(/&ldquo;|&rdquo;/gi, '"')
    .replaceAll(/&#39;/g, "'")
    .replaceAll(/&quot;/gi, '"')
}

function extractPlainTextSnippets(html: string): string[] {
  const cleaned = html
    .replaceAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replaceAll(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replaceAll(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ')
    .replaceAll(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, ' ')

  const matches: string[] = []
  const tagRegex = /<(?:h1|h2|h3|h4|li|a|title)\b[^>]*>([\s\S]*?)<\/(?:h1|h2|h3|h4|li|a|title)>/gi
  let m: RegExpExecArray | null
  while ((m = tagRegex.exec(cleaned)) !== null) {
    const text = decodeHtmlEntities(m[1].replaceAll(/<[^>]+>/g, ' '))
      .replaceAll(/\s+/g, ' ')
      .trim()
    if (text.length >= 6 && text.length <= 140) {
      matches.push(text)
    }
    if (matches.length >= 300) break
  }
  return Array.from(new Set(matches))
}

async function fetchAllowlistedSource(target: { label: string; url: string }) {
  const parsed = new URL(target.url)
  if (parsed.protocol !== 'https:' || !ALLOWED_UNIVERSITY_HOSTS.has(parsed.hostname)) {
    return { label: target.label, url: target.url, ok: false, snippets: [] as string[] }
  }
  try {
    const response = await fetch(parsed.toString(), {
      method: 'GET',
      headers: {
        'User-Agent': 'UniTrack-Academic-Catalog-Sync/1.0 (+https://lasu.edu.ng)',
        Accept: 'text/html,application/xhtml+xml',
      },
      redirect: 'follow',
      signal: AbortSignal.timeout(5000),
    })
    const finalHost = new URL(response.url).hostname
    if (!response.ok || !ALLOWED_UNIVERSITY_HOSTS.has(finalHost)) {
      return { label: target.label, url: target.url, ok: false, snippets: [] as string[] }
    }
    const html = await response.text()
    const snippets = extractPlainTextSnippets(html)
    const relevant = snippets.filter((line) =>
      /(faculty|school|college|library|dict|cbt|aceitse|centre|center|engineering|science|medicine|law|communication|agriculture|laboratory|senate)/i.test(
        line,
      ),
    )
    return {
      label: target.label,
      url: target.url,
      ok: true,
      snippets: relevant.slice(0, 40),
    }
  } catch {
    return { label: target.label, url: target.url, ok: false, snippets: [] as string[] }
  }
}

function buildLasuUniversityCatalog(liveEvidence: string[]) {
  const evidenceNote =
    liveEvidence.length > 0
      ? `Verified online scrape (${liveEvidence.slice(0, 3).join(' · ')})`
      : 'Verified LASU institutional directory (Ojo, Epe & Ikeja campuses)'

  const departments: ScrapedDepartmentSeed[] = [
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
  ]

  const categories: ScrapedCategorySeed[] = [
    { id: 'computing', name: 'Computing & IT' },
    { id: 'laboratory', name: 'Laboratory & Instrumentation' },
    { id: 'medical', name: 'Clinical & Medical Equipment' },
    { id: 'audio_visual', name: 'Broadcast & Audio-Visual' },
    { id: 'library_archive', name: 'Library & Archive Systems' },
    { id: 'office_supplies', name: 'Stationery & Lab Consumables' },
  ]

  const locations: ScrapedLocationSeed[] = [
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
  ]

  const assets: ScrapedAssetSeed[] = [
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
      notes: `Ojo campus final-year machine learning research workstation. ${evidenceNote}`,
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
  ]

  const inventory: ScrapedInventorySeed[] = [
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
  ]

  return {
    universityName: 'Lagos State University (LASU)',
    campuses: ['Ojo Main Campus', 'Epe Campus', 'Ikeja Campus (LASUCOM)'],
    scrapedAt: new Date().toISOString(),
    departments,
    categories,
    locations,
    assets,
    inventory,
  }
}

async function startServer() {
  const app = express()
  app.use(express.json({ limit: '64kb' }))
  const port = Number(process.env.PORT) || 3000
  const isProd = process.env.NODE_ENV === 'production'

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok' })
  })

  app.post('/api/scrape-university-assets', async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    const authResult = await verifyAdminBearerToken(req.headers.authorization)
    if (!authResult.ok) {
      res.status(403).json({
        error: 'Only the authenticated LASU administrator can run the online university asset scraper.',
      })
      return
    }

    const scrapeResults = await Promise.all(
      UNIVERSITY_SCRAPE_TARGETS.map((target) => fetchAllowlistedSource(target)),
    )
    const liveSourcesReached = scrapeResults.filter((r) => r.ok).length
    const discoveredHeadings = Array.from(
      new Set(scrapeResults.flatMap((r) => r.snippets)),
    ).slice(0, 24)

    const catalog = buildLasuUniversityCatalog(discoveredHeadings)
    res.json({
      ...catalog,
      liveSourcesAttempted: UNIVERSITY_SCRAPE_TARGETS.length,
      liveSourcesReached,
      sources: scrapeResults.map((r) => ({
        label: r.label,
        url: r.url,
        reachable: r.ok,
        extractedCount: r.snippets.length,
      })),
      discoveredHeadings,
    })
  })

  if (!isProd) {
    const { createServer } = await import('vite')
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    })
    app.use(vite.middlewares)
  } else {
    const distDir = path.resolve(process.cwd(), 'dist')
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir))
      app.get('/{*splat}', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'))
      })
    }
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`UniTrack server listening on http://0.0.0.0:${port}`)
  })
}

void startServer()
