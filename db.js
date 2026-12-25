const DB_NAME = 'ScholarForgeAI_DB';
const DB_VERSION = 3;
const SETTINGS_KEY = 'scholarforge_settings_v1';

const DEFAULT_SETTINGS = {
  theme: 'light',
  geminiApiKey: '',
  model: 'gemini-4-hydrogen',
  strictness: 'balanced',
  studentName: 'Student',
};

export function uid(prefix = 'id') {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export function getSettings() {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    return { ...DEFAULT_SETTINGS, ...(raw ? JSON.parse(raw) : {}) };
  } catch {
    return { ...DEFAULT_SETTINGS };
  }
}

export function saveSettings(partial = {}) {
  const next = { ...getSettings(), ...partial };
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(next));
  return next;
}

function openDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (e) => {
      const db = e.target.result;
      const stores = [
        'courses',
        'exams',
        'submissions',
        'notes',
        'payments',
        'enrollments',
        'attendanceSessions',
        'attendanceRecords',
        'meetings',
        'messages',
        'supportTickets',
        'blobs',
      ];
      stores.forEach((name) => {
        if (!db.objectStoreNames.contains(name)) {
          db.createObjectStore(name, { keyPath: 'id' });
        }
      });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function getAll(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}

export async function getById(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readonly');
    const store = tx.objectStore(storeName);
    const req = store.get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

export async function putItem(storeName, item) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.put(item);
    req.onsuccess = () => resolve(item);
    req.onerror = () => reject(req.error);
  });
}

export async function deleteItem(storeName, id) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.delete(id);
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function clearStore(storeName) {
  const db = await openDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, 'readwrite');
    const store = tx.objectStore(storeName);
    const req = store.clear();
    req.onsuccess = () => resolve(true);
    req.onerror = () => reject(req.error);
  });
}

export async function saveBlob(id, blob, meta = {}) {
  return putItem('blobs', { id, blob, meta, savedAt: Date.now() });
}

export async function getBlobRecord(id) {
  return getById('blobs', id);
}

