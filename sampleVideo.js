export function formatTime(seconds = 0) {
  const sec = Math.max(0, Math.floor(Number(seconds) || 0));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export function createSampleWhiteboardPlayer(containerEl, exam) {
  const duration = exam?.videoMeta?.durationSec || 24;
  const chapters = (exam?.chapters && exam.chapters.length)
    ? exam.chapters
    : [
        { timeSec: 0, label: 'Problem Overview' },
        { timeSec: 8, label: 'Core Method & Setup' },
        { timeSec: 16, label: 'Step-by-Step Solution' },
      ];

  containerEl.innerHTML = `
    <div style="position:relative;background:#0b1120;color:#f8fafc;">
      <canvas id="whiteboardCanvas" width="960" height="440" style="width:100%;display:block;"></canvas>
      <div style="padding:10px 16px;display:flex;align-items:center;gap:12px;background:#0f172a;border-top:1px solid rgba(255,255,255,0.08);">
        <button type="button" class="btn btn-primary btn-sm" id="wbPlayBtn">Play</button>
        <input type="range" id="wbScrubber" min="0" max="${duration}" step="0.1" value="0" style="flex:1;accent-color:#6366f1;cursor:pointer;" />
        <span id="wbTimeLabel" style="font-family:monospace;font-size:0.82rem;color:#cbd5e1;">00:00 / ${formatTime(duration)}</span>
      </div>
    </div>
  `;

  const canvas = containerEl.querySelector('#whiteboardCanvas');
  const ctx = canvas.getContext('2d');
  const playBtn = containerEl.querySelector('#wbPlayBtn');
  const scrubber = containerEl.querySelector('#wbScrubber');
  const timeLabel = containerEl.querySelector('#wbTimeLabel');

  let currentTime = 0;
  let playing = false;
  let playbackRate = 1;
  let rafId = null;
  let lastTs = null;

  function activeChapterAt(t) {
    let current = chapters[0];
    for (const ch of chapters) {
      if (t >= ch.timeSec) current = ch;
    }
    return current;
  }

  function drawFrame(t) {
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const grad = ctx.createLinearGradient(0, 0, w, h);
    grad.addColorStop(0, '#0f172a');
    grad.addColorStop(1, '#1e1b4b');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Subtle whiteboard grid
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.10)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 40) {
      ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    }
    for (let y = 0; y < h; y += 40) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
    }

    const ch = activeChapterAt(t);
    const progress = Math.min(1, t / duration);

    // Header pill
    ctx.fillStyle = 'rgba(99, 102, 241, 0.28)';
    ctx.fillRect(36, 30, 360, 34);
    ctx.fillStyle = '#c7d2fe';
    ctx.font = '600 15px Inter, system-ui, sans-serif';
    ctx.fillText(`SAMPLE WALKTHROUGH • ${exam.subject.toUpperCase()}`, 50, 52);

    // Exam title
    ctx.fillStyle = '#ffffff';
    ctx.font = '700 26px Inter, system-ui, sans-serif';
    ctx.fillText(exam.title.slice(0, 62), 36, 108);

    // Active chapter card
    ctx.fillStyle = 'rgba(15, 23, 42, 0.72)';
    ctx.fillRect(36, 140, w - 72, 195);
    ctx.strokeStyle = 'rgba(129, 140, 248, 0.45)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(36, 140, w - 72, 195);

    ctx.fillStyle = '#38bdf8';
    ctx.font = '700 16px monospace';
    ctx.fillText(`CHAPTER @ ${formatTime(ch.timeSec)}`, 60, 178);

    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 24px Inter, system-ui, sans-serif';
    ctx.fillText(ch.label, 60, 216);

    // Animated step lines
    const steps = (exam.rubricCriteria || []).map((c) => `${c.title}: ${c.expectedSteps}`);
    const visibleCount = Math.max(1, Math.ceil(progress * Math.max(1, steps.length)));
    ctx.fillStyle = '#cbd5e1';
    ctx.font = '16px Inter, system-ui, sans-serif';
    steps.slice(0, visibleCount).slice(0, 3).forEach((line, idx) => {
      ctx.fillText(`• ${line.slice(0, 88)}`, 60, 256 + idx * 28);
    });

    // Bottom progress bar
    ctx.fillStyle = 'rgba(255,255,255,0.14)';
    ctx.fillRect(36, h - 54, w - 72, 10);
    ctx.fillStyle = '#6366f1';
    ctx.fillRect(36, h - 54, (w - 72) * progress, 10);

    scrubber.value = String(t);
    timeLabel.textContent = `${formatTime(t)} / ${formatTime(duration)}`;

    // Highlight active chapter button in DOM if present
    document.querySelectorAll('.chapter-btn[data-seek]').forEach((btn) => {
      const seekSec = Number(btn.dataset.seek);
      btn.classList.toggle('active', ch && seekSec === ch.timeSec);
    });
  }

  function tick(ts) {
    if (!playing) return;
    if (lastTs != null) {
      const dt = ((ts - lastTs) / 1000) * playbackRate;
      currentTime += dt;
      if (currentTime >= duration) {
        currentTime = duration;
        playing = false;
        playBtn.textContent = 'Play';
      }
      drawFrame(currentTime);
    }
    lastTs = ts;
    if (playing) rafId = requestAnimationFrame(tick);
  }

  playBtn.addEventListener('click', () => {
    playing = !playing;
    playBtn.textContent = playing ? 'Pause' : 'Play';
    lastTs = null;
    if (playing) rafId = requestAnimationFrame(tick);
  });

  scrubber.addEventListener('input', () => {
    currentTime = Number(scrubber.value);
    drawFrame(currentTime);
  });

  drawFrame(0);

  return {
    seekTo(sec) {
      currentTime = Math.max(0, Math.min(duration, Number(sec) || 0));
      drawFrame(currentTime);
    },
    getCurrentTime() {
      return currentTime;
    },
    setPlaybackRate(rate) {
      playbackRate = Number(rate) || 1;
    },
    destroy() {
      playing = false;
      if (rafId) cancelAnimationFrame(rafId);
    },
  };
}