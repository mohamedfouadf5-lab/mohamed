import {
  uid,
  getSettings,
  saveSettings,
  ensureSeeded,
  getAll,
  putItem,
  deleteItem,
  saveBlob,
  getBlobRecord,
} from './db.js';
import { formatTime, createSampleWhiteboardPlayer } from './sampleVideo.js';
import {
  parseMarkingSchemeToCriteria,
  gradeSubmissionWithAI,
} from './aiGrader.js';
import {
  renderScoreDistributionChart,
  renderCriteriaMasteryBars,
  renderWeakestCriteriaSummary,
} from './charts.js';

const AUTH_USERS_KEY = 'scholarforge_users_v1';
const AUTH_SESSION_KEY = 'scholarforge_session_v1';
const DEFAULT_COURSE_PRICE_EGP = 450;

const state = {
  role: 'student',
  route: 'overview',
  search: '',
  courses: [],
  exams: [],
  submissions: [],
  notes: [],
  payments: [],
  enrollments: [],
  attendanceSessions: [],
  attendanceRecords: [],
  meetings: [],
  messages: [],
  tickets: [],
  activeCourseId: null,
  activeExamId: null,
  activeSubmissionId: null,
  queueFilter: 'all',
  playerController: null,
  activeBlobUrl: null,
  draftRubric: [],
  draftVideoFile: null,
  currentUser: null,
  authMode: 'login',
  checkoutCourse: null,
  qrScannerStream: null,
  qrScannerRaf: null,
};

const $ = (sel) => document.querySelector(sel);

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(String(text)));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

