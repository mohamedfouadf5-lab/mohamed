import { getSettings } from './db.js';

function tokenize(text = '') {
  return String(text)
    .toLowerCase()
    .replace(/[^a-z0-9\s^=+\-*/().]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1);
}

function safeParseJson(text = '') {
  const cleaned = String(text)
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf('{');
    const end = cleaned.lastIndexOf('}');
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1));
    }
    throw new Error('Could not parse JSON response from Gemini.');
  }
}

export function parseMarkingSchemeToCriteria(schemeText = '') {
  const lines = String(schemeText)
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed = [];
  lines.forEach((line, idx) => {
    const bracketMatch = line.match(/^\[([^\]]+)\]\s*(.+)$/);
    const tag = bracketMatch ? bracketMatch[1] : `C${idx + 1}`;
    const body = bracketMatch ? bracketMatch[2] : line;

    const marksMatch = tag.match(/(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)/i)
      || body.match(/(\d+(?:\.\d+)?)\s*(?:marks?|pts?|points?)/i);
    const maxMarks = marksMatch ? Math.max(1, Number(marksMatch[1])) : 5;

    const [titlePart, restPart] = body.split(':');
    const title = (titlePart || `Criterion ${idx + 1}`).trim().slice(0, 70);
    const expectedSteps = (restPart || body).trim();

    const keywords = Array.from(new Set(
      tokenize(expectedSteps)
        .filter((t) => !['the', 'and', 'for', 'with', 'from', 'into', 'that', 'this', 'marks', 'mark'].includes(t))
    )).slice(0, 7);

    parsed.push({
      id: `c_${idx + 1}_${Date.now().toString(36).slice(-3)}`,
      title,
      maxMarks,
      keywords: keywords.length ? keywords : ['solution', 'steps'],
      expectedSteps,
      chapterTimestamp: idx * 6,
    });
  });

  if (parsed.length) return parsed;

  return [
    {
      id: 'c_default_1',
      title: 'Core Method & Setup',
      maxMarks: 5,
      keywords: ['method', 'formula', 'setup'],
      expectedSteps: 'State the core method clearly.',
      chapterTimestamp: 0,
    },
    {
      id: 'c_default_2',
      title: 'Execution & Final Answer',
      maxMarks: 5,
      keywords: ['result', 'answer', 'simplify'],
      expectedSteps: 'Complete derivation and verify final answer.',
      chapterTimestamp: 12,
    },
  ];
}

export function gradeLocallyWithRubric(exam, submission, strictness = 'balanced') {
  const criteria = (exam?.rubricCriteria && exam.rubricCriteria.length)
    ? exam.rubricCriteria
    : parseMarkingSchemeToCriteria(exam?.markingSchemeText || '');

  const answerText = String(submission?.answerText || '').trim();
  const hasAttachment = Boolean(submission?.attachmentMeta?.name);
  const answerTokens = new Set(tokenize(answerText));
  const answerLower = answerText.toLowerCase();

  const strictnessFactor = strictness === 'strict' ? 0.88 : strictness === 'lenient' ? 1.08 : 1.0;

  let totalScore = 0;
  let maxScore = 0;
  let weakestCriterion = null;
  let lowestRatio = 2;

  const criteriaBreakdown = criteria.map((c) => {
    const maxMarks = Math.max(1, Number(c.maxMarks) || 5);
    maxScore += maxMarks;

    const keywords = Array.isArray(c.keywords) && c.keywords.length
      ? c.keywords
      : tokenize(c.expectedSteps).slice(0, 5);

    let hits = 0;
    for (const kw of keywords) {
      const k = String(kw).toLowerCase().trim();
      if (!k) continue;
      if (answerLower.includes(k) || answerTokens.has(k)) hits += 1;
    }

    const ratio = keywords.length ? hits / keywords.length : (answerText.length > 25 ? 0.7 : 0.3);
    let scoreRatio = Math.min(1, ratio * 1.15 * strictnessFactor);

    if (!answerText && hasAttachment) {
      scoreRatio = 0.65 * strictnessFactor;
    } else if (!answerText) {
      scoreRatio = 0;
    } else if (answerText.length < 30 && hits === 0) {
      scoreRatio = Math.min(scoreRatio, 0.2);
    }

    const awarded = Math.round(scoreRatio * maxMarks * 2) / 2;
    totalScore += awarded;

    const fillRatio = awarded / maxMarks;
    if (fillRatio < lowestRatio) {
      lowestRatio = fillRatio;
      weakestCriterion = c;
    }

    const missing = keywords.filter((k) => !answerLower.includes(String(k).toLowerCase())).slice(0, 3);
    const feedback = awarded >= maxMarks * 0.85
      ? `Strong alignment with "${c.title}".`
      : missing.length
        ? `Partial credit. Review key concepts/steps: ${missing.join(', ')}.`
        : `Incomplete derivation for "${c.title}". Revisit the walkthrough chapter.`;

    return {
      id: c.id,
      title: c.title,
      awarded,
      maxMarks,
      feedback,
    };
  });

  const roundedTotal = Math.round(totalScore * 2) / 2;
  const percentage = maxScore > 0 ? Math.round((roundedTotal / maxScore) * 100) : 0;

  return {
    mode: 'Local Rubric Engine',
    totalScore: roundedTotal,
    maxScore,
    percentage,
    summary: answerText
      ? `Graded against ${criteria.length} rubric criteria (${strictness} mode). ${percentage >= 75 ? 'Solid conceptual mastery.' : 'Needs targeted review of missing steps.'}`
      : hasAttachment
        ? 'Attachment submitted; add typed working text for deeper automated step verification.'
        : 'No written answer provided.',
    suggestedTimestampSec: weakestCriterion?.chapterTimestamp ?? 0,
    instructorNote: '',
    criteriaBreakdown,
  };
}