export async function ensureSeeded(force = false) {
  const existingCourses = await getAll('courses');
  if (!force && existingCourses.length > 0) return;

  if (force) {
    await Promise.all([
      clearStore('courses'),
      clearStore('exams'),
      clearStore('submissions'),
      clearStore('notes'),
      clearStore('payments'),
      clearStore('enrollments'),
      clearStore('attendanceSessions'),
      clearStore('attendanceRecords'),
      clearStore('meetings'),
      clearStore('messages'),
      clearStore('supportTickets'),
    ]);
  }

  const now = Date.now();
  const sampleCourses = [
    {
      id: 'course_math_101',
      title: 'Calculus II & Linear Algebra Complete Course',
      subject: 'Mathematics',
      level: 'Undergraduate',
      priceEgp: 450,
      description: 'Includes all exam walkthrough videos, QR attendance sessions, assignments, AI rubric grading, live meetings & class chat.',
      instructorName: 'Dr. Ahmed Hassan',
      createdAt: now - 500000,
    },
    {
      id: 'course_cs_201',
      title: 'Data Structures & Algorithms Mastery',
      subject: 'Computer Science',
      level: 'Undergraduate',
      priceEgp: 600,
      description: 'Full course bundle: walkthrough videos, coding rubrics, QR attendance tracking, office hours & direct teacher chat.',
      instructorName: 'Dr. Ahmed Hassan',
      createdAt: now - 400000,
    },
  ];

  const sampleExams = [
    {
      id: 'exam_calc_int',
      courseId: 'course_math_101',
      title: 'Integration by Parts — Midterm Walkthrough',
      subject: 'Mathematics',
      level: 'Undergraduate',
      dueDate: '2027-01-15',
      releaseRubricToStudents: true,
      description: 'Step-by-step walkthrough of ∫ x·e^(2x) dx with full marking scheme.',
      assignmentPrompt: 'Evaluate ∫ x·e^(2x) dx using integration by parts. Clearly state u, dv, du, and v, then simplify the final answer with + C.',
      videoMeta: { blobId: null, isSampleWhiteboard: true, fileName: 'sample_walkthrough.webm', durationSec: 24 },
      chapters: [
        { timeSec: 0, label: 'Choosing u and dv (LIATE)' },
        { timeSec: 6, label: 'Applying the Formula' },
        { timeSec: 12, label: 'Evaluating Remaining Integral' },
        { timeSec: 18, label: 'Simplifying & Adding + C' },
      ],
      markingSchemeText:
        '[C1 | 4 marks] Choose u and dv: Set u = x and dv = e^(2x) dx, compute du and v.\n' +
        '[C2 | 6 marks] Apply formula & simplify: Substitute into uv - ∫v du, integrate, and include + C.',
      rubricCriteria: [
        { id: 'c1', title: 'Choose u and dv', maxMarks: 4, keywords: ['u = x', 'dv', 'du', 'v'], expectedSteps: 'Identify u = x, dv = e^(2x) dx, du = dx, v = (1/2)e^(2x).', chapterTimestamp: 0 },
        { id: 'c2', title: 'Apply formula & simplify', maxMarks: 6, keywords: ['uv', 'integral', '1/2', '1/4', 'c'], expectedSteps: 'Apply uv - ∫v du and simplify to (1/2)xe^(2x) - (1/4)e^(2x) + C.', chapterTimestamp: 12 },
      ],
      createdAt: now - 300000,
    },
    {
      id: 'exam_linalg_eig',
      courseId: 'course_math_101',
      title: 'Eigenvalues & Eigenvectors — Final Review',
      subject: 'Mathematics',
      level: 'Undergraduate',
      dueDate: '2027-01-22',
      releaseRubricToStudents: true,
      description: 'Find the characteristic polynomial, eigenvalues, and eigenvectors of a 2x2 matrix.',
      assignmentPrompt: 'Given A = [[4, 1], [2, 3]], find det(A - λI) = 0, determine both eigenvalues, and find an eigenvector for the largest eigenvalue.',
      videoMeta: { blobId: null, isSampleWhiteboard: true, fileName: 'sample_walkthrough.webm', durationSec: 24 },
      chapters: [
        { timeSec: 0, label: 'Characteristic Equation' },
        { timeSec: 8, label: 'Solving for λ' },
        { timeSec: 16, label: 'Finding Eigenvector' },
      ],
      markingSchemeText:
        '[C1 | 5 marks] Characteristic polynomial: Form det(A - λI) = 0 and solve for λ.\n' +
        '[C2 | 5 marks] Eigenvector: Substitute largest λ into (A - λI)v = 0.',
      rubricCriteria: [
        { id: 'c1', title: 'Characteristic polynomial', maxMarks: 5, keywords: ['det', 'lambda', '5', '2'], expectedSteps: '(4-λ)(3-λ) - 2 = 0 => λ = 5, 2.', chapterTimestamp: 0 },
        { id: 'c2', title: 'Eigenvector', maxMarks: 5, keywords: ['eigenvector', 'v', '1'], expectedSteps: 'For λ = 5, eigenvector is [1, 1]^T.', chapterTimestamp: 16 },
      ],
      createdAt: now - 250000,
    },
  ];

  for (const c of sampleCourses) await putItem('courses', c);
  for (const e of sampleExams) await putItem('exams', e);

  await putItem('meetings', {
    id: 'mtg_demo_1',
    courseId: 'course_math_101',
    title: 'Calculus II Weekly Office Hours',
    scheduledAt: 'Thursday 8:00 PM',
    hostName: 'Dr. Ahmed Hassan',
    joinUrl: 'https://meet.jit.si/ScholarForge_Calc2Demo',
    createdAt: now - 100000,
  });
}