function getUsers() {
  try {
    const raw = localStorage.getItem(AUTH_USERS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveUsers(users) {
  localStorage.setItem(AUTH_USERS_KEY, JSON.stringify(users));
}

function getSession() {
  try {
    const raw = localStorage.getItem(AUTH_SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function setSession(session) {
  if (session) localStorage.setItem(AUTH_SESSION_KEY, JSON.stringify(session));
  else localStorage.removeItem(AUTH_SESSION_KEY);
}

function showToast(message, type = 'info') {
  const container = $('#toastContainer');
  if (!container) return;
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function setAuthError(msg = '') {
  const box = $('#authErrorBox');
  if (!box) return;
  if (!msg) {
    box.textContent = '';
    box.classList.add('hidden');
  } else {
    box.textContent = msg;
    box.classList.remove('hidden');
  }
}

function syncAuthModeUI() {
  const isRegister = state.authMode === 'register';
  const selectedRole = $('#authRole')?.value || 'instructor';
  $('#tabLoginBtn')?.classList.toggle('active', !isRegister);
  $('#tabRegisterBtn')?.classList.toggle('active', isRegister);
  $('#authNameGroup')?.classList.toggle('hidden', !isRegister);
  $('#authRoleGroup')?.classList.toggle('hidden', !isRegister);
  $('#authLinkedStudentGroup')?.classList.toggle('hidden', !(isRegister && selectedRole === 'parent'));
  $('#authTitle').textContent = isRegister ? 'Create IGPulse Account' : 'Welcome to IGPulse';
  $('#authSubtitle').textContent = isRegister
    ? 'Register as an instructor, student, or linked parent to store data locally.'
    : 'Sign in to access your workspace.';
  $('#authSubmitBtn').textContent = isRegister ? 'Create Account' : 'Sign In';
  setAuthError('');
}

function showAuthOverlay(mode = 'login') {
  state.authMode = mode;
  syncAuthModeUI();
  $('#authOverlay')?.classList.remove('hidden');
}

function hideAuthOverlay() {
  $('#authOverlay')?.classList.add('hidden');
}

function updateUserBadge() {
  const badge = $('#currentUserBadge');
  if (!badge) return;
  if (!state.currentUser) {
    badge.innerHTML = 'Guest';
    return;
  }
  const roleTag = state.currentUser.role === 'instructor'
    ? 'Instructor'
    : state.currentUser.role === 'parent'
      ? 'Parent'
      : 'Student';
  badge.innerHTML = `
    <span>${escapeHtml(state.currentUser.name)}</span>
    <span class="user-role-tag">${roleTag}</span>
  `;
}

function syncLockedRoleUI() {
  const el = $('#lockedRoleDisplay');
  if (!el) return;
  el.textContent = state.role === 'instructor'
    ? 'Instructor'
    : state.role === 'parent'
      ? 'Parent'
      : 'Student';
}

function isInstructor() {
  return state.currentUser?.role === 'instructor' && state.role === 'instructor';
}

function isParent() {
  return state.currentUser?.role === 'parent' && state.role === 'parent';
}

function requireInstructor() {
  if (!isInstructor()) {
    showToast('Instructor access required.', 'error');
    return false;
  }
  return true;
}

function getLinkedStudentEmail() {
  return (state.currentUser?.linkedStudentEmail || '').trim().toLowerCase();
}

function getLinkedStudentUser() {
  const email = getLinkedStudentEmail();
  if (!email) return null;
  return getUsers().find((u) => (u.email || '').toLowerCase() === email) || null;
}

function getTargetStudentEmail() {
  if (isParent()) return getLinkedStudentEmail();
  return (state.currentUser?.email || '').trim().toLowerCase();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme === 'dark' ? 'dark' : 'light');
  saveSettings({ theme });
}

function syncAiStatusPill() {
  const settings = getSettings();
  const dot = $('#aiStatusDot');
  const text = $('#aiStatusText');
  const hasKey = Boolean(settings.geminiApiKey && settings.geminiApiKey.trim());
  if (dot) dot.classList.toggle('online', hasKey);
  if (text) text.textContent = hasKey ? `Gemini (${settings.model})` : 'Local Rubric Engine';
}

function stopQrScanner() {
  if (state.qrScannerRaf) {
    cancelAnimationFrame(state.qrScannerRaf);
    state.qrScannerRaf = null;
  }
  if (state.qrScannerStream) {
    state.qrScannerStream.getTracks().forEach((t) => t.stop());
    state.qrScannerStream = null;
  }
}

function cleanupPlayer() {
  stopQrScanner();
  if (state.playerController && typeof state.playerController.destroy === 'function') {
    state.playerController.destroy();
  }
  state.playerController = null;
  if (state.activeBlobUrl) {
    URL.revokeObjectURL(state.activeBlobUrl);
    state.activeBlobUrl = null;
  }
}

function isEnrolledInCourse(courseId) {
  if (!courseId) return false;
  if (isInstructor()) return true;
  const email = getTargetStudentEmail();
  if (!email) return false;
  return state.enrollments.some((en) => en.courseId === courseId && (en.userEmail || '').toLowerCase() === email);
}

function getEnrolledCourseIds() {
  if (isInstructor()) return new Set(state.courses.map((c) => c.id));
  const email = getTargetStudentEmail();
  return new Set(
    state.enrollments
      .filter((en) => (en.userEmail || '').toLowerCase() === email)
      .map((en) => en.courseId)
  );
}

function isExamUnlocked(exam) {
  if (!exam) return false;
  if (isInstructor()) return true;
  return isEnrolledInCourse(exam.courseId);
}

function openCourseCheckout(course) {
  if (isParent()) {
    return showToast('Parent accounts are read-only.', 'info');
  }
  state.checkoutCourse = course;
  const price = Number(course.priceEgp) || DEFAULT_COURSE_PRICE_EGP;
  const courseExamsCount = state.exams.filter((e) => e.courseId === course.id).length;
  $('#checkoutSummaryBox').innerHTML = `
    <strong>${escapeHtml(course.title)}</strong><br/>
    Course Fee: <strong>${price} EGP</strong> (One-time enrollment)<br/>
    Includes: <strong>${courseExamsCount} video walkthrough(s)</strong>, QR Attendance, Submissions, Live Meetings &amp; Class Chat.
  `;
  $('#cardHolderInput').value = state.currentUser?.name || '';
  $('#checkoutModal')?.classList.remove('hidden');
}

async function refreshData() {
  const [
    courses,
    exams,
    submissions,
    notes,
    payments,
    enrollments,
    attendanceSessions,
    attendanceRecords,
    meetings,
    messages,
    tickets,
  ] = await Promise.all([
    getAll('courses'),
    getAll('exams'),
    getAll('submissions'),
    getAll('notes'),
    getAll('payments'),
    getAll('enrollments'),
    getAll('attendanceSessions'),
    getAll('attendanceRecords'),
    getAll('meetings'),
    getAll('messages'),
    getAll('supportTickets'),
  ]);

  state.courses = courses.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  state.exams = exams.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  state.submissions = submissions.sort((a, b) => (b.submittedAt || 0) - (a.submittedAt || 0));
  state.notes = notes.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  state.payments = payments.sort((a, b) => (b.paidAt || 0) - (a.paidAt || 0));
  state.enrollments = enrollments.sort((a, b) => (b.enrolledAt || 0) - (a.enrolledAt || 0));
  state.attendanceSessions = attendanceSessions.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  state.attendanceRecords = attendanceRecords.sort((a, b) => (b.checkedInAt || 0) - (a.checkedInAt || 0));
  state.meetings = meetings.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  state.messages = messages.sort((a, b) => (a.createdAt || 0) - (a.createdAt || 0));
  state.tickets = tickets.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

  if (!state.activeCourseId && state.courses.length) state.activeCourseId = state.courses[0].id;
  if (!state.activeExamId && state.exams.length) state.activeExamId = state.exams[0].id;
}

function getScopedSubmissions() {
  if (isInstructor()) return state.submissions;
  const email = getTargetStudentEmail();
  if (!email) return [];
  return state.submissions.filter((s) => (s.studentEmail || '').toLowerCase() === email);
}

function getScopedAttendanceRecords() {
  if (isInstructor()) return state.attendanceRecords;
  const email = getTargetStudentEmail();
  if (!email) return [];
  return state.attendanceRecords.filter((r) => (r.userEmail || '').toLowerCase() === email);
}

function navConfigForRole(role) {
  const enrolledIds = getEnrolledCourseIds();
  const scopedAtt = getScopedAttendanceRecords();
  const scopedMeetings = isInstructor()
    ? state.meetings
    : state.meetings.filter((m) => enrolledIds.has(m.courseId));
  const scopedMsgs = isInstructor()
    ? state.messages
    : state.messages.filter((m) => enrolledIds.has(m.courseId));
  const pendingCount = state.submissions.filter((s) => s.status === 'pending' || s.status === 'ai_graded').length;

  const common = [
    { id: 'attendance', label: 'QR Attendance', badge: scopedAtt.length ? String(scopedAtt.length) : '' },
    { id: 'meetings', label: 'Live Meetings', badge: scopedMeetings.length ? String(scopedMeetings.length) : '' },
    { id: 'chat', label: 'Class Chat', badge: scopedMsgs.length ? String(scopedMsgs.length) : '' },
    { id: 'contact', label: 'Contact Us', badge: role === 'instructor' && state.tickets.length ? String(state.tickets.length) : '' },
  ];

  if (role === 'instructor') {
    return [
      { id: 'overview', label: 'Overview', badge: '' },
      { id: 'courses', label: 'Courses & Bundle', badge: String(state.courses.length) },
      { id: 'exams', label: 'Course Videos', badge: String(state.exams.length) },
      { id: 'studio', label: 'Create Exam & Rubric', badge: '' },
      { id: 'queue', label: 'Grading Queue', badge: pendingCount ? String(pendingCount) : '' },
      { id: 'analytics', label: 'Analytics & CSV', badge: '' },
      ...common,
    ];
  }
  if (role === 'parent') {
    return [
      { id: 'overview', label: 'Parent Portal', badge: '' },
      { id: 'courses', label: 'Linked Courses', badge: String(enrolledIds.size) },
      { id: 'grades', label: 'Student Grades', badge: '' },
      ...common,
    ];
  }
  return [
    { id: 'overview', label: 'My Hub', badge: '' },
    { id: 'courses', label: 'Courses (Enroll)', badge: String(state.courses.length) },
    { id: 'exams', label: 'My Videos', badge: String(state.exams.filter((e) => enrolledIds.has(e.courseId)).length) },
    { id: 'player', label: 'Watch & Submit', badge: '' },
    { id: 'grades', label: 'My Grades', badge: '' },
    ...common,
  ];
}

function renderSidebarNav() {
  const nav = $('#sidebarNav');
  if (!nav) return;
  const items = navConfigForRole(state.role);
  if (!items.some((i) => i.id === state.route)) state.route = items[0].id;
  nav.innerHTML = items.map((item) => `
    <button type="button" class="nav-item ${state.route === item.id ? 'active' : ''}" data-route="${item.id}">
      <span>${escapeHtml(item.label)}</span>
      ${item.badge ? `<span class="nav-badge">${escapeHtml(item.badge)}</span>` : ''}
    </button>
  `).join('');

  nav.querySelectorAll('.nav-item').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.route = btn.dataset.route;
      $('.sidebar')?.classList?.remove('open');
      render();
    });
  });

  const primaryBtn = $('#primaryActionBtn');
  if (primaryBtn) {
    primaryBtn.textContent = isInstructor()
      ? '+ New Course / Exam'
      : isParent()
        ? 'Student Grades'
        : 'QR Attendance';
  }
}

function syncHeaderTitle() {
  const linkedStudent = getLinkedStudentUser();
  const linkedEmail = getLinkedStudentEmail();
  const studentLabel = linkedStudent?.name || linkedEmail || 'Linked Student';
  const rolePrefix = isInstructor() ? 'Instructor' : isParent() ? 'Parent' : 'Student';

  const titles = {
    overview: isInstructor()
      ? ['Instructor Overview', 'Manage IGCSE courses, bundled videos, QR attendance, and AI rubric grading.']
      : isParent()
        ? ['Parent Portal', `Monitoring ${studentLabel} (${linkedEmail || 'no linked email'}) — attendance & grades.`]
        : ['Student Hub', 'Track your enrolled courses, bundled videos, QR check-ins, and grades.'],
    courses: isInstructor()
      ? ['Courses & Bundle', 'Create course bundles with one-time fees covering videos, QR attendance, and chat.']
      : isParent()
        ? ['Linked Courses', `Courses where ${studentLabel} is enrolled.`]
        : ['Courses (Enroll)', 'Enroll once per course to unlock all videos, QR attendance, meetings, and chat.'],
    exams: [`${rolePrefix} — My Videos`, 'Only enrolled courses unlock video walkthroughs.'],
    studio: ['Instructor Studio', 'Add exam walkthrough videos and rubric criteria to a course.'],
    queue: ['Grading Queue', 'Review AI rubric scores, notes, and approve submissions.'],
    analytics: ['Analytics & CSV', 'Score distributions, criteria mastery, and gradebook export.'],
    player: ['Watch & Submit', 'Interactive walkthrough player and AI rubric submission.'],
    grades: isParent() ? ['Student Grades', `Grades & feedback for ${studentLabel}.`] : ['My Grades', 'Detailed rubric breakdowns and feedback.'],
    attendance: ['QR Attendance', isInstructor() ? 'Generate session QR codes and monitor attendance.' : isParent() ? `QR check-in history for ${studentLabel}.` : 'Scan or enter session QR code for your enrolled courses.'],
    meetings: ['Live Meetings', 'Join live rooms for your enrolled courses.'],
    chat: ['Class Chat', 'Course discussion unlocked after course enrollment.'],
    contact: ['Contact Us', 'Send support messages and view submitted tickets.'],
  };

  const [title, subtitle] = titles[state.route] || ['IGPulse', 'Track your pace. Ace your IGCSE.'];
  $('#pageTitle').textContent = title;
  $('#pageSubtitle').textContent = subtitle;
  document.title = `IGPulse — ${title}`;
}

function statusBadge(status) {
  if (status === 'approved') return '<span class="badge badge-success">Approved</span>';
  if (status === 'ai_graded') return '<span class="badge badge-primary">AI Graded</span>';
  return '<span class="badge badge-warning">Pending</span>';
}

function exportGradebookCsv() {
  if (!requireInstructor()) return;
  const examMap = new Map(state.exams.map((e) => [e.id, e]));
  const headers = ['Submission ID', 'Exam', 'Subject', 'Student', 'Email', 'Status', 'Score', 'Max Marks', 'Percentage', 'Mode'];
  const rows = state.submissions.map((s) => {
    const exam = examMap.get(s.examId);
    const g = s.gradingResult || {};
    return [s.id, exam?.title || s.examId, exam?.subject || '', s.studentName, s.studentEmail || '', s.status, g.totalScore ?? '', g.maxScore ?? '', g.percentage != null ? `${g.percentage}%` : '', g.mode || ''];
  });
  const csv = [headers, ...rows].map((r) => r.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `igpulse_grades_${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('Gradebook CSV exported.', 'success');
}

function drawQrMatrixOnCanvas(canvas, payloadText) {
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const size = 24;
  const cell = Math.floor(canvas.width / size);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let hash = 2166136261;
  for (let i = 0; i < payloadText.length; i++) {
    hash ^= payloadText.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }

  const drawFinder = (gx, gy) => {
    ctx.fillStyle = '#111827';
    ctx.fillRect(gx * cell, gy * cell, 7 * cell, 7 * cell);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect((gx + 1) * cell, (gy + 1) * cell, 5 * cell, 5 * cell);
    ctx.fillStyle = '#111827';
    ctx.fillRect((gx + 2) * cell, (gy + 2) * cell, 3 * cell, 3 * cell);
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);

  ctx.fillStyle = '#111827';
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8);
      if (inFinder) continue;
      const bit = ((hash >>> ((r * size + c) % 24)) ^ (r * 31 + c * 17 + payloadText.charCodeAt((r + c) % payloadText.length))) & 1;
      if (bit) ctx.fillRect(c * cell, r * cell, cell, cell);
    }
  }
}

function renderOverview(container) {
  const subs = getScopedSubmissions();
  const att = getScopedAttendanceRecords();
  const graded = subs.filter((s) => s.gradingResult);
  const avgPct = graded.length ? Math.round(graded.reduce((sum, s) => sum + (s.gradingResult.percentage || 0), 0) / graded.length) : 0;
  const totalRevenue = state.payments.reduce((sum, p) => sum + (Number(p.amountEgp) || 0), 0);
  const enrolledCount = getEnrolledCourseIds().size;
  const targetEmail = getTargetStudentEmail();

  container.innerHTML = `
    ${isParent() ? `
      <div class="alert-box info" style="margin-bottom:16px;">
        <strong>Linked Student:</strong> ${escapeHtml(getLinkedStudentUser()?.name || 'Not found')} (${escapeHtml(targetEmail || 'none')}) — Read-only parent view.
      </div>
    ` : ''}
    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${isInstructor() ? 'Total Courses' : 'Enrolled Courses'}</div>
        <div class="kpi-value">${isInstructor() ? state.courses.length : enrolledCount}</div>
        <div class="kpi-hint">${isInstructor() ? `${state.enrollments.length} enrollments` : `Out of ${state.courses.length} available`}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">QR Check-Ins</div>
        <div class="kpi-value">${att.length}</div>
        <div class="kpi-hint">${isInstructor() ? 'All students' : 'Your verified check-ins'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">${isInstructor() ? 'Course Revenue' : 'Average Grade'}</div>
        <div class="kpi-value">${isInstructor() ? `${totalRevenue} <span style="font-size:0.9rem;">EGP</span>` : `${avgPct}%`}</div>
        <div class="kpi-hint">${isInstructor() ? `${state.payments.length} payment(s)` : `${graded.length} graded attempt(s)`}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">Unlocked Videos</div>
        <div class="kpi-value">${isInstructor() ? state.exams.length : state.exams.filter((e) => isExamUnlocked(e)).length}</div>
        <div class="kpi-hint">Bundled inside enrolled courses</div>
      </div>
    </div>
    <div class="grid-2">
      <div class="card"><div class="card-header"><h2 class="card-title">Score Distribution</h2></div><div id="overviewDistChart"></div></div>
      <div class="card"><div class="card-header"><h2 class="card-title">Weakest Rubric Criteria</h2></div><div id="overviewWeakestBox"></div></div>
    </div>
  `;
  renderScoreDistributionChart($('#overviewDistChart'), subs);
  renderWeakestCriteriaSummary($('#overviewWeakestBox'), subs, state.exams);
}

function renderCourses(container) {
  const q = state.search.trim().toLowerCase();
  const list = state.courses.filter((c) => {
    if (isParent() && !isEnrolledInCourse(c.id)) return false;
    if (!q) return true;
    return [c.title, c.subject, c.description].some((v) => String(v || '').toLowerCase().includes(q));
  });

  container.innerHTML = `
    ${isInstructor() ? `
    <div class="card" style="margin-bottom:18px;">
      <div class="card-header"><h2 class="card-title">Create New Course Bundle</h2></div>
      <form id="createCourseForm" class="form-row-3">
        <input type="text" id="courseTitleInput" required placeholder="Course title (e.g., IGCSE Math 0580)" />
        <input type="text" id="courseSubjectInput" required placeholder="Subject (e.g., Mathematics)" />
        <input type="number" id="coursePriceInput" min="0" value="500" placeholder="Fee (EGP)" />
        <input type="text" id="courseDescInput" placeholder="What is included..." style="grid-column:span 2;" />
        <button type="submit" class="btn btn-primary">+ Create Course</button>
      </form>
    </div>` : ''}
    <div class="exam-grid">
      ${list.map((course) => {
        const enrolled = isEnrolledInCourse(course.id);
        const price = Number(course.priceEgp) || DEFAULT_COURSE_PRICE_EGP;
        const examsCount = state.exams.filter((e) => e.courseId === course.id).length;
        const sessionsCount = state.attendanceSessions.filter((s) => s.courseId === course.id).length;
        return `
        <article class="exam-card">
          <div class="exam-thumb">
            <div class="exam-thumb-top">
              <span class="badge badge-glass">${escapeHtml(course.subject)}</span>
              <span class="badge badge-glass">${enrolled ? 'Enrolled (Unlocked)' : `${price} EGP Course Fee`}</span>
            </div>
            <div class="exam-thumb-title">${escapeHtml(course.title)}</div>
          </div>
          <div class="exam-body">
            <p class="muted" style="margin:0;">${enrolled ? escapeHtml(course.description || '') : 'Enroll in this course to unlock videos, QR attendance, live meetings, and class chat.'}</p>
            <div class="exam-meta">
              <span>${examsCount} Video(s)</span> • <span>${sessionsCount} QR Session(s)</span> • <span>Full Bundle</span>
            </div>
            <div class="exam-actions">
              ${enrolled
                ? `${!isParent() ? `<button type="button" class="btn btn-primary btn-sm" data-open-course-videos="${course.id}">Open Videos</button>` : ''}
                   <button type="button" class="btn btn-secondary btn-sm" data-open-course-qr="${course.id}">QR Attendance</button>`
                : `<button type="button" class="btn btn-success btn-sm" data-enroll-course="${course.id}">Enroll &amp; Pay Course Fee (${price} EGP)</button>`}
            </div>
          </div>
        </article>`;
      }).join('') || `<div class="card"><p class="muted">No courses to show.</p></div>`}
    </div>
  `;

  $('#createCourseForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireInstructor()) return;
    const course = {
      id: uid('course'),
      title: $('#courseTitleInput').value.trim(),
      subject: $('#courseSubjectInput').value.trim() || 'General',
      level: 'IGCSE',
      priceEgp: Math.max(0, Number($('#coursePriceInput').value) || 0),
      description: $('#courseDescInput').value.trim() || 'Full course bundle with videos, QR attendance, and grading.',
      instructorName: state.currentUser?.name || 'Instructor',
      createdAt: Date.now(),
    };
    await putItem('courses', course);
    await refreshData();
    state.activeCourseId = course.id;
    showToast('Course created.', 'success');
    render();
  });

  container.querySelectorAll('[data-enroll-course]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const course = state.courses.find((c) => c.id === btn.dataset.enrollCourse);
      if (course) openCourseCheckout(course);
    });
  });

  container.querySelectorAll('[data-open-course-videos]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCourseId = btn.dataset.openCourseVideos;
      const firstExam = state.exams.find((e) => e.courseId === state.activeCourseId);
      if (firstExam) state.activeExamId = firstExam.id;
      state.route = 'exams';
      render();
    });
  });

  container.querySelectorAll('[data-open-course-qr]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeCourseId = btn.dataset.openCourseQr;
      state.route = 'attendance';
      render();
    });
  });
}

function renderExamsGrid(container) {
  if (isParent()) return (container.innerHTML = `<div class="card"><p class="muted">Parent accounts are read-only.</p></div>`);
  const courseMap = new Map(state.courses.map((c) => [c.id, c]));
  const q = state.search.trim().toLowerCase();
  const visibleExams = state.exams.filter((e) => {
    if (!isExamUnlocked(e)) return false;
    if (state.activeCourseId && e.courseId !== state.activeCourseId && !q) return false;
    if (!q) return true;
    return [e.title, e.subject, e.description].some((v) => String(v || '').toLowerCase().includes(q));
  });

  const enrolledCourses = state.courses.filter((c) => isEnrolledInCourse(c.id));

  container.innerHTML = `
    <div class="utility-bar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <label for="filterCourseSelect"><strong>Enrolled Course:</strong></label>
        <select id="filterCourseSelect">
          <option value="">All Enrolled Courses</option>
          ${enrolledCourses.map((c) => `<option value="${c.id}" ${state.activeCourseId === c.id ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
        </select>
      </div>
      <span class="muted">Only courses you paid for appear here.</span>
    </div>
    <div class="exam-grid">
      ${visibleExams.map((exam) => {
        const course = courseMap.get(exam.courseId);
        return `
        <article class="exam-card">
          <div class="exam-thumb">
            <div class="exam-thumb-top">
              <span class="badge badge-glass">${escapeHtml(course?.title || exam.subject)}</span>
              <span class="badge badge-glass">Unlocked</span>
            </div>
            <div class="exam-thumb-title">${escapeHtml(exam.title)}</div>
          </div>
          <div class="exam-body">
            <p class="muted" style="margin:0;">${escapeHtml(exam.description || '')}</p>
            <div class="exam-actions">
              <button type="button" class="btn btn-primary btn-sm" data-open-exam="${exam.id}">Watch Video</button>
              ${isInstructor() ? `<button type="button" class="btn btn-danger btn-sm" data-del-exam="${exam.id}">Delete</button>` : ''}
            </div>
          </div>
        </article>`;
      }).join('') || `<div class="card"><p class="muted">No unlocked videos yet. Enroll in a course first from <strong>Courses (Enroll)</strong>.</p></div>`}
    </div>
  `;

  $('#filterCourseSelect')?.addEventListener('change', (e) => { state.activeCourseId = e.target.value || null; render(); });
  container.querySelectorAll('[data-open-exam]').forEach((btn) => {
    btn.addEventListener('click', () => { state.activeExamId = btn.dataset.openExam; state.route = 'player'; render(); });
  });
  container.querySelectorAll('[data-del-exam]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (!requireInstructor()) return;
      await deleteItem('exams', btn.dataset.delExam);
      await refreshData();
      render();
    });
  });
}

function renderAttendance(container) {
  stopQrScanner();
  const courseMap = new Map(state.courses.map((c) => [c.id, c]));
  const availableCourses = isInstructor()
    ? state.courses
    : state.courses.filter((c) => isEnrolledInCourse(c.id));

  const selectedCourseId = availableCourses.some((c) => c.id === state.activeCourseId)
    ? state.activeCourseId
    : (availableCourses[0]?.id || '');

  if (!availableCourses.length) {
    container.innerHTML = `
      <div class="card" style="text-align:center;padding:34px 20px;">
        <h2>QR Attendance Locked</h2>
        <p class="muted">Enroll in a course first to access QR attendance sessions.</p>
        ${!isParent() ? `<button type="button" class="btn btn-success" id="goCoursesFromQrBtn">Browse Courses</button>` : ''}
      </div>`;
    $('#goCoursesFromQrBtn')?.addEventListener('click', () => { state.route = 'courses'; render(); });
    return;
  }

  const sessions = state.attendanceSessions.filter((s) => s.courseId === selectedCourseId);
  const activeSession = sessions[0] || null;
  const records = getScopedAttendanceRecords().filter((r) => r.courseId === selectedCourseId);

  container.innerHTML = `
    <div class="utility-bar">
      <div style="display:flex;align-items:center;gap:10px;flex-wrap:wrap;">
        <label for="attCourseSelect"><strong>Course:</strong></label>
        <select id="attCourseSelect">
          ${availableCourses.map((c) => `<option value="${c.id}" ${c.id === selectedCourseId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
        </select>
      </div>
      <span class="badge badge-primary">${records.length} Check-In(s)</span>
    </div>

    <div class="grid-2">
      ${isInstructor() ? `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Generate Session QR Code</h2></div>
        <form id="createQrSessionForm">
          <div class="form-group">
            <label for="qrSessionLabel">Lecture / Lab Session Title</label>
            <input type="text" id="qrSessionLabel" required placeholder="e.g., Lecture 04 — Past Papers" />
          </div>
          <button type="submit" class="btn btn-primary full-width">Generate New QR Session</button>
        </form>
        ${activeSession ? `
          <div style="margin-top:18px;text-align:center;">
            <canvas id="qrSessionCanvas" width="240" height="240" style="border:8px solid #fff;border-radius:12px;box-shadow:var(--shadow-sm);"></canvas>
            <div style="margin-top:10px;"><strong>${escapeHtml(activeSession.label)}</strong></div>
            <div class="muted">Session Token: <code>${escapeHtml(activeSession.token)}</code></div>
          </div>
        ` : `<p class="muted" style="margin-top:12px;">No QR session generated for this course yet.</p>`}
      </div>` : isParent() ? `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Parent Attendance Summary</h2></div>
        <p class="muted">Showing QR attendance records for <strong>${escapeHtml(getLinkedStudentUser()?.name || getLinkedStudentEmail() || 'Linked Student')}</strong>.</p>
        <div class="alert-box info">Check-ins in this course: <strong>${records.length}</strong></div>
      </div>` : `
      <div class="card">
        <div class="card-header"><h2 class="card-title">Check In via QR Code</h2></div>
        <form id="qrCheckInForm" style="margin-bottom:14px;">
          <div class="form-group">
            <label for="qrTokenInput">QR Code Token / Scanned Payload</label>
            <input type="text" id="qrTokenInput" required placeholder="e.g., QR-XXXXXX" />
          </div>
          <button type="submit" class="btn btn-primary full-width">Record Attendance</button>
        </form>
        <div style="display:flex;gap:8px;flex-wrap:wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="startCameraQrBtn">Scan with Camera</button>
          <button type="button" class="btn btn-ghost btn-sm" id="stopCameraQrBtn">Stop Camera</button>
        </div>
        <video id="qrVideoPreview" playsinline muted style="width:100%;max-height:240px;margin-top:12px;border-radius:10px;display:none;background:#000;"></video>
      </div>`}

      <div class="card">
        <div class="card-header"><h2 class="card-title">Attendance Log</h2></div>
        <div class="table-wrap">
          <table>
            <thead><tr><th>Student</th><th>Session</th><th>Token</th><th>Time</th></tr></thead>
            <tbody>
              ${records.map((r) => `
                <tr>
                  <td><strong>${escapeHtml(r.studentName)}</strong></td>
                  <td>${escapeHtml(r.sessionLabel)}</td>
                  <td><code>${escapeHtml(r.token)}</code></td>
                  <td class="muted">${new Date(r.checkedInAt).toLocaleTimeString()}</td>
                </tr>
              `).join('') || `<tr><td colspan="4" class="muted">No attendance records yet.</td></tr>`}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  $('#attCourseSelect')?.addEventListener('change', (e) => { state.activeCourseId = e.target.value; render(); });

  if (activeSession && $('#qrSessionCanvas')) {
    drawQrMatrixOnCanvas($('#qrSessionCanvas'), `${selectedCourseId}|${activeSession.token}`);
  }

  $('#createQrSessionForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireInstructor()) return;
    const token = `QR-${Math.random().toString(36).slice(2, 8).toUpperCase()}`;
    await putItem('attendanceSessions', {
      id: uid('qrs'),
      courseId: selectedCourseId,
      label: $('#qrSessionLabel').value.trim(),
      token,
      createdBy: state.currentUser?.name || 'Instructor',
      createdAt: Date.now(),
    });
    await refreshData();
    showToast(`QR Session created: ${token}`, 'success');
    render();
  });

  const checkInWithPayload = async (rawPayload) => {
    if (isParent()) return showToast('Parent accounts cannot check in.', 'error');
    if (!isEnrolledInCourse(selectedCourseId)) return showToast('Enroll in the course first.', 'error');
    const clean = String(rawPayload || '').trim().toUpperCase();
    const tokenPart = clean.includes('|') ? clean.split('|')[1] : clean;
    const session = state.attendanceSessions.find((s) => s.courseId === selectedCourseId && s.token.toUpperCase() === tokenPart);
    if (!session) return showToast('Invalid or expired QR session token.', 'error');

    const email = (state.currentUser?.email || '').toLowerCase();
    const already = state.attendanceRecords.some((r) => r.sessionId === session.id && (r.userEmail || '').toLowerCase() === email);
    if (already) return showToast('Attendance already recorded for this session.', 'info');

    await putItem('attendanceRecords', {
      id: uid('att'),
      courseId: selectedCourseId,
      sessionId: session.id,
      sessionLabel: session.label,
      token: session.token,
      userEmail: email,
      studentName: state.currentUser?.name || 'Student',
      checkedInAt: Date.now(),
    });
    await refreshData();
    showToast(`Attendance recorded for ${session.label}!`, 'success');
    render();
  };

  $('#qrCheckInForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await checkInWithPayload($('#qrTokenInput').value);
  });

  $('#startCameraQrBtn')?.addEventListener('click', async () => {
    try {
      if (!('BarcodeDetector' in window)) {
        return showToast('Camera QR detector not supported here; paste the QR token above.', 'info');
      }
      const detector = new BarcodeDetector({ formats: ['qr_code'] });
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      state.qrScannerStream = stream;
      const video = $('#qrVideoPreview');
      video.srcObject = stream;
      video.style.display = 'block';
      await video.play();

      const scan = async () => {
        if (!state.qrScannerStream) return;
        try {
          const codes = await detector.detect(video);
          if (codes.length && codes[0].rawValue) {
            stopQrScanner();
            await checkInWithPayload(codes[0].rawValue);
            return;
          }
        } catch {}
        state.qrScannerRaf = requestAnimationFrame(scan);
      };
      state.qrScannerRaf = requestAnimationFrame(scan);
    } catch {
      showToast('Could not access camera.', 'error');
    }
  });

  $('#stopCameraQrBtn')?.addEventListener('click', () => {
    stopQrScanner();
    const v = $('#qrVideoPreview');
    if (v) v.style.display = 'none';
  });
}

function renderDraftRubricList() {
  const list = $('#draftRubricList');
  if (!list) return;
  list.innerHTML = state.draftRubric.map((c, idx) => `
    <div class="rubric-item">
      <div class="rubric-item-head">
        <input type="text" class="rubric-title" data-idx="${idx}" value="${escapeHtml(c.title)}" />
        <input type="number" class="rubric-marks" data-idx="${idx}" min="1" max="100" value="${Number(c.maxMarks) || 5}" />
        <button type="button" class="btn btn-danger btn-sm rubric-remove" data-idx="${idx}">Remove</button>
      </div>
      <input type="text" class="rubric-steps" data-idx="${idx}" value="${escapeHtml(c.expectedSteps || '')}" />
    </div>
  `).join('');
  list.querySelectorAll('.rubric-title').forEach((el) => el.addEventListener('input', (e) => { state.draftRubric[Number(e.target.dataset.idx)].title = e.target.value; }));
  list.querySelectorAll('.rubric-marks').forEach((el) => el.addEventListener('input', (e) => { state.draftRubric[Number(e.target.dataset.idx)].maxMarks = Math.max(1, Number(e.target.value) || 1); }));
  list.querySelectorAll('.rubric-steps').forEach((el) => el.addEventListener('input', (e) => { state.draftRubric[Number(e.target.dataset.idx)].expectedSteps = e.target.value; }));
  list.querySelectorAll('.rubric-remove').forEach((el) => el.addEventListener('click', () => { state.draftRubric.splice(Number(el.dataset.idx), 1); renderDraftRubricList(); }));
}

function renderStudio(container) {
  if (!requireInstructor()) return;
  if (!state.draftRubric.length) {
    state.draftRubric = parseMarkingSchemeToCriteria('[C1 | 5 marks] Setup\n[C2 | 5 marks] Solution');
  }
  container.innerHTML = `
    <div class="grid-sidebar-layout">
      <div class="card">
        <div class="card-header"><h2 class="card-title">Add Exam Video to Course</h2></div>
        <form id="createExamForm">
          <div class="form-group">
            <label for="examCourseSelect">Parent Course (Fee covers this video)</label>
            <select id="examCourseSelect">
              ${state.courses.map((c) => `<option value="${c.id}" ${c.id === state.activeCourseId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
            </select>
          </div>
          <div class="form-group">
            <label for="examTitleInput">Exam / Video Title</label>
            <input type="text" id="examTitleInput" required />
          </div>
          <div class="form-group">
            <label for="examPromptInput">Assignment Prompt</label>
            <textarea id="examPromptInput" rows="3" required></textarea>
          </div>
          <div class="form-group">
            <label for="examSchemeInput">Marking Scheme Text</label>
            <textarea id="examSchemeInput" rows="3"></textarea>
          </div>
          <div class="form-group">
            <label class="dropzone" for="examVideoFile">
              <span id="examVideoFileName">Optional MP4/WebM video file</span>
              <input type="file" id="examVideoFile" accept="video/*" />
            </label>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-secondary" id="parseSchemeBtn">Parse Rubric</button>
            <button type="submit" class="btn btn-primary">Publish to Course</button>
          </div>
        </form>
      </div>
      <div class="card">
        <div class="card-header"><h2 class="card-title">Rubric Criteria</h2><button type="button" class="btn btn-secondary btn-sm" id="addRubricRowBtn">+ Add</button></div>
        <div id="draftRubricList"></div>
      </div>
    </div>
  `;
  renderDraftRubricList();
  $('#examVideoFile')?.addEventListener('change', (e) => {
    const f = e.target.files?.[0] || null;
    state.draftVideoFile = f;
    $('#examVideoFileName').textContent = f ? f.name : 'Optional MP4/WebM video file';
  });
  $('#addRubricRowBtn')?.addEventListener('click', () => {
    state.draftRubric.push({ id: uid('c'), title: `Criterion ${state.draftRubric.length + 1}`, maxMarks: 5, keywords: ['step'], expectedSteps: '', chapterTimestamp: state.draftRubric.length * 6 });
    renderDraftRubricList();
  });
  $('#parseSchemeBtn')?.addEventListener('click', () => { state.draftRubric = parseMarkingSchemeToCriteria($('#examSchemeInput').value); renderDraftRubricList(); });
  $('#createExamForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireInstructor()) return;
    const courseId = $('#examCourseSelect').value;
    const course = state.courses.find((c) => c.id === courseId);
    let videoBlobId = null;
    if (state.draftVideoFile) {
      videoBlobId = uid('vid');
      await saveBlob(videoBlobId, state.draftVideoFile, { name: state.draftVideoFile.name });
    }
    const rubricCriteria = state.draftRubric.length ? state.draftRubric : parseMarkingSchemeToCriteria($('#examSchemeInput').value);
    const exam = {
      id: uid('exam'),
      courseId,
      title: $('#examTitleInput').value.trim(),
      subject: course?.subject || 'General',
      level: 'IGCSE',
      dueDate: '2027-02-01',
      releaseRubricToStudents: true,
      description: $('#examPromptInput').value.trim().slice(0, 140),
      assignmentPrompt: $('#examPromptInput').value.trim(),
      videoMeta: { blobId: videoBlobId, isSampleWhiteboard: !videoBlobId, fileName: state.draftVideoFile?.name || 'sample_walkthrough.webm', durationSec: 24 },
      chapters: rubricCriteria.map((c, idx) => ({ timeSec: idx * 6, label: c.title })),
      markingSchemeText: $('#examSchemeInput').value.trim(),
      rubricCriteria,
      createdAt: Date.now(),
    };
    await putItem('exams', exam);
    state.draftRubric = [];
    state.draftVideoFile = null;
    await refreshData();
    state.activeCourseId = courseId;
    state.activeExamId = exam.id;
    state.route = 'player';
    showToast('Exam video added to course.', 'success');
    render();
  });
}

async function renderPlayerAndSubmit(container) {
  if (isParent()) return (container.innerHTML = `<div class="card"><p class="muted">Parent accounts are read-only.</p></div>`);
  const unlockedExams = state.exams.filter((e) => isExamUnlocked(e));
  const exam = unlockedExams.find((e) => e.id === state.activeExamId) || unlockedExams[0];
  if (!exam) {
    container.innerHTML = `
      <div class="card" style="text-align:center;padding:34px 20px;">
        <h2>No Unlocked Videos</h2>
        <p class="muted">Enroll in a course first to unlock all bundled videos.</p>
        <button type="button" class="btn btn-success" id="goCoursesFromPlayerBtn">Browse Courses</button>
      </div>`;
    $('#goCoursesFromPlayerBtn')?.addEventListener('click', () => { state.route = 'courses'; render(); });
    return;
  }
  state.activeExamId = exam.id;

  const defaultName = state.currentUser?.name || getSettings().studentName || 'Student';
  const defaultEmail = (state.currentUser?.email || '').toLowerCase();

  container.innerHTML = `
    <div class="utility-bar">
      <select id="playerExamSelect">
        ${unlockedExams.map((e) => `<option value="${e.id}" ${e.id === exam.id ? 'selected' : ''}>${escapeHtml(e.title)}</option>`).join('')}
      </select>
      <span class="badge badge-success">Enrolled &amp; Unlocked</span>
    </div>
    <div class="grid-sidebar-layout">
      <div>
        <div class="video-stage" id="videoStageContainer"></div>
        <div class="card" style="margin-top:18px;">
          <div class="card-header"><h2 class="card-title">Submit Attempt for AI Rubric Grading</h2></div>
          <p class="muted">${escapeHtml(exam.assignmentPrompt || '')}</p>
          <form id="submitAttemptForm">
            <div class="form-group"><label>Student Name</label><input type="text" id="attemptStudentName" value="${escapeHtml(defaultName)}" required /></div>
            <div class="form-group"><label>Answer</label><textarea id="attemptAnswerText" rows="4"></textarea></div>
            <button type="submit" class="btn btn-primary">Submit &amp; Grade</button>
          </form>
        </div>
      </div>
      <div class="card">
        <div class="card-header"><h2 class="card-title">Chapters</h2></div>
        <div class="chapter-list">
          ${(exam.chapters || []).map((ch) => `<button type="button" class="chapter-btn" data-seek="${ch.timeSec}"><span class="chapter-time">${formatTime(ch.timeSec)}</span><span>${escapeHtml(ch.label)}</span></button>`).join('')}
        </div>
      </div>
    </div>
  `;

  cleanupPlayer();
  const stage = $('#videoStageContainer');
  const blobRec = exam.videoMeta?.blobId ? await getBlobRecord(exam.videoMeta.blobId) : null;
  if (blobRec?.blob) {
    const url = URL.createObjectURL(blobRec.blob);
    state.activeBlobUrl = url;
    stage.innerHTML = `<video id="realVideoEl" src="${url}" controls style="width:100%;max-height:440px;display:block;"></video>`;
    const vid = $('#realVideoEl');
    state.playerController = { seekTo(sec) { vid.currentTime = sec; vid.play().catch(() => {}); }, getCurrentTime() { return vid.currentTime || 0; }, setPlaybackRate(r) { vid.playbackRate = r; }, destroy() { vid.pause(); } };
  } else {
    state.playerController = createSampleWhiteboardPlayer(stage, exam);
  }
  $('#playerExamSelect')?.addEventListener('change', (e) => { state.activeExamId = e.target.value; render(); });
  container.querySelectorAll('[data-seek]').forEach((btn) => btn.addEventListener('click', () => state.playerController?.seekTo(Number(btn.dataset.seek))));
  $('#submitAttemptForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const sub = {
      id: uid('sub'),
      examId: exam.id,
      studentName: $('#attemptStudentName').value.trim() || defaultName,
      studentEmail: defaultEmail,
      answerText: $('#attemptAnswerText').value.trim(),
      submittedAt: Date.now(),
      status: 'pending',
      gradingResult: null,
    };
    sub.gradingResult = await gradeSubmissionWithAI(exam, sub, null);
    sub.status = 'ai_graded';
    await putItem('submissions', sub);
    await refreshData();
    showToast(`Graded: ${sub.gradingResult.totalScore}/${sub.gradingResult.maxScore}`, 'success');
    render();
  });
}

function renderGradingQueue(container) {
  if (!requireInstructor()) return;
  const examMap = new Map(state.exams.map((e) => [e.id, e]));
  const items = state.submissions.filter((s) => state.queueFilter === 'all' || s.status === state.queueFilter);
  const selected = items.find((s) => s.id === state.activeSubmissionId) || items[0] || null;
  if (selected) state.activeSubmissionId = selected.id;
  container.innerHTML = `
    <div class="utility-bar">
      <div style="display:flex;gap:8px;">
        ${['all', 'pending', 'ai_graded', 'approved'].map((f) => `<button type="button" class="btn btn-sm ${state.queueFilter === f ? 'btn-primary' : 'btn-secondary'}" data-qfilter="${f}">${f}</button>`).join('')}
      </div>
      <button type="button" class="btn btn-secondary btn-sm" id="exportCsvQueueBtn">Export CSV</button>
    </div>
    <div class="grid-sidebar-layout">
      <div class="card"><table><thead><tr><th>Student</th><th>Exam</th><th>Score</th><th>Status</th></tr></thead><tbody>
        ${items.map((s) => `<tr data-sub-row="${s.id}" style="cursor:pointer;"><td>${escapeHtml(s.studentName)}</td><td>${escapeHtml((examMap.get(s.examId)?.title || '').slice(0, 28))}</td><td>${s.gradingResult ? `${s.gradingResult.totalScore}/${s.gradingResult.maxScore}` : '—'}</td><td>${statusBadge(s.status)}</td></tr>`).join('')}
      </tbody></table></div>
      <div class="card">${selected ? `<h3>${escapeHtml(selected.studentName)}</h3><p>${escapeHtml(selected.answerText || '')}</p><button type="button" class="btn btn-success" id="approveSubBtn">Approve Grade</button>` : `<p class="muted">No submission selected.</p>`}</div>
    </div>
  `;
  container.querySelectorAll('[data-qfilter]').forEach((b) => b.addEventListener('click', () => { state.queueFilter = b.dataset.qfilter; render(); }));
  container.querySelectorAll('[data-sub-row]').forEach((tr) => tr.addEventListener('click', () => { state.activeSubmissionId = tr.dataset.subRow; render(); }));
  $('#exportCsvQueueBtn')?.addEventListener('click', exportGradebookCsv);
  $('#approveSubBtn')?.addEventListener('click', async () => {
    if (!requireInstructor() || !selected) return;
    selected.status = 'approved';
    await putItem('submissions', selected);
    await refreshData();
    showToast('Approved.', 'success');
    render();
  });
}

function renderAnalytics(container) {
  if (!requireInstructor()) return;
  container.innerHTML = `<div class="grid-2"><div class="card"><div id="analyticsDist"></div></div><div class="card"><div id="analyticsMastery"></div></div></div>`;
  renderScoreDistributionChart($('#analyticsDist'), state.submissions);
  renderCriteriaMasteryBars($('#analyticsMastery'), state.submissions, state.exams);
}

function renderStudentGrades(container) {
  const examMap = new Map(state.exams.map((e) => [e.id, e]));
  const subs = getScopedSubmissions();
  container.innerHTML = `<div class="card"><table><thead><tr><th>Exam</th><th>Student</th><th>Score</th><th>Status</th></tr></thead><tbody>
    ${subs.map((s) => `<tr><td>${escapeHtml(examMap.get(s.examId)?.title || s.examId)}</td><td>${escapeHtml(s.studentName)}</td><td>${s.gradingResult ? `${s.gradingResult.totalScore}/${s.gradingResult.maxScore}` : '—'}</td><td>${statusBadge(s.status)}</td></tr>`).join('') || `<tr><td colspan="4" class="muted">No graded submissions yet.</td></tr>`}
  </tbody></table></div>`;
}

function renderMeetings(container) {
  const enrolledIds = getEnrolledCourseIds();
  const visibleMeetings = isInstructor()
    ? state.meetings
    : state.meetings.filter((m) => enrolledIds.has(m.courseId));

  container.innerHTML = `
    <div class="grid-sidebar-layout">
      <div class="card">${visibleMeetings.map((m) => `<div style="padding:10px 0;border-bottom:1px solid var(--border);"><strong>${escapeHtml(m.title)}</strong> <a class="btn btn-primary btn-sm" href="${escapeHtml(m.joinUrl)}" target="_blank">Join</a></div>`).join('') || `<p class="muted">Enroll in a course to see its live meetings.</p>`}</div>
      ${isInstructor() ? `<div class="card"><form id="createMeetingForm"><div class="form-group"><label>Title</label><input type="text" id="meetingTitleInput" required /></div><button class="btn btn-primary full-width" type="submit">Create Jitsi Room</button></form></div>` : ''}
    </div>`;
  $('#createMeetingForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!requireInstructor()) return;
    await putItem('meetings', { id: uid('mtg'), courseId: state.activeCourseId, title: $('#meetingTitleInput').value.trim(), hostName: state.currentUser?.name || 'Instructor', joinUrl: `https://meet.jit.si/IGPulse_${uid('r').replace(/\W/g, '')}`, createdAt: Date.now() });
    await refreshData();
    render();
  });
}

function renderChat(container) {
  const enrolledCourses = isInstructor()
    ? state.courses
    : state.courses.filter((c) => isEnrolledInCourse(c.id));

  if (!enrolledCourses.length) {
    container.innerHTML = `<div class="card"><p class="muted">Enroll in a course first to access its class chat.</p></div>`;
    return;
  }

  const courseId = enrolledCourses.some((c) => c.id === state.activeCourseId)
    ? state.activeCourseId
    : enrolledCourses[0].id;
  const thread = state.messages.filter((m) => m.courseId === courseId);

  container.innerHTML = `
    <div class="utility-bar">
      <label for="chatCourseSelect"><strong>Course Chat:</strong></label>
      <select id="chatCourseSelect">
        ${enrolledCourses.map((c) => `<option value="${c.id}" ${c.id === courseId ? 'selected' : ''}>${escapeHtml(c.title)}</option>`).join('')}
      </select>
    </div>
    <div class="card">
      <div class="tutor-thread">${thread.map((m) => `<div class="tutor-msg ${m.senderRole === state.role ? 'user' : 'ai'}"><strong>${escapeHtml(m.senderName)}:</strong> ${escapeHtml(m.text)}</div>`).join('') || `<p class="muted">No messages yet.</p>`}</div>
      ${!isParent() ? `<form id="classChatForm" style="display:flex;gap:8px;"><input type="text" id="chatMsgInput" required style="flex:1;padding:10px;border-radius:9px;border:1px solid var(--border);" /><button class="btn btn-primary" type="submit">Send</button></form>` : `<p class="muted">Parent view is read-only.</p>`}
    </div>`;
  $('#chatCourseSelect')?.addEventListener('change', (e) => { state.activeCourseId = e.target.value; render(); });
  $('#classChatForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await putItem('messages', { id: uid('msg'), courseId, senderName: state.currentUser?.name || 'User', senderRole: state.currentUser?.role || 'student', text: $('#chatMsgInput').value.trim(), createdAt: Date.now() });
    await refreshData();
    render();
  });
}