async function fileToInlinePart(file) {
  const buf = await file.arrayBuffer();
  let binary = '';
  const bytes = new Uint8Array(buf);
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
  }
  return {
    inlineData: {
      mimeType: file.type || 'application/octet-stream',
      data: btoa(binary),
    },
  };
}

export async function gradeSubmissionWithAI(exam, submission, attachmentFile = null) {
  const settings = getSettings();
  if (!settings.geminiApiKey) {
    return gradeLocallyWithRubric(exam, submission, settings.strictness);
  }

  const criteriaSummary = (exam.rubricCriteria || [])
    .map((c, i) => `${i + 1}. [${c.id}] ${c.title} (${c.maxMarks} marks) — Expected: ${c.expectedSteps} (Chapter @ ${c.chapterTimestamp || 0}s)`)
    .join('\n');

  const prompt = [
    `You are an academic exam grader. Strictness mode: ${settings.strictness}.`,
    `Exam: ${exam.title} (${exam.subject})`,
    `Prompt: ${exam.assignmentPrompt}`,
    `Marking Scheme:\n${exam.markingSchemeText || ''}`,
    `Rubric Criteria:\n${criteriaSummary}`,
    `Student: ${submission.studentName}`,
    `Student Answer:\n${submission.answerText || '(attachment only)'}`,
    `Return valid JSON only with keys: totalScore, maxScore, percentage, summary, suggestedTimestampSec, criteriaBreakdown (array of {id, title, awarded, maxMarks, feedback}).`,
  ].join('\n');

  try {
    const model = settings.model || 'gemini-4-hydrogen';
    const parts = [{ text: prompt }];
    if (attachmentFile) {
      parts.push(await fileToInlinePart(attachmentFile));
    }

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.geminiApiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ parts }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    const parsed = safeParseJson(rawText);
    return {
      ...parsed,
      mode: `Gemini (${model})`,
      instructorNote: '',
    };
  } catch {
    return gradeLocallyWithRubric(exam, submission, settings.strictness);
  }
}

export async function generateRubricFromPrompt(subject, promptText, schemeText = '') {
  if (schemeText && schemeText.trim()) {
    return parseMarkingSchemeToCriteria(schemeText);
  }
  const base = String(promptText || '').trim();
  return [
    {
      id: `r1_${Date.now().toString(36).slice(-3)}`,
      title: `${subject} — Problem Formulation`,
      maxMarks: 5,
      keywords: ['given', 'formula', 'define'],
      expectedSteps: base ? `Identify key definitions for: ${base.slice(0, 90)}` : 'State governing principles.',
      chapterTimestamp: 0,
    },
    {
      id: `r2_${Date.now().toString(36).slice(-3)}`,
      title: `${subject} — Step-by-Step Solution`,
      maxMarks: 5,
      keywords: ['solve', 'substitute', 'derive'],
      expectedSteps: 'Show clean intermediate working.',
      chapterTimestamp: 8,
    },
    {
      id: `r3_${Date.now().toString(36).slice(-3)}`,
      title: `${subject} — Final Answer & Units`,
      maxMarks: 5,
      keywords: ['answer', 'final', 'units'],
      expectedSteps: 'Verify final numerical/symbolic answer.',
      chapterTimestamp: 16,
    },
  ];
}

export async function askTutorAboutExam(exam, question, history = []) {
  const settings = getSettings();
  const apiKey = (settings.geminiApiKey || '').trim();
  const fallback = {
    reply: `For "${exam.title}", check the chapters first (${(exam.chapters || []).map((c) => c.label).join(' → ') || 'core steps'}). Try writing the formula before plugging in numbers.`,
  };
  if (!apiKey) return fallback;

  try {
    const model = settings.model || 'gemini-4-hydrogen';
    const historyText = (history || [])
      .slice(-6)
      .map((m) => `${m.role === 'user' ? 'Student' : 'Tutor'}: ${m.text}`)
      .join('\n');

    const res = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              parts: [
                {
                  text: `You are a concise exam tutor for "${exam.title}". Prompt: ${exam.assignmentPrompt || ''}.\n${historyText}\nQuestion: ${question}`,
                },
              ],
            },
          ],
        }),
      }
    );
    if (!res.ok) return fallback;
    const data = await res.json();
    const reply = data?.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
    return { reply: reply || fallback.reply };
  } catch {
    return fallback;
  }
}