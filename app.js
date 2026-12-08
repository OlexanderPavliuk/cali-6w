(() => {
  'use strict';

  const PROGRAM = window.CALI_PROGRAM;
  const STORAGE_KEY = 'cali6w_tracker_v1';

  // ==================== STATE & PERSISTENCE ====================
  function todayISO() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function formatDateShort(iso) {
    if (!iso) return '';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    return `${parts[2]}.${parts[1]}`;
  }

  function formatDateFull(iso) {
    if (!iso) return '';
    const parts = iso.split('-');
    if (parts.length !== 3) return iso;
    return `${parts[2]}.${parts[1]}.${parts[0]}`;
  }

  function defaultState() {
    return {
      schemaVersion: PROGRAM.schemaVersion,
      currentWeek: 1,
      settings: {
        autoRest: true,
        soundEnabled: true,
        stopwatchDelay: true
      },
      sessions: [],
      activeWorkout: null,
      controlTests: PROGRAM.initialControlTests.map(t => ({ ...t }))
    };
  }

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const parsed = JSON.parse(raw);
      const base = defaultState();
      return {
        ...base,
        ...parsed,
        settings: { ...base.settings, ...(parsed.settings || {}) },
        sessions: Array.isArray(parsed.sessions) ? parsed.sessions : [],
        controlTests: Array.isArray(parsed.controlTests) && parsed.controlTests.length > 0
          ? parsed.controlTests
          : base.controlTests
      };
    } catch {
      return defaultState();
    }
  }

  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (err) {
      console.error('Failed saving state:', err);
    }
  }

  // Ephemeral UI state (not persisted)
  const ui = {
    tab: 'home',
    progressSubtab: 'analytics',
    chartExerciseId: 'towel_pullups',
    chartMetric: 'best', // 'best' | 'volume'
    exportScope: 'last', // 'last' | 'week' | 'cycle'
    exportWeek: state.currentWeek,
    exportSessionId: '',
    exportIncludePrompt: true,
    exportIncludeProfile: true,
    exportIncludeDelta: true,
    warmupExpanded: true,
    focusedExId: null,
    openNoteExIds: {},
    deferredInstallPrompt: null,
    wakeLock: null,
    wakeLockWanted: false
  };

  // ==================== AUDIO & HAPTICS (ANDROID CHROME) ====================
  let audioCtx = null;

  function ensureAudioCtx() {
    if (!state.settings.soundEnabled) return null;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return null;
      if (!audioCtx) audioCtx = new Ctx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      return audioCtx;
    } catch {
      return null;
    }
  }

  function playTone(freq, durationMs, gainVal = 0.14, delayMs = 0) {
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    try {
      const start = ctx.currentTime + delayMs / 1000;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(gainVal, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + durationMs / 1000);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + durationMs / 1000 + 0.02);
    } catch { /* ignore */ }
  }

  function vibrate(pattern) {
    if (!state.settings.soundEnabled) return;
    if (navigator.vibrate) {
      try { navigator.vibrate(pattern); } catch { /* ignore */ }
    }
  }

  function cueSetLogged() {
    vibrate(35);
    playTone(540, 75, 0.09);
  }

  function cueCountdownTick(isGo = false) {
    if (isGo) {
      vibrate([80, 40, 120]);
      playTone(920, 180, 0.16);
    } else {
      vibrate(25);
      playTone(520, 70, 0.1);
    }
  }

  function cueRestFinished() {
    vibrate([220, 100, 220, 100, 420]);
    playTone(740, 140, 0.18, 0);
    playTone(740, 140, 0.18, 210);
    playTone(988, 320, 0.2, 420);
  }

  // ==================== WAKE LOCK ====================
  async function requestWakeLock(silent = false) {
    if (!('wakeLock' in navigator)) {
      if (!silent) showToast('Wake Lock is not supported in this browser');
      return false;
    }
    try {
      if (ui.wakeLock) return true;
      ui.wakeLock = await navigator.wakeLock.request('screen');
      ui.wakeLock.addEventListener('release', () => {
        ui.wakeLock = null;
        updateWakeLockUI();
      });
      updateWakeLockUI();
      return true;
    } catch {
      if (!silent) showToast('Could not enable Awake mode');
      updateWakeLockUI();
      return false;
    }
  }

  async function releaseWakeLock() {
    if (ui.wakeLock) {
      try { await ui.wakeLock.release(); } catch { /* ignore */ }
      ui.wakeLock = null;
    }
    updateWakeLockUI();
  }

  function updateWakeLockUI() {
    const btn = document.getElementById('btnWakeLock');
    const lbl = document.getElementById('wakeLockLabel');
    if (!btn) return;
    const active = Boolean(ui.wakeLock);
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    if (lbl) lbl.textContent = active ? 'On' : 'Awake';
  }

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      if (ui.wakeLockWanted && !ui.wakeLock) requestWakeLock(true);
      tickRestTimer();
    }
  });

  // ==================== REST TIMER (TIMESTAMP-SAFE) ====================
  const restTimer = {
    visible: false,
    running: false,
    finished: false,
    totalSec: 180,
    remainingMs: 180000,
    endAt: 0,
    intervalId: null
  };

  function formatMMSS(sec) {
    const s = Math.max(0, Math.ceil(sec));
    const m = Math.floor(s / 60);
    const rem = s % 60;
    return `${String(m).padStart(2, '0')}:${String(rem).padStart(2, '0')}`;
  }

  function startRestTimer(seconds, showBar = true) {
    if (typeof seconds === 'number' && seconds > 0) {
      restTimer.totalSec = seconds;
      restTimer.remainingMs = seconds * 1000;
    }
    if (restTimer.remainingMs <= 0) {
      restTimer.remainingMs = restTimer.totalSec * 1000;
    }
    restTimer.visible = showBar || restTimer.visible;
    restTimer.running = true;
    restTimer.finished = false;
    restTimer.endAt = Date.now() + restTimer.remainingMs;
    ensureRestInterval();
    updateRestTimerUI();
  }

  function pauseRestTimer() {
    if (!restTimer.running) return;
    restTimer.remainingMs = Math.max(0, restTimer.endAt - Date.now());
    restTimer.running = false;
    clearRestInterval();
    updateRestTimerUI();
  }

  function setRestPreset(sec) {
    restTimer.totalSec = sec;
    restTimer.remainingMs = sec * 1000;
    restTimer.finished = false;
    if (restTimer.running) {
      restTimer.endAt = Date.now() + restTimer.remainingMs;
    }
    updateRestTimerUI();
  }

  function adjustRestTimer(deltaSec) {
    const now = Date.now();
    let rem = restTimer.running ? Math.max(0, restTimer.endAt - now) : restTimer.remainingMs;
    rem = Math.max(0, rem + deltaSec * 1000);
    restTimer.remainingMs = rem;
    if (rem > restTimer.totalSec * 1000) {
      restTimer.totalSec = Math.ceil(rem / 1000);
    }
    restTimer.finished = false;
    if (restTimer.running) {
      restTimer.endAt = now + rem;
    }
    updateRestTimerUI();
  }

  function ensureRestInterval() {
    if (!restTimer.intervalId) {
      restTimer.intervalId = setInterval(tickRestTimer, 200);
    }
  }

  function clearRestInterval() {
    if (restTimer.intervalId) {
      clearInterval(restTimer.intervalId);
      restTimer.intervalId = null;
    }
  }

  function tickRestTimer() {
    if (!restTimer.running) return;
    const rem = restTimer.endAt - Date.now();
    if (rem <= 0) {
      restTimer.remainingMs = 0;
      restTimer.running = false;
      restTimer.finished = true;
      clearRestInterval();
      cueRestFinished();
      showToast('Rest complete — next set!');
    } else {
      restTimer.remainingMs = rem;
    }
    updateRestTimerUI();
  }

  function updateRestTimerUI() {
    const shell = document.getElementById('app');
    const bar = document.getElementById('restTimerBar');
    const clock = document.getElementById('restClockDisplay');
    const label = document.getElementById('restStatusLabel');
    const fill = document.getElementById('restProgressFill');
    const playBtn = document.getElementById('btnRestPlayPause');
    const topBadge = document.getElementById('topTimerBadge');
    const topBtn = document.getElementById('btnToggleRestBar');
    const soundBtn = document.getElementById('btnRestSound');
    const autoChk = document.getElementById('chkAutoRest');

    if (!bar) return;
    bar.classList.toggle('hidden', !restTimer.visible);
    bar.classList.toggle('running', restTimer.running);
    bar.classList.toggle('finished', restTimer.finished);
    shell.classList.toggle('has-rest-bar', restTimer.visible);

    const remSec = restTimer.remainingMs / 1000;
    const formatted = formatMMSS(remSec);
    clock.textContent = formatted;

    if (restTimer.finished) {
      label.textContent = 'GO';
      playBtn.textContent = 'Reset';
      playBtn.classList.remove('running');
    } else if (restTimer.running) {
      label.textContent = 'REST';
      playBtn.textContent = 'Pause';
      playBtn.classList.add('running');
    } else {
      label.textContent = 'READY';
      playBtn.textContent = 'Start';
      playBtn.classList.remove('running');
    }

    const ratio = restTimer.totalSec > 0 ? Math.min(1, Math.max(0, 1 - remSec / restTimer.totalSec)) : 0;
    fill.style.width = `${(ratio * 100).toFixed(1)}%`;

    if (topBtn && topBadge) {
      topBtn.classList.toggle('timer-running', restTimer.running || restTimer.finished);
      topBadge.textContent = restTimer.running ? formatted : (restTimer.finished ? 'GO!' : 'Rest');
    }

    bar.querySelectorAll('.rest-preset[data-rest-set]').forEach(btn => {
      btn.classList.toggle('active', Number(btn.dataset.restSet) === restTimer.totalSec);
    });

    if (soundBtn) soundBtn.textContent = state.settings.soundEnabled ? '🔊' : '🔇';
    if (autoChk) autoChk.checked = state.settings.autoRest;
  }

  // ==================== ISOMETRIC STOPWATCH (PER EXERCISE) ====================
  const sw = {
    exId: null,
    phase: 'idle', // 'idle' | 'countdown' | 'running'
    countdownSec: 3,
    countdownEndAt: 0,
    lastCountdownTick: 4,
    startAt: 0,
    elapsedMs: 0,
    intervalId: null
  };

  function stopStopwatch(applyToInput = false) {
    const activeExId = sw.exId;
    const finalSec = sw.phase === 'running' ? Math.max(1, Math.round((Date.now() - sw.startAt) / 1000)) : Math.round(sw.elapsedMs / 1000);
    if (sw.intervalId) {
      clearInterval(sw.intervalId);
      sw.intervalId = null;
    }
    sw.phase = 'idle';
    sw.elapsedMs = 0;

    if (applyToInput && activeExId && finalSec > 0 && state.activeWorkout) {
      const draft = getExerciseDraft(activeExId);
      if (draft.splitLR) {
        if (!draft.valL || draft.lastSide === 'R') {
          draft.valL = finalSec;
          draft.lastSide = 'L';
        } else {
          draft.valR = finalSec;
          draft.lastSide = 'R';
        }
      } else {
        draft.val = finalSec;
      }
      saveState();
      vibrate(45);
      playTone(660, 90, 0.12);
      showToast(`Captured ${finalSec}s into set input`);
      render();
      return;
    }
    updateStopwatchDOM();
  }

  function startStopwatch(exId) {
    if (sw.phase !== 'idle' && sw.exId !== exId) {
      stopStopwatch(false);
    }
    sw.exId = exId;
    ensureAudioCtx();
    if (!ui.wakeLock) requestWakeLock(true);

    if (state.settings.stopwatchDelay) {
      sw.phase = 'countdown';
      sw.countdownSec = 3;
      sw.countdownEndAt = Date.now() + 3000;
      sw.lastCountdownTick = 4;
      cueCountdownTick(false);
    } else {
      sw.phase = 'running';
      sw.startAt = Date.now();
      sw.elapsedMs = 0;
      cueCountdownTick(true);
    }

    if (sw.intervalId) clearInterval(sw.intervalId);
    sw.intervalId = setInterval(tickStopwatch, 80);
    updateStopwatchDOM();
  }

  function tickStopwatch() {
    const now = Date.now();
    if (sw.phase === 'countdown') {
      const remMs = sw.countdownEndAt - now;
      if (remMs <= 0) {
        sw.phase = 'running';
        sw.startAt = now;
        sw.elapsedMs = 0;
        cueCountdownTick(true);
      } else {
        const sec = Math.ceil(remMs / 1000);
        if (sec < sw.lastCountdownTick && sec > 0) {
          sw.lastCountdownTick = sec;
          cueCountdownTick(false);
        }
        sw.countdownSec = sec;
      }
    } else if (sw.phase === 'running') {
      sw.elapsedMs = now - sw.startAt;
    }
    updateStopwatchDOM();
  }

  function updateStopwatchDOM() {
    if (!sw.exId) return;
    const box = document.getElementById(`sw-box-${sw.exId}`);
    const clock = document.getElementById(`sw-clock-${sw.exId}`);
    const btn = document.getElementById(`sw-btn-${sw.exId}`);
    if (!box || !clock || !btn) return;

    box.classList.toggle('running', sw.phase !== 'idle');
    clock.classList.toggle('countdown', sw.phase === 'countdown');

    if (sw.phase === 'countdown') {
      clock.textContent = `GET SET · ${sw.countdownSec}`;
      btn.textContent = 'Cancel';
      btn.className = 'btn btn-secondary btn-sm';
    } else if (sw.phase === 'running') {
      clock.textContent = `${(sw.elapsedMs / 1000).toFixed(1)}s`;
      btn.textContent = 'Stop & Fill';
      btn.className = 'btn btn-primary btn-sm';
    } else {
      clock.textContent = '00.0s';
      btn.textContent = 'Start Hold';
      btn.className = 'btn btn-chalk btn-sm';
    }
  }

  // ==================== PROGRAM HELPERS ====================
  function getWeekInfo(weekNum) {
    return PROGRAM.weeks.find(w => w.num === Number(weekNum)) || PROGRAM.weeks[0];
  }

  function getDayById(dayId) {
    return PROGRAM.days.find(d => d.id === dayId) || PROGRAM.days[0];
  }

  function getExerciseById(exId) {
    for (const d of PROGRAM.days) {
      for (const ex of d.exercises) {
        if (ex.id === exId) return { day: d, ex };
      }
    }
    return null;
  }

  function getTargetSets(ex, weekNum) {
    const wk = getWeekInfo(weekNum);
    return wk.isDeload ? ex.deloadSets : ex.sets;
  }

  function getSessionsSortedDesc() {
    return [...state.sessions].sort((a, b) => (b.completedAt || b.date || '').localeCompare(a.completedAt || a.date || ''));
  }

  function getSessionsSortedAsc() {
    return [...state.sessions].sort((a, b) => (a.completedAt || a.date || '').localeCompare(b.completedAt || b.date || ''));
  }

  function findSessionForWeekDay(weekNum, dayId) {
    return getSessionsSortedDesc().find(s => Number(s.week) === Number(weekNum) && s.dayId === dayId) || null;
  }

  function getNextRecommendedDay(weekNum) {
    for (const d of PROGRAM.days) {
      if (!findSessionForWeekDay(weekNum, d.id)) {
        return d;
      }
    }
    return PROGRAM.days[0];
  }

  function findPreviousExerciseLog(exId, beforeSessionId = null) {
    const list = getSessionsSortedDesc();
    for (const s of list) {
      if (beforeSessionId && s.id === beforeSessionId) continue;
      const sets = s.exercises && s.exercises[exId];
      if (Array.isArray(sets) && sets.length > 0) {
        return { session: s, sets };
      }
    }
    return null;
  }

  function findPreviousExerciseLogBefore(exId, currentSession) {
    const list = getSessionsSortedAsc();
    let prev = null;
    for (const s of list) {
      if (s.id === currentSession.id) break;
      const sets = s.exercises && s.exercises[exId];
      if (Array.isArray(sets) && sets.length > 0) {
        prev = { session: s, sets };
      }
    }
    return prev;
  }

  function setNumericValue(set) {
    if (set.splitLR) {
      return Math.min(Number(set.valL) || 0, Number(set.valR) || 0);
    }
    return Number(set.val) || 0;
  }

  function setTotalValue(set) {
    if (set.splitLR) {
      return ((Number(set.valL) || 0) + (Number(set.valR) || 0)) / 2;
    }
    return Number(set.val) || 0;
  }

  function formatSetValue(set, ex) {
    const unit = (set.subMode || ex.mode) === 'hold' ? 's' : '';
    if (set.splitLR) {
      return `L:${set.valL}${unit} / R:${set.valR}${unit}`;
    }
    return `${set.val}${unit}`;
  }

  function checkReadyToProgress(ex, prevLog) {
    if (!prevLog || !prevLog.sets.length) return false;
    const prevWk = getWeekInfo(prevLog.session.week);
    if (prevWk.isDeload) return false;
    const targetSets = ex.sets;
    if (prevLog.sets.length < targetSets) return false;

    const subMode = prevLog.sets[0].subMode || (ex.mode === 'hybrid' ? ex.defaultSubMode : ex.mode);
    const maxT = ex.mode === 'hybrid' && subMode === 'reps' ? ex.repsMaxTarget : ex.maxTarget;
    if (!maxT) return false;

    return prevLog.sets.every(st => setNumericValue(st) >= maxT && Number(st.rir) >= 1);
  }

  function computeSessionAlertLevel(session) {
    const m = session.markers || {};
    if (m.grip === 'failed' || m.elbows === 'pain' || m.shoulders === 'pain') return 'bad';
    if (m.grip === 'pumped' || m.elbows === 'discomfort' || m.shoulders === 'discomfort') return 'warn';
    return 'ok';
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // ==================== ACTIVE WORKOUT MANAGEMENT ====================
  function startWorkout(dayId, weekNum = state.currentWeek) {
    const day = getDayById(dayId);
    const warmupItems = PROGRAM.warmups[day.type] || [];
    const drafts = {};

    for (const ex of day.exercises) {
      const prev = findPreviousExerciseLog(ex.id);
      const lastSet = prev && prev.sets.length ? prev.sets[prev.sets.length - 1] : null;
      const defaultSubMode = ex.mode === 'hybrid'
        ? (lastSet?.subMode || ex.defaultSubMode || 'hold')
        : ex.mode;
      const defaultVal = lastSet
        ? (lastSet.splitLR ? lastSet.valL : lastSet.val)
        : (ex.mode === 'hybrid' && defaultSubMode === 'reps' ? ex.repsMinTarget : ex.minTarget);

      drafts[ex.id] = {
        subMode: defaultSubMode,
        splitLR: lastSet ? Boolean(lastSet.splitLR) : false,
        val: defaultVal || 1,
        valL: lastSet?.valL || defaultVal || 1,
        valR: lastSet?.valR || defaultVal || 1,
        leverage: lastSet?.leverage || (ex.presets[0] || ''),
        rir: 1,
        note: ''
      };
    }

    state.activeWorkout = {
      id: `wk_${Date.now()}`,
      week: Number(weekNum),
      dayId: day.id,
      date: todayISO(),
      startedAt: new Date().toISOString(),
      warmupDone: Object.fromEntries(warmupItems.map(i => [i.id, false])),
      exercises: Object.fromEntries(day.exercises.map(ex => [ex.id, []])),
      drafts,
      markers: {
        grip: 'fresh',
        elbows: 'ok',
        shoulders: 'ok'
      },
      sessionNote: ''
    };

    ui.warmupExpanded = true;
    ui.focusedExId = day.exercises[0] ? day.exercises[0].id : null;
    ui.openNoteExIds = {};
    ui.tab = 'workout';
    saveState();
    render();
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function getExerciseDraft(exId) {
    if (!state.activeWorkout) return null;
    if (!state.activeWorkout.drafts) state.activeWorkout.drafts = {};
    if (!state.activeWorkout.drafts[exId]) {
      const info = getExerciseById(exId);
      const ex = info ? info.ex : null;
      state.activeWorkout.drafts[exId] = {
        subMode: ex?.mode === 'hybrid' ? (ex.defaultSubMode || 'hold') : (ex?.mode || 'reps'),
        splitLR: false,
        val: ex?.minTarget || 5,
        valL: ex?.minTarget || 5,
        valR: ex?.minTarget || 5,
        leverage: ex?.presets?.[0] || '',
        rir: 1,
        note: ''
      };
    }
    return state.activeWorkout.drafts[exId];
  }

  function logSetForExercise(exId) {
    const aw = state.activeWorkout;
    if (!aw) return;
    const info = getExerciseById(exId);
    if (!info) return;
    const { ex } = info;
    const draft = getExerciseDraft(exId);

    const entry = {
      id: `s_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      subMode: ex.mode === 'hybrid' ? draft.subMode : ex.mode,
      splitLR: Boolean(ex.unilateral && draft.splitLR),
      val: Math.max(0, Number(draft.val) || 0),
      valL: Math.max(0, Number(draft.valL) || 0),
      valR: Math.max(0, Number(draft.valR) || 0),
      leverage: (draft.leverage || '').trim(),
      rir: Number(draft.rir),
      note: (draft.note || '').trim(),
      ts: new Date().toISOString()
    };

    if (entry.splitLR) {
      if (entry.valL <= 0 && entry.valR <= 0) {
        showToast('Enter L/R value above 0');
        return;
      }
    } else if (entry.val <= 0) {
      showToast('Enter value above 0');
      return;
    }

    if (!aw.exercises[exId]) aw.exercises[exId] = [];
    aw.exercises[exId].push(entry);
    draft.note = '';
    saveState();
    cueSetLogged();

    const setCount = aw.exercises[exId].length;
    const targetSets = getTargetSets(ex, aw.week);
    delete ui.openNoteExIds[exId];

    // Auto-advance focus to next incomplete exercise when hitting target sets
    if (setCount === targetSets) {
      const day = getDayById(aw.dayId);
      const nextEx = day.exercises.find(e => e.id !== exId && ((aw.exercises[e.id] || []).length < getTargetSets(e, aw.week)));
      if (nextEx) {
        ui.focusedExId = nextEx.id;
        showToast(`${ex.shortName} done (${setCount}/${targetSets}) → Next: ${nextEx.shortName}`);
      } else {
        showToast(`Logged ${ex.shortName} · Set ${setCount}/${targetSets}`);
      }
    } else {
      showToast(`Logged ${ex.shortName} · Set ${setCount}/${targetSets}`);
    }

    if (state.settings.autoRest) {
      startRestTimer(ex.restSec, true);
    }
    render();
  }

  function deleteLoggedSet(exId, setId) {
    const aw = state.activeWorkout;
    if (!aw || !aw.exercises[exId]) return;
    aw.exercises[exId] = aw.exercises[exId].filter(s => s.id !== setId);
    saveState();
    vibrate(20);
    render();
  }

  function finishActiveWorkout() {
    const aw = state.activeWorkout;
    if (!aw) return;
    const totalSets = Object.values(aw.exercises).reduce((acc, arr) => acc + arr.length, 0);
    if (totalSets === 0) {
      showToast('Log at least 1 set before saving');
      return;
    }

    const day = getDayById(aw.dayId);
    const warmups = PROGRAM.warmups[day.type] || [];
    const warmupCompletedCount = warmups.filter(w => aw.warmupDone && aw.warmupDone[w.id]).length;

    const saved = {
      id: aw.id,
      week: aw.week,
      dayId: aw.dayId,
      date: aw.date || todayISO(),
      startedAt: aw.startedAt,
      completedAt: new Date().toISOString(),
      warmupCompleted: warmupCompletedCount,
      warmupTotal: warmups.length,
      exercises: aw.exercises,
      markers: { ...aw.markers },
      sessionNote: (aw.sessionNote || '').trim()
    };

    state.sessions.push(saved);
    state.activeWorkout = null;
    ui.exportScope = 'last';
    ui.exportSessionId = saved.id;

    // Auto-advance week if all 4 workouts for currentWeek are now completed
    const all4Done = PROGRAM.days.every(d => findSessionForWeekDay(saved.week, d.id));
    if (all4Done && saved.week === state.currentWeek && state.currentWeek < 6) {
      state.currentWeek += 1;
    }

    if (sw.phase !== 'idle') stopStopwatch(false);
    pauseRestTimer();
    restTimer.visible = false;
    updateRestTimerUI();

    saveState();
    vibrate([60, 40, 120]);
    playTone(660, 100, 0.12, 0);
    playTone(880, 180, 0.14, 120);

    ui.tab = 'home';
    render();
    openCompletionModal(saved);
  }

  // ==================== AI EXPORT GENERATOR ====================
  function markerLabel(group, id) {
    const list = PROGRAM.markers[group] || [];
    return (list.find(x => x.id === id) || {}).label || id || '—';
  }

  function formatSessionMarkdown(session, includeDelta = true) {
    const day = getDayById(session.dayId);
    const wk = getWeekInfo(session.week);
    const lines = [];

    lines.push(`### W${session.week} (${wk.phase}) — ${day.weekdayShort} ${day.title}: ${day.subtitle} [${session.date}]`);
    if (wk.isDeload) lines.push(`- **Mode:** Deload (50% set volume, same leverage)`);
    lines.push(`- **Warm-up:** ${session.warmupCompleted ?? 0}/${session.warmupTotal ?? (PROGRAM.warmups[day.type] || []).length} checked`);

    const m = session.markers || {};
    lines.push(`- **Recovery Markers:** Grip/Forearms = **${markerLabel('grip', m.grip)}** | Elbows = **${markerLabel('joints', m.elbows)}** | Shoulders = **${markerLabel('joints', m.shoulders)}**`);
    if (session.sessionNote) lines.push(`- **Session Note:** ${session.sessionNote}`);
    lines.push('');

    day.exercises.forEach((ex, idx) => {
      const sets = (session.exercises && session.exercises[ex.id]) || [];
      const targetSets = getTargetSets(ex, session.week);
      if (sets.length === 0) {
        lines.push(`${idx + 1}. **${ex.name}** (target ${targetSets}×${ex.targetLabel}): _skipped_`);
        return;
      }

      // Group leverage summary
      const leverages = [...new Set(sets.map(s => s.leverage).filter(Boolean))];
      const levStr = leverages.length ? leverages.join(' → ') : 'unspecified';
      const setStr = sets.map(s => {
        const valStr = formatSetValue(s, ex);
        const rirStr = s.rir >= 3 ? 'RIR3+' : `RIR${s.rir}`;
        const noteStr = s.note ? ` "${s.note}"` : '';
        return `${valStr} (${rirStr}${noteStr})`;
      }).join(', ');

      // Delta vs previous session for this exercise
      let deltaStr = '';
      if (includeDelta) {
        const prev = findPreviousExerciseLogBefore(ex.id, session);
        if (prev) {
          const curSub = sets[0].subMode || ex.mode;
          const prevSub = prev.sets[0].subMode || ex.mode;
          const prevLevs = [...new Set(prev.sets.map(s => s.leverage).filter(Boolean))].join(' → ');
          if (curSub === prevSub) {
            const curVol = sets.reduce((acc, s) => acc + setTotalValue(s), 0);
            const prevVol = prev.sets.reduce((acc, s) => acc + setTotalValue(s), 0);
            const curBest = Math.max(...sets.map(s => setTotalValue(s)));
            const prevBest = Math.max(...prev.sets.map(s => setTotalValue(s)));
            const diffVol = Math.round((curVol - prevVol) * 10) / 10;
            const diffBest = Math.round((curBest - prevBest) * 10) / 10;
            const unit = curSub === 'hold' ? 's' : ' reps';
            const levChanged = prevLevs && prevLevs !== levStr ? ` | leverage: ${prevLevs} → ${levStr}` : '';
            const signV = diffVol > 0 ? `+${diffVol}` : `${diffVol}`;
            const signB = diffBest > 0 ? `+${diffBest}` : `${diffBest}`;
            deltaStr = ` | *vs W${prev.session.week}: best ${signB}${unit}, vol ${signV}${unit}${levChanged}*`;
          }
        }
      }

      lines.push(`${idx + 1}. **${ex.name}** [${levStr}] — ${sets.length}/${targetSets} sets: ${setStr}${deltaStr}`);
    });

    return lines.join('\n');
  }

  function buildAIExportReport() {
    const out = [];

    if (ui.exportIncludePrompt) {
      out.push('> **AI Coaching Request:** Analyze my calisthenics strength log below (RIR 1 target, double progression without added weight). Flag any grip/forearm or elbow/shoulder fatigue risks, tell me which exercises are ready for a harder leverage next session, and give exact targets for my next workout.');
      out.push('');
    }

    if (ui.exportIncludeProfile) {
      const a = PROGRAM.athlete;
      out.push('## Athlete Context');
      out.push(`- **Bodyweight:** ${a.weightKg} kg | **Cycle Week:** W${state.currentWeek} (${getWeekInfo(state.currentWeek).phase})`);
      out.push(`- **Background:** ${a.background}`);
      out.push(`- **Baseline:** ${a.baselineTestNote}`);
      out.push(`- **Constraints:** ${a.constraints}`);
      out.push('');
    }

    const sortedDesc = getSessionsSortedDesc();
    const sortedAsc = getSessionsSortedAsc();

    if (ui.exportScope === 'last') {
      const target = ui.exportSessionId
        ? sortedDesc.find(s => s.id === ui.exportSessionId) || sortedDesc[0]
        : sortedDesc[0];
      if (!target) {
        out.push('_No completed workouts logged yet. Complete a workout first to generate a session report._');
      } else {
        out.push('## Workout Log');
        out.push(formatSessionMarkdown(target, ui.exportIncludeDelta));
      }
    } else if (ui.exportScope === 'week') {
      const wkSessions = sortedAsc.filter(s => Number(s.week) === Number(ui.exportWeek));
      out.push(`## Week ${ui.exportWeek} Summary (${getWeekInfo(ui.exportWeek).phase})`);
      if (wkSessions.length === 0) {
        out.push(`_No completed workouts recorded for Week ${ui.exportWeek}._`);
      } else {
        wkSessions.forEach(s => {
          out.push(formatSessionMarkdown(s, ui.exportIncludeDelta));
          out.push('');
        });
      }
    } else {
      out.push('## Full 6-Week Cycle Log');
      if (sortedAsc.length === 0) {
        out.push('_No completed workouts logged yet._');
      } else {
        sortedAsc.forEach(s => {
          out.push(formatSessionMarkdown(s, ui.exportIncludeDelta));
          out.push('');
        });
      }
    }

    // Always append benchmarks on full cycle or if tests exist beyond baseline
    if (ui.exportScope === 'cycle' || state.controlTests.length > 0) {
      out.push('## Control Tests & PRs');
      const testsAsc = [...state.controlTests].sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      testsAsc.forEach(t => {
        const meta = PROGRAM.controlTestTypes.find(x => x.id === t.typeId);
        const name = meta ? meta.name : t.typeId;
        const unit = meta ? meta.unit : '';
        const sec = t.secondaryValue ? ` (${t.secondaryValue})` : '';
        const det = t.detail ? ` — ${t.detail}` : '';
        out.push(`- **${t.date} · ${name}:** ${t.value} ${unit}${sec}${det}`);
      });
    }

    return out.join('\n').trim();
  }

  // ==================== CLIPBOARD & FILE HELPERS ====================
  async function copyText(text, successMsg = 'Copied to clipboard') {
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        vibrate(30);
        showToast(successMsg);
        return true;
      }
    } catch { /* fallback below */ }

    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      vibrate(30);
      showToast(successMsg);
      return true;
    } catch {
      showToast('Copy failed — select text manually');
      return false;
    }
  }

  function downloadFile(filename, content, mimeType) {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ==================== TOAST & MODAL ====================
  let toastTimeout = null;
  function showToast(msg) {
    const el = document.getElementById('toast');
    if (!el) return;
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function openModal(html) {
    const backdrop = document.getElementById('modalBackdrop');
    const sheet = document.getElementById('modalSheet');
    if (!backdrop || !sheet) return;
    sheet.innerHTML = html;
    backdrop.classList.remove('hidden');
  }

  function closeModal() {
    const backdrop = document.getElementById('modalBackdrop');
    if (backdrop) backdrop.classList.add('hidden');
  }

  function openCompletionModal(session) {
    const day = getDayById(session.dayId);
    const totalSets = Object.values(session.exercises).reduce((a, b) => a + b.length, 0);
    const alertLvl = computeSessionAlertLevel(session);
    const alertMsg = alertLvl === 'bad'
      ? `<div class="notice notice-accent">Fatigue/pain marker logged — share this report with AI before the next session.</div>`
      : alertLvl === 'warn'
      ? `<div class="notice notice-warn">Moderate grip/joint stress flagged. Keep RIR 1 strict next workout.</div>`
      : `<div class="notice notice-good">Clean session saved. Ready for recovery and next progression step.</div>`;

    openModal(`
      <div class="card-header" style="margin-bottom:0">
        <div>
          <div class="section-kicker">Session Complete</div>
          <h2 class="h2">W${session.week} · ${day.title} Saved</h2>
        </div>
        <button type="button" class="btn-ghost" data-close-modal>✕</button>
      </div>
      <div class="muted tabular">${formatDateFull(session.date)} · ${totalSets} working sets logged</div>
      ${alertMsg}
      <div class="btn-row">
        <button type="button" class="btn btn-primary" data-copy-session-report="${session.id}">Copy AI Report</button>
        <button type="button" class="btn btn-secondary" data-close-modal>Done</button>
      </div>
    `);
  }

  function openSessionDetailModal(sessionId) {
    const session = state.sessions.find(s => s.id === sessionId);
    if (!session) return;
    const day = getDayById(session.dayId);
    const wk = getWeekInfo(session.week);
    const m = session.markers || {};

    const exHtml = day.exercises.map((ex, idx) => {
      const sets = (session.exercises && session.exercises[ex.id]) || [];
      if (!sets.length) {
        return `<div class="small-dim">${idx + 1}. ${escapeHtml(ex.shortName)} — skipped</div>`;
      }
      const rows = sets.map((st, si) => `
        <div class="set-row" style="padding:7px 9px">
          <div class="set-row-left">
            <span class="set-num">#${si + 1}</span>
            <div class="set-main-info">
              <div class="set-val-line">
                <span>${escapeHtml(formatSetValue(st, ex))}</span>
                <span class="rir-chip rir-${Math.min(3, st.rir)}">RIR ${st.rir >= 3 ? '3+' : st.rir}</span>
              </div>
              <div class="set-sub-line">${escapeHtml(st.leverage || '—')}${st.note ? ' · ' + escapeHtml(st.note) : ''}</div>
            </div>
          </div>
        </div>
      `).join('');
      return `
        <div style="display:flex;flex-direction:column;gap:5px">
          <div class="h3">${idx + 1}. ${escapeHtml(ex.name)}</div>
          ${rows}
        </div>
      `;
    }).join('');

    openModal(`
      <div class="card-header" style="margin-bottom:0">
        <div>
          <div class="section-kicker">W${session.week} · ${escapeHtml(wk.phase)} · ${formatDateFull(session.date)}</div>
          <h2 class="h2">${escapeHtml(day.weekdayShort)} · ${escapeHtml(day.title)}</h2>
        </div>
        <button type="button" class="btn-ghost" data-close-modal>✕</button>
      </div>
      <div class="ex-target-row" style="margin-top:0">
        <span class="tag">Grip: ${escapeHtml(markerLabel('grip', m.grip))}</span>
        <span class="tag">Elbows: ${escapeHtml(markerLabel('joints', m.elbows))}</span>
        <span class="tag">Shoulders: ${escapeHtml(markerLabel('joints', m.shoulders))}</span>
      </div>
      ${session.sessionNote ? `<div class="muted" style="background:var(--bg);padding:9px 11px;border-radius:8px;border:1px solid var(--border)">${escapeHtml(session.sessionNote)}</div>` : ''}
      <div style="display:flex;flex-direction:column;gap:10px">${exHtml}</div>
      <div class="divider"></div>
      <div class="btn-row">
        <button type="button" class="btn btn-primary btn-sm" data-copy-session-report="${session.id}">Copy AI Report</button>
        <button type="button" class="btn btn-danger btn-sm" data-delete-session="${session.id}">Delete</button>
      </div>
    `);
  }

  // ==================== RENDERERS ====================
  function updateHeaderAndNav() {
    const wk = getWeekInfo(state.activeWorkout ? state.activeWorkout.week : state.currentWeek);
    const badge = document.getElementById('headerPhaseBadge');
    if (badge) {
      badge.textContent = `W${wk.num} · ${wk.phase}`;
      badge.className = `phase-pill phase-${wk.badge}`;
    }

    const dot = document.getElementById('navWorkoutDot');
    if (dot) dot.classList.toggle('hidden', !state.activeWorkout);

    document.querySelectorAll('.nav-btn').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.tab === ui.tab);
    });

    const installBtn = document.getElementById('btnInstallPwa');
    if (installBtn) {
      installBtn.classList.toggle('hidden', !ui.deferredInstallPrompt);
    }
  }

  function renderHome() {
    const wk = getWeekInfo(state.currentWeek);
    const nextDay = getNextRecommendedDay(state.currentWeek);
    const nextTotalSets = nextDay.exercises.reduce((a, ex) => a + getTargetSets(ex, state.currentWeek), 0);
    const completedThisWeek = PROGRAM.days.filter(d => findSessionForWeekDay(state.currentWeek, d.id)).length;
    const totalDone = state.sessions.length;
    const active = state.activeWorkout;
    const activeDay = active ? getDayById(active.dayId) : null;
    const activeSetsDone = active ? Object.values(active.exercises).reduce((a, b) => a + b.length, 0) : 0;

    const weekPct = Math.round((completedThisWeek / 4) * 100);

    return `
      ${active ? `
        <section class="card card-active-banner">
          <div class="card-header" style="margin-bottom:10px">
            <div>
              <div class="section-kicker" style="color:var(--accent)">Workout In Progress</div>
              <h2 class="h2">W${active.week} · ${escapeHtml(activeDay.title)} (${activeSetsDone} sets)</h2>
            </div>
            <span class="tag tag-accent">${escapeHtml(activeDay.weekdayShort)}</span>
          </div>
          <div class="btn-row">
            <button type="button" class="btn btn-primary" data-goto-tab="workout">Resume Session</button>
          </div>
        </section>
      ` : ''}

      <section class="card ${wk.isDeload ? 'card-deload' : 'card-hero'}">
        <div class="card-header" style="margin-bottom:4px">
          <div>
            <div class="section-kicker">6-Week Strength Block</div>
            <h1 class="h1">Week ${wk.num} · ${escapeHtml(wk.phase)}</h1>
          </div>
          <span class="tag tag-chalk tabular">${totalDone}/24 total</span>
        </div>

        <div class="cycle-meter">
          <div class="cycle-meter-head">
            <span>Week ${wk.num} completion</span>
            <span class="tabular" style="color:var(--chalk)">${completedThisWeek} / 4 sessions</span>
          </div>
          <div class="meter-track">
            <div class="meter-fill ${completedThisWeek >= 4 ? 'done' : ''}" style="width:${weekPct}%"></div>
          </div>
        </div>

        <div class="week-strip" role="group" aria-label="Select cycle week">
          ${PROGRAM.weeks.map(w => `
            <button type="button"
              class="week-btn ${w.num === state.currentWeek ? 'active' : ''} ${w.isDeload ? 'is-deload' : ''} ${w.isTest ? 'is-test' : ''}"
              data-select-week="${w.num}">
              <span class="wk-num">${w.num}</span>
              <span class="wk-tag">${w.shortTag}</span>
            </button>
          `).join('')}
        </div>

        ${wk.isDeload
          ? `<div class="notice notice-warn"><strong>Auto-Deload Active:</strong> Target volume is halved to <strong>2 working sets</strong> per exercise at your current leverage.</div>`
          : wk.isTest
          ? `<div class="notice notice-good"><strong>Test Week:</strong> Hit strict max pull-ups on fresh hands & log your PRs in the Progress → Benchmarks tab.</div>`
          : `<p class="muted" style="margin:0">${escapeHtml(wk.summary)}</p>`
        }
      </section>

      <section class="card">
        <div class="card-header">
          <div>
            <div class="section-kicker" style="color:var(--accent)">Next Scheduled Session</div>
            <h2 class="h2">${escapeHtml(nextDay.weekdayShort)} · ${escapeHtml(nextDay.title)}</h2>
            <div class="muted">${escapeHtml(nextDay.subtitle)}</div>
          </div>
          <span class="day-pill ${nextDay.type}">${nextDay.type.toUpperCase()}</span>
        </div>

        <div class="ex-target-row" style="margin:0 0 12px">
          ${nextDay.exercises.map(ex => `<span class="tag">${escapeHtml(ex.shortName)} · ${getTargetSets(ex, state.currentWeek)}×</span>`).join('')}
        </div>

        <button type="button" class="btn btn-primary btn-block" data-start-day="${nextDay.id}">
          Start ${escapeHtml(nextDay.title)} (${nextTotalSets} sets)
        </button>

        <div class="divider" style="margin:14px 0 8px"></div>
        <div class="section-kicker">Week ${state.currentWeek} Split (Mon / Tue / Thu / Fri)</div>
        <div class="day-grid">
          ${PROGRAM.days.map(d => {
            const doneSess = findSessionForWeekDay(state.currentWeek, d.id);
            const isNext = !doneSess && d.id === nextDay.id;
            const dSets = d.exercises.reduce((a, ex) => a + getTargetSets(ex, state.currentWeek), 0);
            return `
              <button type="button" class="day-card ${doneSess ? 'done' : ''} ${isNext ? 'next-recommended' : ''}" data-start-day="${d.id}">
                <div class="day-card-top">
                  <span class="day-pill ${d.type}">${d.weekdayShort}</span>
                  ${doneSess ? `<span class="day-done-badge">✓ ${formatDateShort(doneSess.date)}</span>` : `<span class="small-dim tabular">${dSets} sets</span>`}
                </div>
                <div class="day-title">${escapeHtml(d.title)}</div>
                <div class="day-sub">${escapeHtml(d.subtitle)}</div>
              </button>
            `;
          }).join('')}
        </div>
        <div class="small-dim" style="margin-top:8px">Wed, Sat, Sun — Full rest for grip, tendons & CNS recovery.</div>
      </section>

      <section class="card">
        <details class="compact-details">
          <summary>
            <span>Athlete Profile & Progression Rules (60 kg)</span>
            <span>▾</span>
          </summary>
          <div style="display:flex;flex-direction:column;gap:8px;font-size:13px;color:var(--text-muted)">
            <div><strong style="color:var(--chalk)">RIR Rule:</strong> Stop 1 clean rep shy of failure (RIR 1).</div>
            <div><strong style="color:var(--chalk)">Double Progression:</strong> ${escapeHtml(PROGRAM.rules.doubleProgression)}</div>
            <div><strong style="color:var(--chalk)">Baseline (08.12.2026):</strong> ${escapeHtml(PROGRAM.athlete.baselineTestNote)}</div>
            <div><strong style="color:var(--chalk)">Home Setup:</strong> ${escapeHtml(PROGRAM.athlete.constraints)}</div>
          </div>
        </details>
      </section>
    `;
  }

  function renderWorkout() {
    const aw = state.activeWorkout;
    if (!aw) {
      const nextDay = getNextRecommendedDay(state.currentWeek);
      const wk = getWeekInfo(state.currentWeek);
      return `
        <section class="card card-hero">
          <div class="section-kicker">No Active Session</div>
          <h2 class="h2" style="margin-bottom:6px">Pick a workout for Week ${wk.num} (${escapeHtml(wk.phase)})</h2>
          <p class="muted" style="margin:0 0 14px">Recommended next: <strong>${escapeHtml(nextDay.weekdayShort)} · ${escapeHtml(nextDay.title)}</strong></p>
          <button type="button" class="btn btn-primary btn-block" data-start-day="${nextDay.id}">
            Start ${escapeHtml(nextDay.title)}
          </button>
          <div class="day-grid" style="margin-top:12px">
            ${PROGRAM.days.map(d => `
              <button type="button" class="day-card" data-start-day="${d.id}">
                <div class="day-card-top">
                  <span class="day-pill ${d.type}">${d.weekdayShort}</span>
                  <span class="small-dim tabular">${d.exercises.reduce((a, e) => a + getTargetSets(e, state.currentWeek), 0)} sets</span>
                </div>
                <div class="day-title">${escapeHtml(d.title)}</div>
                <div class="day-sub">${escapeHtml(d.subtitle)}</div>
              </button>
            `).join('')}
          </div>
        </section>
      `;
    }

    const day = getDayById(aw.dayId);
    const wk = getWeekInfo(aw.week);
    const warmups = PROGRAM.warmups[day.type] || [];
    const warmDoneCount = warmups.filter(w => aw.warmupDone && aw.warmupDone[w.id]).length;
    const allWarmDone = warmDoneCount === warmups.length;

    const totalTargetSets = day.exercises.reduce((acc, ex) => acc + getTargetSets(ex, aw.week), 0);
    const totalLoggedSets = Object.values(aw.exercises).reduce((acc, arr) => acc + arr.length, 0);
    const workoutPct = totalTargetSets > 0 ? Math.min(100, Math.round((totalLoggedSets / totalTargetSets) * 100)) : 0;

    if (!ui.focusedExId || !day.exercises.some(e => e.id === ui.focusedExId)) {
      const firstIncomplete = day.exercises.find(e => (aw.exercises[e.id] || []).length < getTargetSets(e, aw.week));
      ui.focusedExId = (firstIncomplete || day.exercises[0]).id;
    }

    return `
      <!-- Active Session Header -->
      <section class="card ${wk.isDeload ? 'card-deload' : 'card-hero'}" style="padding:14px 15px">
        <div class="card-header" style="margin-bottom:6px">
          <div>
            <div class="section-kicker">W${aw.week} · ${escapeHtml(wk.phase)} · ${formatDateFull(aw.date)}</div>
            <h1 class="h1">${escapeHtml(day.weekdayShort)} · ${escapeHtml(day.title)}</h1>
          </div>
          <span class="ex-count-badge ${totalLoggedSets >= totalTargetSets ? 'done' : ''}">${totalLoggedSets}/${totalTargetSets}</span>
        </div>
        <div class="meter-track" style="margin:8px 0">
          <div class="meter-fill ${totalLoggedSets >= totalTargetSets ? 'done' : ''}" style="width:${workoutPct}%"></div>
        </div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px">
          <span class="muted">${escapeHtml(day.subtitle)}</span>
          <button type="button" class="btn-ghost" style="color:#fca5a5;min-height:30px;padding:0 6px" data-discard-workout>Discard</button>
        </div>
      </section>

      <!-- Quick Exercise Focus Switcher -->
      <div class="ex-rail" role="tablist" aria-label="Jump to exercise">
        ${day.exercises.map((ex, i) => {
          const sLen = (aw.exercises[ex.id] || []).length;
          const tSets = getTargetSets(ex, aw.week);
          const isFocused = ui.focusedExId === ex.id;
          const isDone = sLen >= tSets;
          return `
            <button type="button" class="ex-rail-btn ${isFocused ? 'focused' : ''} ${isDone ? 'done' : ''}" data-focus-ex="${ex.id}">
              <span class="ex-rail-num">EX 0${i + 1}</span>
              <span class="ex-rail-ratio">${sLen}/${tSets}${isDone ? ' ✓' : ''}</span>
            </button>
          `;
        }).join('')}
      </div>

      <!-- Mandatory 5-Min Warm-Up Checklist -->
      <section class="card warmup-card">
        <button type="button" class="warmup-toggle" data-toggle-warmup>
          <div class="warmup-meta">
            <span class="h3">5-Min Warm-Up (${day.type === 'pull' ? 'Pull' : 'Push'})</span>
            <span class="warmup-progress-pill ${allWarmDone ? 'all-done' : ''}">${warmDoneCount}/${warmups.length}</span>
          </div>
          <span class="muted">${ui.warmupExpanded ? 'Hide ▴' : 'Show ▾'}</span>
        </button>
        ${ui.warmupExpanded ? `
          <div class="warmup-body">
            ${warmups.map(w => {
              const checked = Boolean(aw.warmupDone && aw.warmupDone[w.id]);
              return `
                <button type="button" class="warmup-item ${checked ? 'checked' : ''}" data-warmup-id="${w.id}">
                  <span class="warmup-check">${checked ? '✓' : ''}</span>
                  <span class="warmup-text">${escapeHtml(w.text)}</span>
                </button>
              `;
            }).join('')}
            ${!allWarmDone ? `
              <button type="button" class="btn btn-secondary btn-sm" data-warmup-all>Check All & Collapse</button>
            ` : ''}
          </div>
        ` : ''}
      </section>

      <!-- Exercise Logger Cards -->
      ${day.exercises.map((ex, idx) => renderExerciseCard(ex, idx, aw, wk)).join('')}

      <!-- Post-Workout Recovery Markers & Finish -->
      <section class="card">
        <div class="section-kicker">Post-Workout Readiness & Tendons</div>
        <h2 class="h2" style="margin-bottom:12px">Finish Session</h2>

        <div class="marker-group">
          <div class="form-label"><span>Grip & Forearms</span></div>
          <div class="marker-grid">
            ${PROGRAM.markers.grip.map(opt => `
              <button type="button" class="marker-btn tone-${opt.tone} ${aw.markers.grip === opt.id ? 'active' : ''}"
                data-marker-group="grip" data-marker-val="${opt.id}">
                ${opt.label}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="marker-group">
          <div class="form-label"><span>Elbows</span></div>
          <div class="marker-grid">
            ${PROGRAM.markers.joints.map(opt => `
              <button type="button" class="marker-btn tone-${opt.tone} ${aw.markers.elbows === opt.id ? 'active' : ''}"
                data-marker-group="elbows" data-marker-val="${opt.id}">
                ${opt.label}
              </button>
            `).join('')}
          </div>
        </div>

        <div class="marker-group">
          <div class="form-label"><span>Shoulders</span></div>
          <div class="marker-grid">
            ${PROGRAM.markers.joints.map(opt => `
              <button type="button" class="marker-btn tone-${opt.tone} ${aw.markers.shoulders === opt.id ? 'active' : ''}"
                data-marker-group="shoulders" data-marker-val="${opt.id}">
                ${opt.label}
              </button>
            `).join('')}
          </div>
        </div>

        <div style="margin-bottom:12px">
          <div class="form-label"><label for="sessionNoteInput">Session Note (optional)</label></div>
          <textarea id="sessionNoteInput" class="textarea" data-session-note placeholder="Sleep, forearm tightness, form cues, ceiling clearance...">${escapeHtml(aw.sessionNote || '')}</textarea>
        </div>

        <button type="button" class="btn btn-primary btn-block" data-finish-workout>
          Finish & Save Workout (${totalLoggedSets} sets)
        </button>
      </section>
    `;
  }

  function renderExerciseCard(ex, idx, aw, wk) {
    const sets = aw.exercises[ex.id] || [];
    const draft = getExerciseDraft(ex.id);
    const targetSets = getTargetSets(ex, aw.week);
    const isDone = sets.length >= targetSets;
    const prev = findPreviousExerciseLog(ex.id);
    const readyUp = checkReadyToProgress(ex, prev);

    const activeMode = ex.mode === 'hybrid' ? draft.subMode : ex.mode;
    const isHold = activeMode === 'hold';
    const unitLabel = isHold ? 'sec' : 'reps';
    const splitLR = Boolean(ex.unilateral && draft.splitLR);
    const isSwHere = sw.exId === ex.id && sw.phase !== 'idle';

    const isFocused = ui.focusedExId === ex.id;
    const progressPct = targetSets > 0 ? Math.min(100, Math.round((sets.length / targetSets) * 100)) : 0;
    const noteOpen = Boolean(ui.openNoteExIds[ex.id] || (draft.note && draft.note.length > 0));

    let prevHtml = '';
    if (prev) {
      const prevLevs = [...new Set(prev.sets.map(s => s.leverage).filter(Boolean))].join(' → ');
      const prevVals = prev.sets.map(s => formatSetValue(s, ex)).join(', ');
      const avgRir = (prev.sets.reduce((a, s) => a + Number(s.rir), 0) / prev.sets.length).toFixed(1);
      prevHtml = `
        <div class="prev-box ${readyUp ? 'ready-up' : ''}">
          <div class="prev-box-head">
            <span>Last · W${prev.session.week} (${formatDateShort(prev.session.date)})</span>
            <span>${escapeHtml(prevLevs || '—')}</span>
          </div>
          <div class="prev-sets-line">${escapeHtml(prevVals)} · avg RIR ${avgRir}</div>
          ${readyUp ? `<div class="progression-hint">↑ Hit top of range at RIR ≥ 1 — ready for a harder leverage!</div>` : ''}
        </div>
      `;
    } else {
      prevHtml = `
        <div class="prev-box">
          <div class="prev-box-head"><span>Calibration Baseline</span><span>Target: RIR 1</span></div>
          <div class="small-dim">${escapeHtml(ex.note)}</div>
        </div>
      `;
    }

    const metaLineHtml = `
      <div class="ex-meta-line">
        <span class="${wk.isDeload ? 'ex-meta-deload' : ''}">${wk.isDeload ? `DELOAD ${targetSets}× (was ${ex.sets})` : `${targetSets} × ${ex.targetLabel}`}</span>
        <span class="ex-meta-dot">•</span>
        <span>Rest ${ex.restLabel}</span>
        ${ex.unilateral ? `<span class="ex-meta-dot">•</span><span>L / R</span>` : ''}
      </div>
    `;

    // Compact collapsed card when not focused (1 tap expands!)
    if (!isFocused) {
      return `
        <article class="card exercise-card collapsed ${isDone ? 'completed' : ''}" id="ex-card-${ex.id}" data-focus-ex="${ex.id}">
          <div class="ex-top-progress"><div class="ex-top-progress-fill" style="width:${progressPct}%"></div></div>
          <div class="ex-top">
            <div class="ex-title-wrap">
              <span class="ex-index">${String(idx + 1).padStart(2, '0')}</span>
              <div>
                <div class="ex-name">${escapeHtml(ex.name)}</div>
                ${metaLineHtml}
              </div>
            </div>
            <span class="ex-count-badge ${isDone ? 'done' : ''}">${sets.length}/${targetSets}</span>
          </div>
          ${sets.length > 0 ? `
            <div class="collapsed-sets-strip">
              ${sets.map(st => `<span class="mini-set-pill">${escapeHtml(formatSetValue(st, ex))} · R${st.rir >= 3 ? '3+' : st.rir}</span>`).join('')}
            </div>
          ` : ''}
        </article>
      `;
    }

    return `
      <article class="card exercise-card focused ${isDone ? 'completed' : ''}" id="ex-card-${ex.id}">
        <div class="ex-top-progress"><div class="ex-top-progress-fill" style="width:${progressPct}%"></div></div>
        <div class="ex-top">
          <div class="ex-title-wrap">
            <span class="ex-index">${String(idx + 1).padStart(2, '0')}</span>
            <div>
              <div class="ex-name">${escapeHtml(ex.name)}</div>
              ${metaLineHtml}
            </div>
          </div>
          <span class="ex-count-badge ${isDone ? 'done' : ''}">${sets.length}/${targetSets}</span>
        </div>

        ${prevHtml}

        ${sets.length > 0 ? `
          <div class="logged-sets">
            ${sets.map((st, si) => `
              <div class="set-row">
                <div class="set-row-left">
                  <span class="set-num">#${si + 1}</span>
                  <div class="set-main-info">
                    <div class="set-val-line">
                      <span>${escapeHtml(formatSetValue(st, ex))}${!st.splitLR && (st.subMode || ex.mode) !== 'hold' ? ' reps' : ''}</span>
                      <span class="rir-chip rir-${Math.min(3, st.rir)}">RIR ${st.rir >= 3 ? '3+' : st.rir}</span>
                    </div>
                    <div class="set-sub-line">${escapeHtml(st.leverage || '—')}${st.note ? ' · ' + escapeHtml(st.note) : ''}</div>
                  </div>
                </div>
                <button type="button" class="set-del-btn" data-del-set="${st.id}" data-ex-id="${ex.id}" aria-label="Delete set">✕</button>
              </div>
            `).join('')}
          </div>
        ` : ''}

        <div class="set-form">
          ${ex.mode === 'hybrid' ? `
            <div class="form-label" style="margin-bottom:0">
              <span>Mode</span>
              <div class="seg-switch">
                <button type="button" class="seg-btn ${activeMode === 'hold' ? 'active' : ''}" data-ex-submode="hold" data-ex-id="${ex.id}">1-Arm Hang (sec)</button>
                <button type="button" class="seg-btn ${activeMode === 'reps' ? 'active' : ''}" data-ex-submode="reps" data-ex-id="${ex.id}">2-Towel (reps)</button>
              </div>
            </div>
          ` : ''}

          <!-- Built-in Stopwatch for Static Holds -->
          ${isHold ? `
            <div class="stopwatch-box ${isSwHere ? 'running' : ''}" id="sw-box-${ex.id}">
              <div class="sw-top">
                <div class="sw-clock ${isSwHere && sw.phase === 'countdown' ? 'countdown' : ''}" id="sw-clock-${ex.id}">
                  ${isSwHere
                    ? (sw.phase === 'countdown' ? `GET SET · ${sw.countdownSec}` : `${(sw.elapsedMs / 1000).toFixed(1)}s`)
                    : '00.0s'}
                </div>
                <div class="sw-controls">
                  <button type="button" id="sw-btn-${ex.id}" class="btn ${isSwHere ? (sw.phase === 'running' ? 'btn-primary' : 'btn-secondary') : 'btn-chalk'} btn-sm"
                    data-sw-toggle="${ex.id}">
                    ${isSwHere ? (sw.phase === 'running' ? 'Stop & Fill' : 'Cancel') : 'Start Hold'}
                  </button>
                </div>
              </div>
              <div class="sw-meta-row">
                <label class="sw-delay-toggle">
                  <input type="checkbox" data-sw-delay ${state.settings.stopwatchDelay ? 'checked' : ''}>
                  <span>3s countdown before timing</span>
                </label>
                <span>Auto-fills input</span>
              </div>
            </div>
          ` : ''}

          <!-- Leverage / Complexity Parameter -->
          <div>
            <div class="form-label">
              <span>${escapeHtml(ex.paramLabel)}</span>
            </div>
            <input type="text" class="input"
              data-draft-field="leverage" data-ex-id="${ex.id}"
              value="${escapeHtml(draft.leverage || '')}"
              placeholder="${escapeHtml(ex.paramPlaceholder)}">
            ${ex.presets && ex.presets.length ? `
              <div class="chip-scroll">
                ${ex.presets.map(p => `
                  <button type="button" class="preset-chip ${draft.leverage === p ? 'active' : ''}"
                    data-preset-val="${escapeHtml(p)}" data-ex-id="${ex.id}">${escapeHtml(p)}</button>
                `).join('')}
              </div>
            ` : ''}
          </div>

          <!-- Reps / Hold Seconds Stepper (+ Unilateral L/R toggle) -->
          <div>
            <div class="form-label">
              <span>${isHold ? 'Hold Time (sec)' : 'Repetitions'}${ex.unilateral ? ' · per arm' : ''}</span>
              ${ex.unilateral ? `
                <div class="seg-switch">
                  <button type="button" class="seg-btn ${!splitLR ? 'active' : ''}" data-lr-mode="same" data-ex-id="${ex.id}">Same</button>
                  <button type="button" class="seg-btn ${splitLR ? 'active' : ''}" data-lr-mode="split" data-ex-id="${ex.id}">L / R</button>
                </div>
              ` : ''}
            </div>

            ${splitLR ? `
              <div class="stepper-grid split-lr">
                <div class="stepper-wrap">
                  <span class="stepper-side-tag">L</span>
                  <button type="button" class="step-btn" data-step-delta="-1" data-step-field="valL" data-ex-id="${ex.id}">−</button>
                  <input type="number" inputmode="numeric" min="0" class="step-input"
                    data-draft-field="valL" data-ex-id="${ex.id}" value="${draft.valL}">
                  <button type="button" class="step-btn" data-step-delta="1" data-step-field="valL" data-ex-id="${ex.id}">+</button>
                </div>
                <div class="stepper-wrap">
                  <span class="stepper-side-tag">R</span>
                  <button type="button" class="step-btn" data-step-delta="-1" data-step-field="valR" data-ex-id="${ex.id}">−</button>
                  <input type="number" inputmode="numeric" min="0" class="step-input"
                    data-draft-field="valR" data-ex-id="${ex.id}" value="${draft.valR}">
                  <button type="button" class="step-btn" data-step-delta="1" data-step-field="valR" data-ex-id="${ex.id}">+</button>
                </div>
              </div>
            ` : `
              <div class="stepper-grid">
                <div class="stepper-wrap">
                  <button type="button" class="step-btn" data-step-delta="${isHold ? -1 : -1}" data-step-field="val" data-ex-id="${ex.id}">−</button>
                  <input type="number" inputmode="numeric" min="0" class="step-input"
                    data-draft-field="val" data-ex-id="${ex.id}" value="${draft.val}">
                  <button type="button" class="step-btn" data-step-delta="${isHold ? 1 : 1}" data-step-field="val" data-ex-id="${ex.id}">+</button>
                </div>
              </div>
            `}
          </div>

          <!-- RIR 0-3+ Selector -->
          <div>
            <div class="form-label">
              <span>Reps in Reserve (RIR)</span>
              <span class="small-dim">Target: RIR 1</span>
            </div>
            <div class="rir-grid">
              ${[
                { v: 0, big: 'RIR 0', sub: 'Failure' },
                { v: 1, big: 'RIR 1', sub: 'Target ★' },
                { v: 2, big: 'RIR 2', sub: 'Solid' },
                { v: 3, big: 'RIR 3+', sub: 'Easy' }
              ].map(r => `
                <button type="button" class="rir-btn ${Number(draft.rir) === r.v ? 'active' : ''}"
                  data-rir="${r.v}" data-ex-id="${ex.id}">
                  <span class="rir-big">${r.big}</span>
                  <span class="rir-sub">${r.sub}</span>
                </button>
              `).join('')}
            </div>
          </div>

          <!-- Optional Set Note (Expandable Pill) -->
          ${noteOpen ? `
            <input type="text" class="input" style="min-height:40px;font-size:13.5px"
              data-draft-field="note" data-ex-id="${ex.id}"
              value="${escapeHtml(draft.note || '')}"
              placeholder="Set note (form, grip slip, pause...)">
          ` : `
            <div class="note-toggle-row">
              <button type="button" class="note-pill-btn" data-open-note="${ex.id}">+ Add set note</button>
            </div>
          `}

          <!-- Log Set CTA -->
          <button type="button" class="btn btn-primary btn-block" data-log-set="${ex.id}">
            + Log Set #${sets.length + 1} (${unitLabel}) · Rest ${formatMMSS(ex.restSec)}
          </button>
        </div>
      </article>
    `;
  }

  function renderProgress() {
    return `
      <div class="subtabs">
        <button type="button" class="subtab-btn ${ui.progressSubtab === 'analytics' ? 'active' : ''}" data-progress-sub="analytics">Analytics & Cycle</button>
        <button type="button" class="subtab-btn ${ui.progressSubtab === 'tests' ? 'active' : ''}" data-progress-sub="tests">Benchmarks (PRs)</button>
      </div>
      ${ui.progressSubtab === 'analytics' ? renderAnalyticsSubtab() : renderTestsSubtab()}
    `;
  }

  function renderAnalyticsSubtab() {
    const sessions = getSessionsSortedDesc();
    const totalWorkouts = sessions.length;
    const allSets = sessions.flatMap(s => Object.values(s.exercises || {}).flat());
    const avgRir = allSets.length
      ? (allSets.reduce((a, s) => a + Number(s.rir || 0), 0) / allSets.length).toFixed(1)
      : '—';

    const pullupTests = state.controlTests.filter(t => t.typeId === 'strict_pullups');
    const maxPullups = pullupTests.length ? Math.max(...pullupTests.map(t => Number(t.value) || 0)) : 16;

    // Exercise chart options
    const allExOptions = PROGRAM.days.flatMap(d => d.exercises.map(ex => ({ day: d, ex })));
    const selectedInfo = getExerciseById(ui.chartExerciseId) || allExOptions[0];
    const chartHtml = buildExerciseChartSVG(selectedInfo.ex, ui.chartMetric);

    // Week comparison rows
    const weekSummaryHtml = PROGRAM.weeks.map(w => {
      const ws = state.sessions.filter(s => Number(s.week) === w.num);
      if (!ws.length) return '';
      const wSets = ws.flatMap(s => Object.values(s.exercises || {}).flat());
      const wAvgRir = wSets.length ? (wSets.reduce((a, s) => a + Number(s.rir), 0) / wSets.length).toFixed(1) : '—';
      const alerts = ws.filter(s => computeSessionAlertLevel(s) !== 'ok').length;
      return `
        <div class="history-item">
          <div>
            <div class="h3">W${w.num} · ${escapeHtml(w.phase)}</div>
            <div class="small-dim tabular">${ws.length}/4 workouts · ${wSets.length} sets · avg RIR ${wAvgRir}</div>
          </div>
          ${alerts > 0 ? `<span class="tag tag-warn">${alerts} flag${alerts > 1 ? 's' : ''}</span>` : `<span class="tag tag-good">Clean</span>`}
        </div>
      `;
    }).filter(Boolean).join('');

    return `
      <div class="kpi-grid">
        <div class="kpi-card">
          <span class="kpi-val accent">${totalWorkouts}/24</span>
          <span class="kpi-lbl">Workouts</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-val">${maxPullups}</span>
          <span class="kpi-lbl">Max Pull-Ups</span>
        </div>
        <div class="kpi-card">
          <span class="kpi-val">${avgRir}</span>
          <span class="kpi-lbl">Avg RIR</span>
        </div>
      </div>

      <!-- 6-Week Calendar Matrix -->
      <section class="card">
        <div class="card-header" style="margin-bottom:4px">
          <div>
            <div class="section-kicker">6-Week Schedule</div>
            <h2 class="h2">Workout Calendar</h2>
          </div>
          <span class="small-dim">Tap cell for log</span>
        </div>
        <table class="matrix-table">
          <thead>
            <tr>
              <th></th>
              ${PROGRAM.days.map(d => `<th>${d.title}</th>`).join('')}
            </tr>
          </thead>
          <tbody>
            ${PROGRAM.weeks.map(w => `
              <tr>
                <td class="matrix-wk">W${w.num}${w.isDeload ? '·D' : w.isTest ? '·T' : ''}</td>
                ${PROGRAM.days.map(d => {
                  const s = findSessionForWeekDay(w.num, d.id);
                  if (!s) {
                    return `<td class="matrix-cell" data-start-day-week="${d.id}|${w.num}">—</td>`;
                  }
                  const alert = computeSessionAlertLevel(s);
                  return `
                    <td class="matrix-cell done ${alert !== 'ok' ? alert : ''}" data-open-session="${s.id}">
                      ${formatDateShort(s.date)}
                      ${alert !== 'ok' ? `<span class="cell-alert-dot ${alert}"></span>` : ''}
                    </td>
                  `;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </section>

      <!-- SVG Exercise Progression Chart -->
      <section class="card">
        <div class="card-header">
          <div>
            <div class="section-kicker">Exercise Progression</div>
            <h2 class="h2">Strength Curve</h2>
          </div>
          <div class="seg-switch">
            <button type="button" class="seg-btn ${ui.chartMetric === 'best' ? 'active' : ''}" data-chart-metric="best">Best Set</button>
            <button type="button" class="seg-btn ${ui.chartMetric === 'volume' ? 'active' : ''}" data-chart-metric="volume">Volume</button>
          </div>
        </div>

        <select id="chartExSelect" class="select" aria-label="Select exercise for chart">
          ${allExOptions.map(({ day, ex }) => `
            <option value="${ex.id}" ${ex.id === selectedInfo.ex.id ? 'selected' : ''}>
              ${escapeHtml(day.title)} · ${escapeHtml(ex.name)}
            </option>
          `).join('')}
        </select>

        <div class="chart-box">${chartHtml}</div>
      </section>

      ${weekSummaryHtml ? `
        <section class="card">
          <div class="section-kicker">Block Comparison</div>
          <h2 class="h2" style="margin-bottom:10px">Week by Week</h2>
          <div style="display:flex;flex-direction:column;gap:8px">${weekSummaryHtml}</div>
        </section>
      ` : ''}

      <!-- Recent Sessions List -->
      <section class="card">
        <div class="section-kicker">History</div>
        <h2 class="h2" style="margin-bottom:10px">Completed Workouts</h2>
        ${sessions.length === 0
          ? `<div class="muted">No workouts saved yet. Start your first session from Today.</div>`
          : `<div style="display:flex;flex-direction:column;gap:8px">
              ${sessions.slice(0, 12).map(s => {
                const d = getDayById(s.dayId);
                const setsN = Object.values(s.exercises || {}).reduce((a, b) => a + b.length, 0);
                const alert = computeSessionAlertLevel(s);
                return `
                  <button type="button" class="history-item" data-open-session="${s.id}">
                    <div>
                      <div class="h3">W${s.week} · ${escapeHtml(d.title)} <span class="small-dim">(${formatDateFull(s.date)})</span></div>
                      <div class="small-dim tabular">${setsN} sets · Grip: ${escapeHtml(markerLabel('grip', s.markers?.grip))} · Elbows: ${escapeHtml(markerLabel('joints', s.markers?.elbows))}</div>
                    </div>
                    <span class="tag ${alert === 'bad' ? 'tag-accent' : alert === 'warn' ? 'tag-warn' : 'tag-good'}">View</span>
                  </button>
                `;
              }).join('')}
            </div>`
        }
      </section>
    `;
  }

  function buildExerciseChartSVG(ex, metric) {
    const asc = getSessionsSortedAsc();
    const points = [];
    let lastLeverage = null;

    for (const s of asc) {
      const sets = s.exercises && s.exercises[ex.id];
      if (!sets || !sets.length) continue;
      const val = metric === 'best'
        ? Math.max(...sets.map(st => setTotalValue(st)))
        : Math.round(sets.reduce((acc, st) => acc + setTotalValue(st), 0) * 10) / 10;
      const lev = [...new Set(sets.map(st => st.leverage).filter(Boolean))].join('/');
      const levChanged = lastLeverage !== null && lev && lev !== lastLeverage;
      lastLeverage = lev || lastLeverage;
      const unit = (sets[0].subMode || ex.mode) === 'hold' ? 's' : '';
      points.push({
        label: `W${s.week}`,
        date: formatDateShort(s.date),
        val,
        lev,
        levChanged,
        unit
      });
    }

    if (points.length === 0) {
      return `<div class="muted" style="padding:26px 12px;text-align:center">Log at least 1 session of <strong>${escapeHtml(ex.shortName)}</strong> to see your progression curve.</div>`;
    }

    const W = 340;
    const H = 152;
    const padL = 34;
    const padR = 22;
    const padT = 26;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const vals = points.map(p => p.val);
    const minV = Math.max(0, Math.min(...vals) - Math.max(2, Math.round(Math.min(...vals) * 0.2)));
    const maxV = Math.max(minV + 4, Math.max(...vals) + Math.max(2, Math.round(Math.max(...vals) * 0.15)));
    const spanV = maxV - minV || 1;

    const coords = points.map((p, i) => {
      const x = points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
      const y = padT + plotH - ((p.val - minV) / spanV) * plotH;
      return { ...p, x, y };
    });

    const polyline = coords.map(c => `${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ');
    const areaPath = coords.length > 1
      ? `M ${coords[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} ` +
        coords.map(c => `L ${c.x.toFixed(1)},${c.y.toFixed(1)}`).join(' ') +
        ` L ${coords[coords.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
      : '';
    const midV = Math.round((minV + maxV) / 2);

    return `
      <svg viewBox="0 0 ${W} ${H}" class="chart-svg" role="img" aria-label="${escapeHtml(ex.name)} chart">
        <defs>
          <linearGradient id="curveAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="#f43f5e" stop-opacity="0.28"/>
            <stop offset="100%" stop-color="#f43f5e" stop-opacity="0.0"/>
          </linearGradient>
        </defs>

        <!-- Grid -->
        <line x1="${padL}" y1="${padT}" x2="${W - padR}" y2="${padT}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${padT + plotH / 2}" x2="${W - padR}" y2="${padT + plotH / 2}" stroke="rgba(255,255,255,0.07)" stroke-dasharray="3 3"/>
        <line x1="${padL}" y1="${padT + plotH}" x2="${W - padR}" y2="${padT + plotH}" stroke="rgba(255,255,255,0.14)"/>

        <!-- Y labels -->
        <text x="${padL - 7}" y="${padT + 4}" fill="#636373" font-family="JetBrains Mono, monospace" font-size="10.5" text-anchor="end">${maxV}</text>
        <text x="${padL - 7}" y="${padT + plotH / 2 + 4}" fill="#636373" font-family="JetBrains Mono, monospace" font-size="10.5" text-anchor="end">${midV}</text>
        <text x="${padL - 7}" y="${padT + plotH + 4}" fill="#636373" font-family="JetBrains Mono, monospace" font-size="10.5" text-anchor="end">${minV}</text>

        <!-- Area + Line -->
        ${areaPath ? `<path d="${areaPath}" fill="url(#curveAreaGrad)"/>` : ''}
        ${coords.length > 1 ? `<polyline fill="none" stroke="#f43f5e" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round" points="${polyline}"/>` : ''}

        <!-- Points -->
        ${coords.map(c => `
          <g>
            <circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="9" fill="rgba(244,63,94,0.18)"/>
            ${c.levChanged
              ? `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="5" fill="#fafafa" stroke="#f43f5e" stroke-width="2.5"/>`
              : `<circle cx="${c.x.toFixed(1)}" cy="${c.y.toFixed(1)}" r="4.5" fill="#f43f5e" stroke="#09090b" stroke-width="1.5"/>`}
            <text x="${c.x.toFixed(1)}" y="${(c.y - 11).toFixed(1)}" fill="#fafafa" font-family="JetBrains Mono, monospace" font-size="11" font-weight="700" text-anchor="middle">${c.val}${c.unit}</text>
            <text x="${c.x.toFixed(1)}" y="${H - 16}" fill="${c.levChanged ? '#fda4af' : '#9898a8'}" font-family="JetBrains Mono, monospace" font-size="10.5" font-weight="700" text-anchor="middle">${c.label}${c.levChanged ? '↑' : ''}</text>
            <text x="${c.x.toFixed(1)}" y="${H - 4}" fill="#636373" font-family="JetBrains Mono, monospace" font-size="9.5" text-anchor="middle">${c.date}</text>
          </g>
        `).join('')}
      </svg>
      <div class="small-dim" style="padding:4px 4px 2px">
        Latest leverage: <strong style="color:var(--chalk)">${escapeHtml(coords[coords.length - 1].lev || '—')}</strong> · Hollow ring (↑) marks a leverage progression change.
      </div>
    `;
  }

  function renderTestsSubtab() {
    const sorted = [...state.controlTests].sort((a, b) => (b.date || '').localeCompare(a.date || ''));

    // Best per type summary
    const prSummaries = PROGRAM.controlTestTypes.map(t => {
      const records = state.controlTests.filter(r => r.typeId === t.id).sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      if (!records.length) return null;
      const latest = records[records.length - 1];
      const first = records[0];
      const delta = records.length > 1 ? Math.round((Number(latest.value) - Number(first.value)) * 10) / 10 : null;
      return { type: t, latest, delta, count: records.length };
    }).filter(Boolean);

    return `
      <!-- PR Highlights -->
      <section class="card">
        <div class="section-kicker">Current Benchmarks</div>
        <h2 class="h2" style="margin-bottom:10px">Personal Records</h2>
        <div class="pr-list">
          ${prSummaries.map(item => `
            <div class="pr-item">
              <div class="pr-item-top">
                <span class="h3">${escapeHtml(item.type.name)}</span>
                <span class="pr-val">${item.latest.value} ${escapeHtml(item.type.unit)}</span>
              </div>
              <div class="small-dim" style="display:flex;justify-content:space-between;gap:8px">
                <span>${formatDateFull(item.latest.date)}${item.latest.secondaryValue ? ' · ' + escapeHtml(item.latest.secondaryValue) : ''}</span>
                ${item.delta !== null
                  ? `<span style="color:${item.delta >= 0 ? 'var(--good)' : '#fca5a5'};font-weight:700">${item.delta >= 0 ? '+' : ''}${item.delta} ${item.type.unit}</span>`
                  : `<span>Baseline</span>`}
              </div>
            </div>
          `).join('')}
        </div>
      </section>

      <!-- Add New Benchmark Form -->
      <section class="card">
        <div class="section-kicker">Log New Test</div>
        <h2 class="h2" style="margin-bottom:10px">Add Control Benchmark</h2>
        <form id="prForm" style="display:flex;flex-direction:column;gap:10px">
          <div>
            <div class="form-label"><label for="prType">Benchmark</label></div>
            <select id="prType" class="select">
              ${PROGRAM.controlTestTypes.map(t => `<option value="${t.id}">${escapeHtml(t.name)} (${t.unit})</option>`).join('')}
            </select>
          </div>
          <div class="btn-row">
            <div>
              <div class="form-label"><label for="prValue">Result</label></div>
              <input id="prValue" type="number" step="0.5" inputmode="decimal" class="input tabular" placeholder="18" required>
            </div>
            <div>
              <div class="form-label"><label for="prDate">Date</label></div>
              <input id="prDate" type="date" class="input tabular" value="${todayISO()}" required>
            </div>
          </div>
          <div>
            <div class="form-label"><label for="prDetail">Conditions / Leverage / L-R Split</label></div>
            <input id="prDetail" type="text" class="input" placeholder="e.g. Fresh hands, dead hang / L 26s, R 29s">
          </div>
          <button type="submit" class="btn btn-primary btn-block">+ Save Benchmark</button>
        </form>
      </section>

      <!-- Benchmark History -->
      <section class="card">
        <div class="section-kicker">Chronological Log</div>
        <h2 class="h2" style="margin-bottom:10px">Test History</h2>
        <div class="pr-list">
          ${sorted.map(rec => {
            const meta = PROGRAM.controlTestTypes.find(t => t.id === rec.typeId);
            return `
              <div class="pr-item">
                <div class="pr-item-top">
                  <div>
                    <div class="h3">${escapeHtml(meta ? meta.name : rec.typeId)}</div>
                    <div class="small-dim">${formatDateFull(rec.date)}${rec.isBaseline ? ' · Baseline' : ''}</div>
                  </div>
                  <div style="display:flex;align-items:center;gap:8px">
                    <span class="pr-val">${rec.value} ${escapeHtml(meta ? meta.unit : '')}</span>
                    <button type="button" class="set-del-btn" data-del-pr="${rec.id}" aria-label="Delete test">✕</button>
                  </div>
                </div>
                ${rec.secondaryValue ? `<div class="muted" style="font-weight:600">${escapeHtml(rec.secondaryValue)}</div>` : ''}
                ${rec.detail ? `<div class="small-dim">${escapeHtml(rec.detail)}</div>` : ''}
              </div>
            `;
          }).join('')}
        </div>
      </section>
    `;
  }

  function renderExport() {
    const report = buildAIExportReport();
    const sessionsDesc = getSessionsSortedDesc();

    return `
      <section class="card card-hero">
        <div class="section-kicker">1-Tap AI Coaching Handoff</div>
        <h1 class="h1" style="margin-bottom:6px">Export for AI Analysis</h1>
        <p class="muted" style="margin:0 0 12px">Structured Markdown with sets, leverages, RIR, deltas vs last session, and tendon/grip markers.</p>

        <div class="scope-pills" style="margin-bottom:10px">
          <button type="button" class="scope-pill ${ui.exportScope === 'last' ? 'active' : ''}" data-export-scope="last">Last Session</button>
          <button type="button" class="scope-pill ${ui.exportScope === 'week' ? 'active' : ''}" data-export-scope="week">By Week</button>
          <button type="button" class="scope-pill ${ui.exportScope === 'cycle' ? 'active' : ''}" data-export-scope="cycle">Full Cycle</button>
        </div>

        ${ui.exportScope === 'last' && sessionsDesc.length > 1 ? `
          <div style="margin-bottom:10px">
            <select id="exportSessionSelect" class="select">
              ${sessionsDesc.map(s => {
                const d = getDayById(s.dayId);
                return `<option value="${s.id}" ${(ui.exportSessionId || sessionsDesc[0].id) === s.id ? 'selected' : ''}>W${s.week} · ${escapeHtml(d.title)} (${formatDateFull(s.date)})</option>`;
              }).join('')}
            </select>
          </div>
        ` : ''}

        ${ui.exportScope === 'week' ? `
          <div class="week-strip" style="margin:6px 0 10px">
            ${PROGRAM.weeks.map(w => `
              <button type="button" class="week-btn ${Number(ui.exportWeek) === w.num ? 'active' : ''}" data-export-week="${w.num}">
                <span class="wk-num">${w.num}</span>
                <span class="wk-tag">${w.shortTag}</span>
              </button>
            `).join('')}
          </div>
        ` : ''}

        <div style="display:flex;flex-direction:column;gap:7px;margin-bottom:12px">
          <label class="check-row">
            <input type="checkbox" data-export-opt="exportIncludePrompt" ${ui.exportIncludePrompt ? 'checked' : ''}>
            <span>Include AI coaching prompt header</span>
          </label>
          <label class="check-row">
            <input type="checkbox" data-export-opt="exportIncludeProfile" ${ui.exportIncludeProfile ? 'checked' : ''}>
            <span>Include athlete context (60 kg, low ceiling)</span>
          </label>
          <label class="check-row">
            <input type="checkbox" data-export-opt="exportIncludeDelta" ${ui.exportIncludeDelta ? 'checked' : ''}>
            <span>Include comparison deltas vs previous session</span>
          </label>
        </div>

        <div class="btn-row" style="margin-bottom:12px">
          <button type="button" class="btn btn-primary" data-copy-ai-export>Copy for AI</button>
          <button type="button" class="btn btn-secondary" data-download-md>Download .md</button>
        </div>

        <pre class="export-preview" id="aiExportPreview">${escapeHtml(report)}</pre>
      </section>

      <!-- JSON LocalStorage Backup -->
      <section class="card">
        <div class="section-kicker">Offline Data & Safety</div>
        <h2 class="h2" style="margin-bottom:6px">Full JSON Backup</h2>
        <p class="muted" style="margin:0 0 12px">All data lives locally in your phone browser. Save a periodic .json backup so you never lose history.</p>
        <div class="btn-row" style="margin-bottom:10px">
          <button type="button" class="btn btn-chalk btn-sm" data-export-json>Export .json</button>
          <label class="btn btn-secondary btn-sm" style="cursor:pointer">
            <span>Import .json</span>
            <input id="importJsonInput" type="file" accept=".json,application/json" class="hidden">
          </label>
        </div>
        <div class="divider"></div>
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:8px">
          <span class="small-dim tabular">${state.sessions.length} sessions · ${state.controlTests.length} tests stored</span>
          <button type="button" class="btn btn-danger btn-sm" data-confirm-reset>Reset All</button>
        </div>
      </section>
    `;
  }

  function render() {
    updateHeaderAndNav();
    updateRestTimerUI();
    updateWakeLockUI();

    const main = document.getElementById('mainContent');
    if (!main) return;

    if (ui.tab === 'home') {
      main.innerHTML = renderHome();
    } else if (ui.tab === 'workout') {
      main.innerHTML = renderWorkout();
    } else if (ui.tab === 'progress') {
      main.innerHTML = renderProgress();
    } else if (ui.tab === 'export') {
      main.innerHTML = renderExport();
    }
  }

  // ==================== EVENT LISTENERS ====================
  document.addEventListener('click', (e) => {
    const t = e.target;

    // Close modal
    if (t.closest('[data-close-modal]') || t.id === 'modalBackdrop') {
      closeModal();
      return;
    }

    // Bottom Navigation
    const navBtn = t.closest('.nav-btn[data-tab]');
    if (navBtn) {
      ui.tab = navBtn.dataset.tab;
      render();
      window.scrollTo({ top: 0 });
      return;
    }

    const gotoTab = t.closest('[data-goto-tab]');
    if (gotoTab) {
      ui.tab = gotoTab.dataset.gotoTab;
      render();
      window.scrollTo({ top: 0 });
      return;
    }

    // Topbar controls
    if (t.closest('#btnWakeLock')) {
      ui.wakeLockWanted = !ui.wakeLock;
      if (ui.wakeLock) {
        releaseWakeLock();
      } else {
        requestWakeLock(false).then(ok => {
          if (ok) showToast('Screen will stay awake');
        });
      }
      return;
    }

    if (t.closest('#btnToggleRestBar')) {
      restTimer.visible = !restTimer.visible;
      updateRestTimerUI();
      return;
    }

    if (t.closest('#btnInstallPwa') && ui.deferredInstallPrompt) {
      ui.deferredInstallPrompt.prompt();
      ui.deferredInstallPrompt.userChoice.finally(() => {
        ui.deferredInstallPrompt = null;
        updateHeaderAndNav();
      });
      return;
    }

    // Rest Timer Controls
    const restAdj = t.closest('[data-rest-adj]');
    if (restAdj) {
      adjustRestTimer(Number(restAdj.dataset.restAdj));
      vibrate(15);
      return;
    }

    const restPreset = t.closest('[data-rest-set]');
    if (restPreset) {
      setRestPreset(Number(restPreset.dataset.restSet));
      vibrate(15);
      return;
    }

    if (t.closest('#btnRestPlayPause')) {
      ensureAudioCtx();
      if (restTimer.finished) {
        restTimer.finished = false;
        restTimer.remainingMs = restTimer.totalSec * 1000;
        startRestTimer(restTimer.totalSec, true);
      } else if (restTimer.running) {
        pauseRestTimer();
      } else {
        startRestTimer(null, true);
      }
      return;
    }

    if (t.closest('#btnRestClose')) {
      restTimer.visible = false;
      updateRestTimerUI();
      return;
    }

    if (t.closest('#btnRestSound')) {
      state.settings.soundEnabled = !state.settings.soundEnabled;
      saveState();
      updateRestTimerUI();
      showToast(state.settings.soundEnabled ? 'Sound & vibration ON' : 'Sound & vibration muted');
      return;
    }

    // Select cycle week
    const selWeek = t.closest('[data-select-week]');
    if (selWeek) {
      state.currentWeek = Number(selWeek.dataset.selectWeek);
      ui.exportWeek = state.currentWeek;
      saveState();
      vibrate(15);
      render();
      return;
    }

    // Start workout day
    const startDayBtn = t.closest('[data-start-day]');
    if (startDayBtn) {
      const dayId = startDayBtn.dataset.startDay;
      if (state.activeWorkout && state.activeWorkout.dayId !== dayId) {
        openModal(`
          <div class="h2">Replace Active Workout?</div>
          <p class="muted" style="margin:0">You already have an unfinished workout in progress. Starting a new one will replace it.</p>
          <div class="btn-row">
            <button type="button" class="btn btn-primary btn-sm" data-confirm-start-day="${dayId}|${state.currentWeek}">Start New</button>
            <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Cancel</button>
          </div>
        `);
      } else if (state.activeWorkout && state.activeWorkout.dayId === dayId) {
        ui.tab = 'workout';
        render();
      } else {
        startWorkout(dayId, state.currentWeek);
      }
      return;
    }

    const startDayWk = t.closest('[data-start-day-week]');
    if (startDayWk) {
      const [dayId, wkStr] = startDayWk.dataset.startDayWeek.split('|');
      startWorkout(dayId, Number(wkStr));
      return;
    }

    const confirmStart = t.closest('[data-confirm-start-day]');
    if (confirmStart) {
      const [dayId, wkStr] = confirmStart.dataset.confirmStartDay.split('|');
      closeModal();
      startWorkout(dayId, Number(wkStr));
      return;
    }

    // Discard active workout
    if (t.closest('[data-discard-workout]')) {
      openModal(`
        <div class="h2">Discard Active Workout?</div>
        <p class="muted" style="margin:0">Logged sets in this unsaved session will be deleted.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-danger btn-sm" data-confirm-discard>Discard</button>
          <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Keep Training</button>
        </div>
      `);
      return;
    }

    if (t.closest('[data-confirm-discard]')) {
      state.activeWorkout = null;
      if (sw.phase !== 'idle') stopStopwatch(false);
      saveState();
      closeModal();
      ui.tab = 'home';
      render();
      showToast('Workout discarded');
      return;
    }

    // Focus / switch active exercise
    const focusEx = t.closest('[data-focus-ex]');
    if (focusEx) {
      const exId = focusEx.dataset.focusEx;
      if (ui.focusedExId !== exId) {
        ui.focusedExId = exId;
        vibrate(12);
        render();
        const card = document.getElementById(`ex-card-${exId}`);
        if (card) card.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      return;
    }

    // Open optional set note input
    const openNote = t.closest('[data-open-note]');
    if (openNote) {
      const exId = openNote.dataset.openNote;
      ui.openNoteExIds[exId] = true;
      render();
      const inp = document.querySelector(`input[data-draft-field="note"][data-ex-id="${exId}"]`);
      if (inp) inp.focus();
      return;
    }

    // Warm-up actions
    if (t.closest('[data-toggle-warmup]')) {
      ui.warmupExpanded = !ui.warmupExpanded;
      render();
      return;
    }

    const warmItem = t.closest('[data-warmup-id]');
    if (warmItem && state.activeWorkout) {
      const id = warmItem.dataset.warmupId;
      state.activeWorkout.warmupDone[id] = !state.activeWorkout.warmupDone[id];
      vibrate(15);
      saveState();
      render();
      return;
    }

    if (t.closest('[data-warmup-all]') && state.activeWorkout) {
      const day = getDayById(state.activeWorkout.dayId);
      (PROGRAM.warmups[day.type] || []).forEach(w => {
        state.activeWorkout.warmupDone[w.id] = true;
      });
      ui.warmupExpanded = false;
      vibrate(30);
      saveState();
      render();
      showToast('Warm-up complete');
      return;
    }

    // Hybrid mode switch (Hold vs Reps)
    const subModeBtn = t.closest('[data-ex-submode]');
    if (subModeBtn && state.activeWorkout) {
      const exId = subModeBtn.dataset.exId;
      const mode = subModeBtn.dataset.exSubmode;
      const draft = getExerciseDraft(exId);
      const { ex } = getExerciseById(exId);
      draft.subMode = mode;
      if (mode === 'hold') {
        draft.val = ex.minTarget;
        draft.valL = ex.minTarget;
        draft.valR = ex.minTarget;
        if (!draft.leverage || draft.leverage.includes('Towel')) draft.leverage = '1-Arm Hang';
      } else {
        draft.val = ex.repsMinTarget;
        draft.valL = ex.repsMinTarget;
        draft.valR = ex.repsMinTarget;
        if (!draft.leverage || draft.leverage.includes('Hang')) draft.leverage = '2 Towels';
      }
      saveState();
      render();
      return;
    }

    // Unilateral L/R toggle
    const lrBtn = t.closest('[data-lr-mode]');
    if (lrBtn && state.activeWorkout) {
      const exId = lrBtn.dataset.exId;
      const draft = getExerciseDraft(exId);
      const split = lrBtn.dataset.lrMode === 'split';
      if (split && !draft.splitLR) {
        draft.valL = draft.val;
        draft.valR = draft.val;
      } else if (!split && draft.splitLR) {
        draft.val = draft.valL;
      }
      draft.splitLR = split;
      saveState();
      render();
      return;
    }

    // Preset chips
    const presetBtn = t.closest('[data-preset-val]');
    if (presetBtn && state.activeWorkout) {
      const exId = presetBtn.dataset.exId;
      const draft = getExerciseDraft(exId);
      draft.leverage = presetBtn.dataset.presetVal;
      vibrate(12);
      saveState();
      render();
      return;
    }

    // Stepper - / +
    const stepBtn = t.closest('[data-step-delta]');
    if (stepBtn && state.activeWorkout) {
      const exId = stepBtn.dataset.exId;
      const field = stepBtn.dataset.stepField;
      const delta = Number(stepBtn.dataset.stepDelta);
      const draft = getExerciseDraft(exId);
      draft[field] = Math.max(0, (Number(draft[field]) || 0) + delta);
      vibrate(12);
      saveState();
      // Update input directly without full rerender for instant feel
      const input = document.querySelector(`input[data-draft-field="${field}"][data-ex-id="${exId}"]`);
      if (input) input.value = draft[field];
      return;
    }

    // RIR buttons
    const rirBtn = t.closest('[data-rir]');
    if (rirBtn && state.activeWorkout) {
      const exId = rirBtn.dataset.exId;
      const draft = getExerciseDraft(exId);
      draft.rir = Number(rirBtn.dataset.rir);
      vibrate(12);
      saveState();
      render();
      return;
    }

    // Stopwatch Start / Stop
    const swBtn = t.closest('[data-sw-toggle]');
    if (swBtn) {
      const exId = swBtn.dataset.swToggle;
      if (sw.exId === exId && sw.phase === 'running') {
        stopStopwatch(true);
      } else if (sw.exId === exId && sw.phase === 'countdown') {
        stopStopwatch(false);
      } else {
        startStopwatch(exId);
      }
      return;
    }

    // Log Set
    const logBtn = t.closest('[data-log-set]');
    if (logBtn) {
      ensureAudioCtx();
      logSetForExercise(logBtn.dataset.logSet);
      return;
    }

    // Delete Logged Set
    const delSetBtn = t.closest('[data-del-set]');
    if (delSetBtn) {
      deleteLoggedSet(delSetBtn.dataset.exId, delSetBtn.dataset.delSet);
      return;
    }

    // Post-workout recovery markers
    const markerBtn = t.closest('[data-marker-group]');
    if (markerBtn && state.activeWorkout) {
      state.activeWorkout.markers[markerBtn.dataset.markerGroup] = markerBtn.dataset.markerVal;
      vibrate(15);
      saveState();
      render();
      return;
    }

    // Finish workout
    if (t.closest('[data-finish-workout]')) {
      finishActiveWorkout();
      return;
    }

    // Progress subtabs & chart metric
    const progSub = t.closest('[data-progress-sub]');
    if (progSub) {
      ui.progressSubtab = progSub.dataset.progressSub;
      render();
      return;
    }

    const chartMet = t.closest('[data-chart-metric]');
    if (chartMet) {
      ui.chartMetric = chartMet.dataset.chartMetric;
      render();
      return;
    }

    // Open session detail modal
    const openSess = t.closest('[data-open-session]');
    if (openSess) {
      openSessionDetailModal(openSess.dataset.openSession);
      return;
    }

    // Delete saved session
    const delSess = t.closest('[data-delete-session]');
    if (delSess) {
      const id = delSess.dataset.deleteSession;
      state.sessions = state.sessions.filter(s => s.id !== id);
      saveState();
      closeModal();
      render();
      showToast('Session deleted');
      return;
    }

    // Copy specific session AI report from modal
    const copySess = t.closest('[data-copy-session-report]');
    if (copySess) {
      const prevScope = ui.exportScope;
      const prevId = ui.exportSessionId;
      ui.exportScope = 'last';
      ui.exportSessionId = copySess.dataset.copySessionReport;
      const text = buildAIExportReport();
      ui.exportScope = prevScope;
      ui.exportSessionId = prevId;
      copyText(text, 'AI report copied!');
      return;
    }

    // Delete benchmark test
    const delPr = t.closest('[data-del-pr]');
    if (delPr) {
      state.controlTests = state.controlTests.filter(r => r.id !== delPr.dataset.delPr);
      saveState();
      render();
      showToast('Benchmark removed');
      return;
    }

    // Export scope & week
    const expScope = t.closest('[data-export-scope]');
    if (expScope) {
      ui.exportScope = expScope.dataset.exportScope;
      render();
      return;
    }

    const expWk = t.closest('[data-export-week]');
    if (expWk) {
      ui.exportWeek = Number(expWk.dataset.exportWeek);
      render();
      return;
    }

    if (t.closest('[data-copy-ai-export]')) {
      copyText(buildAIExportReport(), 'AI report copied — paste to chat!');
      return;
    }

    if (t.closest('[data-download-md]')) {
      const md = buildAIExportReport();
      downloadFile(`cali6w-report-${ui.exportScope}-${todayISO()}.md`, md, 'text/markdown;charset=utf-8');
      showToast('Downloaded .md report');
      return;
    }

    if (t.closest('[data-export-json]')) {
      const payload = JSON.stringify(state, null, 2);
      downloadFile(`cali6w-backup-${todayISO()}.json`, payload, 'application/json;charset=utf-8');
      showToast('JSON backup downloaded');
      return;
    }

    if (t.closest('[data-confirm-reset]')) {
      openModal(`
        <div class="h2">Reset All Data?</div>
        <p class="muted" style="margin:0">This clears all logged workouts and custom tests. Export a .json backup first if you want to keep your history.</p>
        <div class="btn-row">
          <button type="button" class="btn btn-danger btn-sm" data-do-reset>Yes, Reset All</button>
          <button type="button" class="btn btn-secondary btn-sm" data-close-modal>Cancel</button>
        </div>
      `);
      return;
    }

    if (t.closest('[data-do-reset]')) {
      state = defaultState();
      saveState();
      closeModal();
      ui.tab = 'home';
      render();
      showToast('All data reset to Week 1');
      return;
    }
  });

  // Input listeners (no full re-render on keystrokes so keyboard stays open!)
  document.addEventListener('input', (e) => {
    const t = e.target;

    if (t.matches('[data-draft-field]') && state.activeWorkout) {
      const exId = t.dataset.exId;
      const field = t.dataset.draftField;
      const draft = getExerciseDraft(exId);
      if (field === 'val' || field === 'valL' || field === 'valR') {
        draft[field] = Number(t.value) || 0;
      } else {
        draft[field] = t.value;
      }
      saveState();
      return;
    }

    if (t.matches('[data-session-note]') && state.activeWorkout) {
      state.activeWorkout.sessionNote = t.value;
      saveState();
      return;
    }
  });

  // Change listeners (checkboxes, selects, file import)
  document.addEventListener('change', (e) => {
    const t = e.target;

    if (t.id === 'chkAutoRest') {
      state.settings.autoRest = t.checked;
      saveState();
      return;
    }

    if (t.matches('[data-sw-delay]')) {
      state.settings.stopwatchDelay = t.checked;
      saveState();
      document.querySelectorAll('[data-sw-delay]').forEach(el => { el.checked = t.checked; });
      return;
    }

    if (t.id === 'chartExSelect') {
      ui.chartExerciseId = t.value;
      render();
      return;
    }

    if (t.id === 'exportSessionSelect') {
      ui.exportSessionId = t.value;
      render();
      return;
    }

    if (t.matches('[data-export-opt]')) {
      ui[t.dataset.exportOpt] = t.checked;
      render();
      return;
    }

    if (t.id === 'importJsonInput' && t.files && t.files[0]) {
      const file = t.files[0];
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result));
          if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.sessions)) {
            throw new Error('Invalid backup structure');
          }
          const base = defaultState();
          state = {
            ...base,
            ...parsed,
            settings: { ...base.settings, ...(parsed.settings || {}) },
            controlTests: Array.isArray(parsed.controlTests) ? parsed.controlTests : base.controlTests
          };
          saveState();
          render();
          showToast(`Imported ${state.sessions.length} sessions!`);
        } catch {
          showToast('Invalid JSON backup file');
        }
      };
      reader.readAsText(file);
      t.value = '';
      return;
    }
  });

  // Submit listener (PR Benchmark form)
  document.addEventListener('submit', (e) => {
    if (e.target.id !== 'prForm') return;
    e.preventDefault();
    const typeId = document.getElementById('prType').value;
    const valRaw = document.getElementById('prValue').value;
    const date = document.getElementById('prDate').value || todayISO();
    const detail = document.getElementById('prDetail').value.trim();

    const value = Number(valRaw);
    if (!Number.isFinite(value)) {
      showToast('Enter a valid number');
      return;
    }

    state.controlTests.push({
      id: `pr_${Date.now()}`,
      typeId,
      date,
      value,
      detail,
      isBaseline: false
    });
    saveState();
    vibrate(35);
    render();
    showToast('Benchmark saved!');
  });

  // ==================== PWA INSTALL & SERVICE WORKER ====================
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    ui.deferredInstallPrompt = e;
    updateHeaderAndNav();
  });

  window.addEventListener('appinstalled', () => {
    ui.deferredInstallPrompt = null;
    updateHeaderAndNav();
    showToast('CALI 6W installed!');
  });

  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch(() => { /* ignore */ });
    });
  }

  // Initial boot
  render();
})();