function renderContact(container) {
  container.innerHTML = `<div class="card"><form id="contactForm"><div class="form-group"><label>Subject</label><input type="text" id="contactSubject" required /></div><div class="form-group"><label>Message</label><textarea id="contactMessage" rows="4" required></textarea></div><button class="btn btn-primary" type="submit">Send</button></form></div>`;
  $('#contactForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    await putItem('supportTickets', { id: uid('tkt'), name: state.currentUser?.name || 'User', email: state.currentUser?.email || '', subject: $('#contactSubject').value.trim(), message: $('#contactMessage').value.trim(), createdAt: Date.now() });
    showToast('Sent.', 'success');
    render();
  });
}

function render() {
  const instructorOnlyRoutes = ['studio', 'queue', 'analytics'];
  const parentBlockedRoutes = ['studio', 'queue', 'analytics', 'exams', 'player'];
  if (!isInstructor() && instructorOnlyRoutes.includes(state.route)) state.route = 'overview';
  if (isParent() && parentBlockedRoutes.includes(state.route)) state.route = 'overview';

  syncLockedRoleUI();
  renderSidebarNav();
  syncHeaderTitle();

  const main = $('#mainContent');
  if (!main) return;

  if (state.route === 'overview') renderOverview(main);
  else if (state.route === 'courses') renderCourses(main);
  else if (state.route === 'exams') renderExamsGrid(main);
  else if (state.route === 'studio') renderStudio(main);
  else if (state.route === 'queue') renderGradingQueue(main);
  else if (state.route === 'analytics') renderAnalytics(main);
  else if (state.route === 'player') renderPlayerAndSubmit(main);
  else if (state.route === 'grades') renderStudentGrades(main);
  else if (state.route === 'attendance') renderAttendance(main);
  else if (state.route === 'meetings') renderMeetings(main);
  else if (state.route === 'chat') renderChat(main);
  else if (state.route === 'contact') renderContact(main);
}

