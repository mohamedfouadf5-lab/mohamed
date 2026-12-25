export function renderScoreDistributionChart(containerEl, submissions = []) {
  if (!containerEl) return;

  const buckets = [
    { label: '0–49%', count: 0, color: '#ef4444' },
    { label: '50–69%', count: 0, color: '#f59e0b' },
    { label: '70–84%', count: 0, color: '#0ea5e9' },
    { label: '85–100%', count: 0, color: '#10b981' },
  ];

  const graded = submissions.filter((s) => s.gradingResult && typeof s.gradingResult.percentage === 'number');
  for (const s of graded) {
    const pct = s.gradingResult.percentage;
    if (pct < 50) buckets[0].count += 1;
    else if (pct < 70) buckets[1].count += 1;
    else if (pct < 85) buckets[2].count += 1;
    else buckets[3].count += 1;
  }

  const maxCount = Math.max(1, ...buckets.map((b) => b.count));

  containerEl.innerHTML = `
    <div style="display:grid;gap:12px;">
      ${buckets.map((b) => {
        const widthPct = Math.round((b.count / maxCount) * 100);
        return `
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-bottom:4px;">
              <strong>${b.label}</strong>
              <span class="muted">${b.count} submission${b.count === 1 ? '' : 's'}</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${widthPct}%;background:${b.color};"></div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderCriteriaMasteryBars(containerEl, submissions = [], exams = []) {
  if (!containerEl) return;

  const examMap = new Map(exams.map((e) => [e.id, e]));
  const stats = new Map();

  for (const sub of submissions) {
    const breakdown = sub.gradingResult?.criteriaBreakdown || [];
    const exam = examMap.get(sub.examId);
    for (const item of breakdown) {
      const key = `${exam?.subject || 'General'}: ${item.title}`;
      const maxMarks = Number(item.maxMarks) || 1;
      const awarded = Number(item.awarded) || 0;
      const prev = stats.get(key) || { label: key, earned: 0, possible: 0 };
      prev.earned += awarded;
      prev.possible += maxMarks;
      stats.set(key, prev);
    }
  }

  const rows = Array.from(stats.values()).slice(0, 6);
  if (!rows.length) {
    containerEl.innerHTML = `<p class="muted">Grade submissions to visualize rubric mastery by criterion.</p>`;
    return;
  }

  containerEl.innerHTML = `
    <div style="display:grid;gap:12px;">
      ${rows.map((r) => {
        const pct = r.possible > 0 ? Math.round((r.earned / r.possible) * 100) : 0;
        const color = pct >= 80 ? '#10b981' : pct >= 60 ? '#4f46e5' : '#f59e0b';
        return `
          <div>
            <div style="display:flex;justify-content:space-between;font-size:0.84rem;margin-bottom:4px;">
              <span>${escapeHtml(r.label)}</span>
              <strong>${pct}%</strong>
            </div>
            <div class="progress-track">
              <div class="progress-fill" style="width:${pct}%;background:${color};"></div>
            </div>
          </div>
        `;
      }).join('')}
    </div>
  `;
}

export function renderWeakestCriteriaSummary(containerEl, submissions = [], exams = []) {
  if (!containerEl) return;
  const examMap = new Map(exams.map((e) => [e.id, e]));
  const stats = new Map();

  for (const sub of submissions) {
    const breakdown = sub.gradingResult?.criteriaBreakdown || [];
    const exam = examMap.get(sub.examId);
    for (const item of breakdown) {
      const key = `${exam?.subject || 'General'}: ${item.title}`;
      const maxMarks = Number(item.maxMarks) || 1;
      const awarded = Number(item.awarded) || 0;
      const prev = stats.get(key) || { label: key, earned: 0, possible: 0 };
      prev.earned += awarded;
      prev.possible += maxMarks;
      stats.set(key, prev);
    }
  }

  const ranked = Array.from(stats.values())
    .map((r) => ({ ...r, pct: r.possible > 0 ? Math.round((r.earned / r.possible) * 100) : 100 }))
    .sort((a, b) => a.pct - b.pct)
    .slice(0, 3);

  if (!ranked.length) {
    containerEl.innerHTML = `<p class="muted">No graded criteria yet.</p>`;
    return;
  }

  containerEl.innerHTML = ranked.map((r) => `
    <div style="display:flex;justify-content:space-between;align-items:center;padding:8px 0;border-bottom:1px solid var(--border);font-size:0.86rem;">
      <span>${escapeHtml(r.label)}</span>
      <span class="badge ${r.pct < 70 ? 'badge-warning' : 'badge-success'}">${r.pct}% avg</span>
    </div>
  `).join('');
}

function escapeHtml(str = '') {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}