function initAuthEvents() {
  $('#tabLoginBtn')?.addEventListener('click', () => showAuthOverlay('login'));
  $('#tabRegisterBtn')?.addEventListener('click', () => showAuthOverlay('register'));
  $('#authRole')?.addEventListener('change', () => syncAuthModeUI());

  $('#authForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    setAuthError('');
    const email = $('#authEmail').value.trim().toLowerCase();
    const password = $('#authPassword').value;
    const users = getUsers();
    const hash = await sha256Hex(password);

    if (state.authMode === 'register') {
      const name = $('#authName').value.trim();
      const rawRole = $('#authRole').value;
      const role = rawRole === 'instructor' ? 'instructor' : rawRole === 'parent' ? 'parent' : 'student';
      const linkedStudentEmail = role === 'parent'
        ? ($('#authLinkedStudentEmail')?.value || '').trim().toLowerCase()
        : '';

      if (!name) return setAuthError('Please enter your full name.');
      if (role === 'parent' && !linkedStudentEmail) {
        return setAuthError('Please enter the linked student email address.');
      }
      if (users.some((u) => u.email === email)) return setAuthError('Account already exists.');

      const user = { id: uid('usr'), name, email, role, linkedStudentEmail, passwordHash: hash };
      users.push(user);
      saveUsers(users);
      setSession({ userId: user.id });
      state.currentUser = user;
      state.role = user.role;
      state.route = 'overview';
      updateUserBadge();
      hideAuthOverlay();
      render();
      return;
    }

    const user = users.find((u) => u.email === email && u.passwordHash === hash);
    if (!user) return setAuthError('Invalid email or password.');
    setSession({ userId: user.id });
    state.currentUser = user;
    state.role = user.role;
    state.route = 'overview';
    updateUserBadge();
    hideAuthOverlay();
    render();
  });

  $('#logoutBtn')?.addEventListener('click', () => {
    setSession(null);
    state.currentUser = null;
    state.role = 'student';
    state.route = 'overview';
    updateUserBadge();
    syncLockedRoleUI();
    showAuthOverlay('login');
  });
}

function initGlobalEvents() {
  $('#globalSearchInput')?.addEventListener('input', (e) => { state.search = e.target.value; render(); });
  $('#themeToggleBtn')?.addEventListener('click', () => applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark'));
  $('#primaryActionBtn')?.addEventListener('click', () => {
    state.route = isInstructor() ? 'courses' : isParent() ? 'grades' : 'attendance';
    render();
  });
  $('#mobileMenuBtn')?.addEventListener('click', () => $('.sidebar')?.classList.toggle('open'));

  $('#visaCheckoutForm')?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (isParent()) return showToast('Parent accounts cannot enroll.', 'error');
    const course = state.checkoutCourse;
    if (!course) return;
    const rawNum = $('#cardNumberInput').value.replace(/\D/g, '');
    if (rawNum.length < 13) return showToast('Enter a valid Visa card number.', 'error');

    const userEmail = (state.currentUser?.email || 'guest').toLowerCase();
    const price = Number(course.priceEgp) || DEFAULT_COURSE_PRICE_EGP;

    await putItem('payments', {
      id: uid('pay'),
      courseId: course.id,
      userEmail,
      cardLast4: rawNum.slice(-4),
      amountEgp: price,
      paidAt: Date.now(),
    });
    await putItem('enrollments', {
      id: uid('enr'),
      courseId: course.id,
      userEmail,
      studentName: state.currentUser?.name || 'Student',
      enrolledAt: Date.now(),
    });
    await refreshData();
    $('#checkoutModal')?.classList.add('hidden');
    state.activeCourseId = course.id;
    state.route = 'exams';
    showToast(`Enrolled in ${course.title}! All videos, QR attendance & chat unlocked.`, 'success');
    render();
  });

  const openSettings = () => {
    const s = getSettings();
    $('#geminiApiKeyInput').value = s.geminiApiKey || '';
    $('#geminiModelSelect').value = s.model || 'gemini-4-hydrogen';
    $('#gradingStrictnessSelect').value = s.strictness || 'balanced';
    $('#studentNameInput').value = s.studentName || '';
    $('#settingsModal')?.classList.remove('hidden');
  };
  $('#openSettingsBtn')?.addEventListener('click', openSettings);
  $('#aiStatusPill')?.addEventListener('click', openSettings);
  document.querySelectorAll('[data-close-modal]').forEach((btn) => btn.addEventListener('click', () => document.getElementById(btn.dataset.closeModal)?.classList.add('hidden')));
  $('#saveSettingsBtn')?.addEventListener('click', () => {
    saveSettings({ geminiApiKey: $('#geminiApiKeyInput').value.trim(), model: $('#geminiModelSelect').value, strictness: $('#gradingStrictnessSelect').value, studentName: $('#studentNameInput').value.trim() || 'Student' });
    syncAiStatusPill();
    $('#settingsModal')?.classList.add('hidden');
    render();
  });
  $('#resetDemoDataBtn')?.addEventListener('click', async () => {
    await ensureSeeded(true);
    await refreshData();
    $('#settingsModal')?.classList.add('hidden');
    render();
  });
}

async function boot() {
  applyTheme(getSettings().theme);
  syncAiStatusPill();
  await ensureSeeded(false);
  await refreshData();
  initAuthEvents();
  initGlobalEvents();

  const session = getSession();
  const users = getUsers();
  const activeUser = session ? users.find((u) => u.id === session.userId) : null;
  if (activeUser) {
    state.currentUser = activeUser;
    state.role = activeUser.role;
    updateUserBadge();
    hideAuthOverlay();
    render();
  } else {
    state.role = 'student';
    updateUserBadge();
    render();
    showAuthOverlay(users.length ? 'login' : 'register');
  }
}

boot();