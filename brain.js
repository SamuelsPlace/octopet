// brain.js — Utility AI, needs, and state management (separated from rendering)

(() => {
  if (window.OctopusBrain) return;

  const MOOD_CONFIGS = {
    'спокойное': {
      speedMult: 1.0,
      satBias: 0,
      actionBiases: {},
      activityBiases: {}
    },
    'игривое': {
      speedMult: 1.2,
      satBias: 10,
      actionBiases: { kick: 0.35, drag: 0.25, touch: 0.2, hide: -0.3 },
      activityBiases: { roll: 0.4, chase: 0.4, gift: 0.2, rest: -0.35 }
    },
    'ленивое': {
      speedMult: 0.72,
      satBias: -15,
      actionBiases: { observe: 0.25, kick: -0.35, drag: -0.3 },
      activityBiases: { rest: 0.5, look: 0.25, roll: -0.3, chase: -0.35 }
    },
    'подозрительное': {
      speedMult: 0.9,
      satBias: -8,
      actionBiases: { observe: 0.4, hide: 0.45, touch: -0.25, drag: -0.3 },
      activityBiases: { look: 0.3, rest: 0.2, gift: -0.4 }
    }
  };

  const PRESET_TEMPERAMENTS = {
    balanced: { label: 'Базовый', tier: 'free', temperament: { klepto: 0.5, mischief: 0.5, caution: 0.5 } },
    klepto: { label: 'Клептоман', tier: 'free', temperament: { klepto: 0.92, mischief: 0.45, caution: 0.25 } },
    gremlin: { label: 'Гремлин', tier: 'free', temperament: { klepto: 0.55, mischief: 0.92, caution: 0.15 } },
    shy: { label: 'Тихоня', tier: 'free', temperament: { klepto: 0.2, mischief: 0.2, caution: 0.9 } }
  };

  const PHASE_ARCHETYPES = {
    button: 'Охотник за кнопками',
    icon: 'Коллекционер иконок',
    image: 'Ценитель картинок',
    heading: 'Книжный червь',
    code: 'Хакер'
  };

class OctopusBrain {
  constructor(W, H, initialState = {}) {
    this.W = W;
    this.H = H;
    this.S = this.computeScale(W, H);

    this.hunger = initialState.hunger ?? 0.4;
    this.moisture = initialState.moisture ?? 0.7;
    this.boredom = initialState.boredom ?? 0.3;
    this.trust = initialState.trust ?? 0.1;
    this.fear = initialState.fear ?? 0;
    this.wary = initialState.wary ?? 0;
    this.hue = initialState.hue ?? 12;
    this.goalHue = this.hue;
    this.presetId = PRESET_TEMPERAMENTS[initialState.presetId] ? initialState.presetId : 'balanced';
    this.accessoryId = initialState.accessoryId || 'none';
    const presetTemp = PRESET_TEMPERAMENTS[this.presetId].temperament;
    this.temperament = {
      klepto: initialState.temperament?.klepto ?? presetTemp.klepto,
      mischief: initialState.temperament?.mischief ?? presetTemp.mischief,
      caution: initialState.temperament?.caution ?? presetTemp.caution
    };
    this.state = initialState.state ?? 'гуляет';
    this.stateT = 0;
    this.chew = 0;
    this.petGlow = 0;

    const nowWall = Date.now();
    const initMood = initialState.mood;
    if (initMood && typeof initMood.name === 'string' && MOOD_CONFIGS[initMood.name] && Number.isFinite(initMood.until) && initMood.until > nowWall) {
      this.mood = { name: initMood.name, until: initMood.until };
    } else {
      this.mood = { name: 'спокойное', until: nowWall + 90000 };
    }
    const initPhase = initialState.phase;
    if (initPhase && (initPhase.kind === 'archetype' || initPhase.kind === 'word') && typeof initPhase.target === 'string' && Number.isFinite(initPhase.until) && initPhase.until > nowWall) {
      this.phase = { ...initPhase };
    } else {
      this.phase = null;
    }
    this.lastNonCalmMood = this.mood.name !== 'спокойное' ? this.mood.name : null;
    this.lastPetMoodAt = 0;

    this.bubble = null; // { text, bornAt, until }
    this.lastBubbleAt = -Infinity;
    this.lastReadBubbleAt = -Infinity;
    this.waveAttention = false;

    this.lairThefts = [];
    this.pendingTheftSulkAt = 0;

    this.zoomiesUntil = 0;
    this.zoomiesNextTurn = 0;
    this.zoomiesCooldownUntil = 0;
    this.pantUntil = 0;
    this.zoomiesInkAt = 0;

    this.sulkUntil = 0;
    this.sulkStartAt = 0;
    this.sulkReason = null;
    this.sulkMidBubbleShown = false;
    this.sulkPetAccum = 0;
    this.pendingSulk = false;
    this.eatHoldUntil = 0;

    this.threat = {
      mode: 'browser',
      heat: 0,
      danger: 0,
      threatVec: { dx: 0, dy: 0 },
      evadeVec: { dx: 0, dy: 0 },
      sourceType: 'none'
    };
    this.lastThreatAlertAt = -Infinity;

    this.mimic = null;
    this.mimicCooldownUntil = 0;

    this.enteringUntil = 0;
    this.exitingSide = null;

    const home = this.getDefaultAnchor();
    this.head = { x: home.x, y: home.y, vx: 0, vy: 0 };
    this.spot = { x: home.x, y: home.y };
    this.lair = null; // { x, y, chosenAt } chosen autonomously by the pet
    this.activeTarget = null; // { x, y, until } movement target
    this.lastAbortReason = null;
    this.lookTarget = null; // { x, y, el, trophy, until } gaze target (independent from perch)
    this.fleeSpot = null;
    this.shooReversals = [];
    this.lastMoveDx = 0;
    this.lastShooTime = -Infinity;

    this.food = [];
    this.ink = [];
  }

  computeScale(W, H) {
    // Target ~3-5% of viewport area (S around 0.40 - 0.65)
    return Math.min(0.65, Math.max(0.4, Math.min(W, H * 1.25) / 1400));
  }

  getSafeViewport() {
    const safeW = Number.isFinite(this.W) && this.W > 0 ? this.W : ((typeof window !== 'undefined' && window.innerWidth) || 1280);
    const safeH = Number.isFinite(this.H) && this.H > 0 ? this.H : ((typeof window !== 'undefined' && window.innerHeight) || 720);
    const safeS = Number.isFinite(this.S) && this.S > 0 ? this.S : this.computeScale(safeW, safeH);
    return { safeW, safeH, safeS };
  }

  getDefaultAnchor() {
    const { safeW, safeH, safeS } = this.getSafeViewport();
    const padX = Math.max(16, 20 * (safeS || 0.5));
    const padY = Math.max(16, 18 * (safeS || 0.5));
    const rawX = safeW - 95 * (safeS || 0.5) - padX;
    const rawY = safeH - 95 * (safeS || 0.5) - padY;
    const x = Number.isFinite(rawX) ? Math.min(Math.max(40, safeW - 40), Math.max(60 * (safeS || 0.5), rawX)) : Math.max(40, safeW - 90);
    const y = Number.isFinite(rawY) ? Math.min(Math.max(40, safeH - 40), Math.max(60 * (safeS || 0.5), rawY)) : Math.max(40, safeH - 90);
    return { x, y };
  }

  getHomeZone(inputAvoidZone = null) {
    const { safeW, safeH, safeS } = this.getSafeViewport();
    if (this.lair && Number.isFinite(this.lair.x) && Number.isFinite(this.lair.y)) {
      const minX = 60 * (safeS || 0.5);
      const maxX = Math.max(minX, safeW - 60 * (safeS || 0.5));
      const minY = 60 * (safeS || 0.5);
      const maxY = Math.max(minY, safeH - 70 * (safeS || 0.5));
      let lx = Math.min(maxX, Math.max(minX, this.lair.x));
      let ly = Math.min(maxY, Math.max(minY, this.lair.y));
      if (inputAvoidZone) {
        const pushed = this.pushOutOfInputZone(lx, ly, inputAvoidZone, 200);
        if (Number.isFinite(pushed.x)) lx = pushed.x;
        if (Number.isFinite(pushed.y)) ly = pushed.y;
      }
      if (Number.isFinite(lx) && Number.isFinite(ly)) {
        return { x: lx, y: ly };
      }
    }
    return this.getDefaultAnchor();
  }

  chooseLair(sensorSnapshot = null, inputAvoidZone = null, preferSpot = null) {
    const { safeW, safeH, safeS } = this.getSafeViewport();
    const minX = 65 * (safeS || 0.5);
    const maxX = Math.max(minX, safeW - 65 * (safeS || 0.5));
    const minY = 75 * (safeS || 0.5);
    const maxY = Math.max(minY, safeH - 60 * (safeS || 0.5));
    const fallback = this.getDefaultAnchor();
    const clampSpot = (x, y) => {
      const cx = Number.isFinite(x) ? Math.min(maxX, Math.max(minX, x)) : fallback.x;
      const cy = Number.isFinite(y) ? Math.min(maxY, Math.max(minY, y)) : fallback.y;
      return { x: cx, y: cy };
    };

    const avoidZones = [];
    if (inputAvoidZone) avoidZones.push(inputAvoidZone);
    if (sensorSnapshot && sensorSnapshot.playingVideo && sensorSnapshot.playingVideo.rect) {
      avoidZones.push(sensorSnapshot.playingVideo.rect);
    }

    const isSafeSpot = (pt) => {
      if (inputAvoidZone) {
        const dx = Math.max(inputAvoidZone.left - pt.x, 0, pt.x - inputAvoidZone.right);
        const dy = Math.max(inputAvoidZone.top - pt.y, 0, pt.y - inputAvoidZone.bottom);
        if (Math.hypot(dx, dy) < 200) return false;
      }
      if (sensorSnapshot && sensorSnapshot.playingVideo && sensorSnapshot.playingVideo.rect) {
        const vr = sensorSnapshot.playingVideo.rect;
        if (pt.x >= vr.left - 25 && pt.x <= vr.right + 25 && pt.y >= vr.top - 25 && pt.y <= vr.bottom + 25) {
          return false;
        }
      }
      return true;
    };

    if (preferSpot && Number.isFinite(preferSpot.x) && Number.isFinite(preferSpot.y)) {
      let chosen = clampSpot(preferSpot.x, preferSpot.y);
      if (inputAvoidZone) {
        const p = this.pushOutOfInputZone(chosen.x, chosen.y, inputAvoidZone, 200);
        chosen = clampSpot(p.x, p.y);
      }
      this.lair = { x: chosen.x, y: chosen.y, chosenAt: performance.now() };
      return this.lair;
    }

    const candidates = [];
    // Cozy spots near structural elements or burrows in view
    const targets = sensorSnapshot && Array.isArray(sensorSnapshot.targets) ? sensorSnapshot.targets : [];
    for (const t of targets) {
      if (!t || !t.rect) continue;
      const rLeft = Number.isFinite(t.rect.left) ? t.rect.left : 0;
      const rTop = Number.isFinite(t.rect.top) ? t.rect.top : 0;
      const rWidth = Number.isFinite(t.rect.width) ? t.rect.width : 0;
      const rHeight = Number.isFinite(t.rect.height) ? t.rect.height : 0;
      const rRight = Number.isFinite(t.rect.right) ? t.rect.right : (rLeft + rWidth);
      const f = t.features || [];
      if (f[11] > 0.5 || t.archetype === 'burrow' || t.archetype === 'cliff') {
        candidates.push(clampSpot(rLeft + rWidth / 2, rTop - 22 * (safeS || 0.5)));
        candidates.push(clampSpot(rRight + 36 * (safeS || 0.5), rTop + rHeight / 2));
      }
    }

    // Diverse perimeter & corner spots around the viewport (not hardcoded to bottom-right)
    candidates.push(
      clampSpot(safeW * 0.14, safeH - 75 * (safeS || 0.5)),
      clampSpot(safeW * 0.86, safeH - 75 * (safeS || 0.5)),
      clampSpot(safeW * 0.5, safeH - 70 * (safeS || 0.5)),
      clampSpot(80 * (safeS || 0.5), safeH * 0.55),
      clampSpot(safeW - 80 * (safeS || 0.5), safeH * 0.55),
      clampSpot(this.head.x, this.head.y)
    );

    const safe = candidates.filter((c) => Number.isFinite(c.x) && Number.isFinite(c.y) && isSafeSpot(c));
    const pool = safe.length > 0 ? safe : candidates.map((c) => {
      if (!inputAvoidZone) return c;
      const p = this.pushOutOfInputZone(c.x, c.y, inputAvoidZone, 200);
      return clampSpot(p.x, p.y);
    });

    const pick = pool[Math.floor(Math.random() * pool.length)] || fallback;
    const finalX = Number.isFinite(pick.x) ? pick.x : fallback.x;
    const finalY = Number.isFinite(pick.y) ? pick.y : fallback.y;
    this.lair = { x: finalX, y: finalY, chosenAt: performance.now() };
    if (typeof petLog === 'function') {
      petLog('lair', 'lair_chosen', { x: Math.round(this.lair.x), y: Math.round(this.lair.y) });
    }
    return this.lair;
  }

  resize(W, H) {
    this.W = W;
    this.H = H;
    this.S = this.computeScale(W, H);
    if (this.lair) {
      this.lair.x = Math.min(this.W - 60 * this.S, Math.max(60 * this.S, this.lair.x));
      this.lair.y = Math.min(this.H - 70 * this.S, Math.max(60 * this.S, this.lair.y));
    }
    const home = this.getHomeZone();
    this.head.x = Math.min(this.W - 60 * this.S, Math.max(60 * this.S, this.head.x));
    this.head.y = Math.min(this.H - 70 * this.S, Math.max(60 * this.S, this.head.y));
    this.spot.x = Math.min(this.W - 60 * this.S, Math.max(60 * this.S, this.spot.x));
    this.spot.y = Math.min(this.H - 70 * this.S, Math.max(60 * this.S, this.spot.y));
    if (this.state === 'спит') {
      this.spot.x = home.x;
      this.spot.y = home.y;
    }
  }

  placeForEntry(entry, yNorm = 0.7) {
    this.lair = null;
    this.lookTarget = null;
    this.exitingSide = null;
    const home = this.getDefaultAnchor();
    const safeYNorm = Number.isFinite(yNorm) ? Math.min(0.85, Math.max(0.2, yNorm)) : 0.7;
    const startY = Math.min(this.H - 65 * this.S, Math.max(65 * this.S, safeYNorm * this.H));
    this.head.vx = 0;
    this.head.vy = 0;

    if (entry === 'left') {
      this.enteringUntil = performance.now() + 1400;
      this.head.x = -65 * this.S;
      this.head.y = startY;
      this.spot = { x: Math.min(this.W * 0.4, 140 * this.S), y: startY };
      this.stateT = 4;
    } else if (entry === 'right') {
      this.enteringUntil = performance.now() + 1400;
      this.head.x = this.W + 65 * this.S;
      this.head.y = startY;
      this.spot = { x: Math.max(this.W * 0.6, this.W - 140 * this.S), y: startY };
      this.stateT = 4;
    } else if (entry === 'emergency') {
      this.enteringUntil = performance.now() + 1400;
      this.head.x = home.x;
      this.head.y = -65 * this.S;
      this.spot = { x: home.x, y: Math.min(this.H * 0.5, 120 * this.S) };
      this.stateT = 3;
    } else {
      this.enteringUntil = 0;
      this.head.x = home.x;
      this.head.y = home.y;
      this.spot = { x: home.x, y: home.y };
    }
  }

  startExit(side = 'right') {
    const s = side === 'left' ? 'left' : 'right';
    this.exitingSide = s;
    this.enteringUntil = 0;
    this.activeTarget = null;
    this.waveAttention = false;
    this.setLookTarget({ x: s === 'left' ? 0 : this.W, y: this.head.y }, 1500);
  }

  getMoodConfig() {
    const name = this.mood && this.mood.name;
    return MOOD_CONFIGS[name] || MOOD_CONFIGS['спокойное'];
  }

  setMood(name, durationMs, nowWallMs = Date.now()) {
    if (!MOOD_CONFIGS[name]) return;
    const prev = this.mood ? this.mood.name : 'спокойное';
    const dur = Math.max(1000, durationMs || 60000);
    this.mood = {
      name,
      until: nowWallMs + dur
    };
    if (name !== 'спокойное') {
      this.lastNonCalmMood = name;
    }
    if (prev !== name && typeof petLog === 'function') {
      petLog('state', 'mood_change', { prev, next: name, durationMs: Math.round(dur) });
    }
  }

  applyCustomization({ presetId, accessoryId, temperament } = {}) {
    if (presetId && PRESET_TEMPERAMENTS[presetId]) {
      this.presetId = presetId;
      this.temperament = { ...PRESET_TEMPERAMENTS[presetId].temperament };
    }
    if (temperament && typeof temperament === 'object') {
      this.temperament = {
        klepto: temperament.klepto ?? this.temperament.klepto,
        mischief: temperament.mischief ?? this.temperament.mischief,
        caution: temperament.caution ?? this.temperament.caution
      };
    }
    if (typeof accessoryId === 'string') {
      this.accessoryId = accessoryId;
    }
  }

  ensurePhase(vocab = null, nowWall = Date.now()) {
    if (this.phase && Number.isFinite(this.phase.until) && nowWall < this.phase.until) {
      return this.phase;
    }
    const durationMs = (1.5 + Math.random() * 1.5) * 3600000;
    const until = nowWall + durationMs;

    const wordPick = vocab && typeof vocab.pickWordOfTheDay === 'function' ? vocab.pickWordOfTheDay() : null;
    if (wordPick && Math.random() < 0.4) {
      this.phase = {
        kind: 'word',
        target: wordPick.stem,
        label: `Слово дня: ${wordPick.display}`,
        until
      };
      return this.phase;
    }

    const keys = Object.keys(PHASE_ARCHETYPES);
    const chosen = keys[Math.floor(Math.random() * keys.length)];
    this.phase = {
      kind: 'archetype',
      target: chosen,
      label: PHASE_ARCHETYPES[chosen],
      until
    };
    return this.phase;
  }

  showBubble(text, durationMs = 2000, now = performance.now(), force = false) {
    if (!text) return false;
    if (!force && now - this.lastBubbleAt < 1500) return false;
    this.lastBubbleAt = now;
    this.bubble = {
      text: String(text),
      bornAt: now,
      until: now + Math.max(400, durationMs)
    };
    return true;
  }

  startZoomies(now = performance.now(), durationMs = 4500 + Math.random() * 2000, inputAvoidZone = null) {
    if (inputAvoidZone) return false;
    if (this.fear >= 0.15 || this.state === 'спит' || this.state === 'обиделся' || this.state === 'прячется') {
      return false;
    }
    const hour = new Date().getHours();
    if (hour < 7 || hour >= 23) return false;
    if (now < this.zoomiesCooldownUntil) return false;

    this.zoomiesUntil = now + durationMs;
    this.zoomiesCooldownUntil = now + 180000;
    this.zoomiesNextTurn = 0;
    this.zoomiesInkAt = 0;
    this.activeTarget = null;
    this.waveAttention = false;
    this.state = 'бесится';
    this.showBubble('⚡', 1600, now, true);
    if (typeof petLog === 'function') {
      petLog('state', 'zoomies_start', { durationMs: Math.round(durationMs) });
    }
    return true;
  }

  startSulking(now = performance.now(), reason = 'ignored', durationMs = 20000 + Math.random() * 18000) {
    this.state = 'обиделся';
    this.sulkStartAt = now;
    this.sulkUntil = now + durationMs;
    this.sulkReason = reason;
    this.sulkMidBubbleShown = false;
    this.sulkPetAccum = 0;
    this.pendingSulk = false;
    this.eatHoldUntil = 0;

    this.threat = {
      mode: 'browser',
      heat: 0,
      danger: 0,
      threatVec: { dx: 0, dy: 0 },
      evadeVec: { dx: 0, dy: 0 },
      sourceType: 'none'
    };
    this.lastThreatAlertAt = -Infinity;

    this.mimic = null;
    this.mimicCooldownUntil = 0;

    this.enteringUntil = 0;
    this.exitingSide = null;
    this.pendingTheftSulkAt = 0;
    this.waveAttention = false;
    this.activeTarget = null;
    this.lookTarget = null;
    this.showBubble('😒', 2000, now, true);
    if (typeof petLog === 'function') {
      petLog('state', 'sulk_start', { reason, durationMs: Math.round(durationMs) });
    }
  }

  onLairTheft(px, py, now = performance.now()) {
    if (this.state === 'мимикрия') {
      this.revealMimic('revealed', now);
    }
    this.wary = Math.min(1, this.wary + 0.35);
    this.trust = Math.max(0, this.trust - 0.06);
    this.setMood('подозрительное', 55000);
    this.showBubble('💢', 1800, now, true);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      this.setActiveTarget(px, py, 1400);
      this.setLookTarget({ x: px, y: py }, 2000);
    }
    for (let i = 0; i < 4; i++) {
      this.ink.push({
        x: this.head.x + (Math.random() * 44 - 22) * this.S,
        y: this.head.y + (Math.random() * 44 - 22) * this.S,
        r: (5 + Math.random() * 6) * this.S,
        a: 0.55,
        fade: 0.014
      });
    }
    this.lairThefts = this.lairThefts.filter((t) => now - t < 60000);
    this.lairThefts.push(now);
    if (this.lairThefts.length >= 2) {
      this.pendingTheftSulkAt = now + 1400;
    }
    if (typeof petLog === 'function') {
      petLog('lair', 'lair_theft', {
        theftCount: this.lairThefts.length,
        reaction: this.lairThefts.length >= 2 ? 'pending_sulk' : 'wary_ink'
      });
    }
  }

  updateMood(nowWallMs = Date.now(), _dt = 0, nowPerfMs = performance.now(), inputAvoidZone = null) {
    if (!this.mood || !MOOD_CONFIGS[this.mood.name]) {
      this.mood = { name: 'спокойное', until: nowWallMs + 90000 };
    }

    if (this.petGlow > 0.65 && (nowWallMs - this.lastPetMoodAt) >= 20000) {
      this.lastPetMoodAt = nowWallMs;
      this.setMood('игривое', 60000 + Math.random() * 50000, nowWallMs);
      if (Math.random() < 0.15) {
        this.startZoomies(nowPerfMs, undefined, inputAvoidZone);
      }
      return;
    }

    if (nowWallMs < this.mood.until) return;

    const hour = new Date(nowWallMs).getHours();
    const night = hour < 7 || hour >= 23;
    const weights = {
      'спокойное': 1.2,
      'игривое': 0.9,
      'ленивое': 0.9,
      'подозрительное': 0.7
    };

    if (night) weights['ленивое'] += 1.2;
    if (this.wary > 0.35) weights['подозрительное'] += 1.1;
    if (this.boredom > 0.6 && this.trust > 0.3) weights['игривое'] += 1.1;

    // Never pick the same non-calm mood twice in a row
    if (this.mood.name !== 'спокойное') {
      weights[this.mood.name] = 0;
    }

    const names = Object.keys(weights);
    let total = 0;
    for (const k of names) total += weights[k];
    let r = Math.random() * total;
    let chosen = 'спокойное';
    for (const k of names) {
      r -= weights[k];
      if (r <= 0) {
        chosen = k;
        break;
      }
    }
    this.setMood(chosen, 60000 + Math.random() * 60000, nowWallMs);
  }

  setActiveTarget(x, y, durationMs = 2500) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const now = performance.now();
    this.lastAbortReason = null;
    this.activeTarget = {
      x,
      y,
      until: now + durationMs,
      startedAt: now,
      lastProgressAt: now,
      lastCheckX: this.head.x,
      lastCheckY: this.head.y,
      bestDist: Math.hypot(x - this.head.x, y - this.head.y)
    };
  }

  setLookTarget(targetOrPoint, durationMs = 3000) {
    if (!targetOrPoint) return;
    const trophy = targetOrPoint.trophy || (Number.isFinite(targetOrPoint.x) && Number.isFinite(targetOrPoint.w) ? targetOrPoint : null);
    const el = targetOrPoint.el || null;
    let x = targetOrPoint.center ? targetOrPoint.center.x : targetOrPoint.x;
    let y = targetOrPoint.center ? targetOrPoint.center.y : targetOrPoint.y;
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (targetOrPoint.rect) {
        x = targetOrPoint.rect.left + targetOrPoint.rect.width / 2;
        y = targetOrPoint.rect.top + targetOrPoint.rect.height / 2;
      } else if (trophy) {
        x = trophy.x;
        y = trophy.y;
      }
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const now = performance.now();
    this.lookTarget = {
      x,
      y,
      el,
      trophy,
      sweepLeftRight: Boolean(targetOrPoint.sweepLeftRight),
      rect: targetOrPoint.rect || null,
      startedAt: now,
      until: now + durationMs
    };
  }

  startObserveSweep(target, durationMs = 2600) {
    if (!target || !target.rect) return;
    this.setLookTarget({ ...target, sweepLeftRight: true }, durationMs);
  }

  resolveLookPoint(target) {
    if (!target) return null;
    if (target.sweepLeftRight) {
      const r = (target.el && target.el.isConnected && typeof target.el.getBoundingClientRect === 'function')
        ? target.el.getBoundingClientRect()
        : target.rect;
      if (r && r.width > 0) {
        const span = Math.max(1, target.until - target.startedAt);
        const prog = Math.max(0, Math.min(1, (performance.now() - target.startedAt) / span));
        return {
          x: r.left + r.width * (0.1 + 0.8 * prog),
          y: r.top + r.height / 2
        };
      }
    }
    if (target.trophy && Number.isFinite(target.trophy.x) && Number.isFinite(target.trophy.y)) {
      return { x: target.trophy.x, y: target.trophy.y };
    }
    if (target.el && target.el.isConnected && typeof target.el.getBoundingClientRect === 'function') {
      const r = target.el.getBoundingClientRect();
      if (r && (r.width > 0 || r.height > 0)) {
        return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
      }
    }
    return { x: target.x, y: target.y };
  }

  getLookPoint(mouse, now = performance.now(), inputAvoidZone = null) {
    if (this.lookTarget && now > this.lookTarget.until) {
      this.lookTarget = null;
    }

    // When frightened or sulking, turn eyes and vision cone AWAY from cursor
    if ((this.state === 'прячется' || this.state === 'обиделся' || this.fear > 0.2) && mouse && mouse.x > -900) {
      return {
        x: Math.max(20, Math.min(this.W - 20, this.head.x + (this.head.x - mouse.x))),
        y: Math.max(20, Math.min(this.H - 20, this.head.y + (this.head.y - mouse.y)))
      };
    }
    if (this.food[0]) return this.food[0];

    const resolvedLook = this.lookTarget ? this.resolveLookPoint(this.lookTarget) : null;

    // Never look at cursor while user is typing (or within 5s after)
    if (inputAvoidZone) {
      if (resolvedLook) {
        const dx = Math.max(inputAvoidZone.left - resolvedLook.x, 0, resolvedLook.x - inputAvoidZone.right);
        const dy = Math.max(inputAvoidZone.top - resolvedLook.y, 0, resolvedLook.y - inputAvoidZone.bottom);
        if (Math.hypot(dx, dy) >= 200) return resolvedLook;
      }
      return this.activeTarget || this.spot;
    }

    const nearDist = mouse && mouse.x > -900 ? Math.hypot(mouse.x - this.head.x, mouse.y - this.head.y) : Infinity;
    const activeFastNearCursor = nearDist < 120 * this.S && (now - mouse.last) < 1000 && mouse.speed > 2;
    if (activeFastNearCursor) return mouse;

    if (resolvedLook) return resolvedLook;

    const nearCursor = mouse && mouse.x > -900 && (now - mouse.last) < 1500 && nearDist < 220 * this.S;
    const boredTrustCursor = mouse && mouse.x > -900 && (now - mouse.last) < 2500 &&
      this.boredom > 0.5 && this.trust > 0.35;

    if (nearCursor) return mouse;
    if (this.activeTarget) return this.activeTarget;
    if (boredTrustCursor) return mouse;
    return this.spot;
  }

  recordShooSample(dx, speed, px, py, now) {
    if (now - this.lastShooTime < 1500) return false;
    const near = Math.hypot(px - this.head.x, py - this.head.y);
    if (near > 200 * this.S || speed < 18 || Math.abs(dx) < 4) {
      return false;
    }
    if (this.lastMoveDx !== 0 && Math.sign(dx) !== Math.sign(this.lastMoveDx)) {
      this.shooReversals.push(now);
    }
    this.lastMoveDx = dx;
    this.shooReversals = this.shooReversals.filter((t) => now - t < 1000);
    if (this.shooReversals.length >= 2) {
      this.shooReversals = [];
      this.lastShooTime = now;
      this.shooAway();
      return true;
    }
    return false;
  }

  shooAway() {
    if (this.trust > 0.35) this.pendingSulk = true;
    this.fear = 1;
    this.wary = 1;
    this.fleeSpot = null;
    this.activeTarget = null;
    this.lookTarget = null;
    this.waveAttention = false;
    if (this.lair && Math.hypot(this.head.x - this.lair.x, this.head.y - this.lair.y) < 160 * this.S) {
      this.lair = null;
    }
    this.trust = Math.max(0, this.trust - 0.08);
    this.setMood('подозрительное', 45000 + Math.random() * 30000);
  }

  isHeadHit(px, py) {
    return Math.hypot(px - this.head.x, py - this.head.y) < 55 * this.S;
  }

  updateThreat(threatSignal, nowMs = performance.now()) {
    if (!threatSignal || typeof threatSignal !== 'object') return this.threat;
    this.threat = {
      mode: threatSignal.mode || 'browser',
      heat: Number.isFinite(threatSignal.heat) ? threatSignal.heat : 0,
      danger: Number.isFinite(threatSignal.danger) ? threatSignal.danger : 0,
      threatVec: threatSignal.threatVec || { dx: 0, dy: 0 },
      evadeVec: threatSignal.evadeVec || { dx: 0, dy: 0 },
      sourceType: threatSignal.sourceType || 'none'
    };
    if (this.threat.danger >= 0.65 && nowMs - this.lastThreatAlertAt > 2500) {
      this.lastThreatAlertAt = nowMs;
      if (typeof petLog === 'function') {
        petLog('state', 'threat_alert', {
          mode: this.threat.mode,
          heat: this.threat.heat,
          danger: this.threat.danger,
          sourceType: this.threat.sourceType,
          threatVec: this.threat.threatVec
        }, { throttleMs: 2000 });
      }
    }
    return this.threat;
  }

  enterMimic(target, opts = {}) {
    if (!target) return false;
    const now = Number.isFinite(opts.now) ? opts.now : performance.now();
    const mode = opts.mode === 'arena' ? 'arena' : 'browser';
    const objectType = opts.objectType || target.domType || target.objectType || target.archetype || 'element';
    const rect = target.rect || null;
    const cx = target.center ? target.center.x : (Number.isFinite(target.x) ? target.x : (rect ? rect.left + rect.width / 2 : this.head.x));
    const cy = target.center ? target.center.y : (Number.isFinite(target.y) ? target.y : (rect ? rect.top + rect.height / 2 : this.head.y));
    const hue = Number.isFinite(target.hue)
      ? target.hue
      : (target.features && Number.isFinite(target.features[15]) ? Math.round(target.features[15] * 360) : this.goalHue);
    const durationMs = Number.isFinite(opts.durationMs) ? opts.durationMs : (8000 + Math.random() * 5000);
    const danger = Number.isFinite(opts.danger) ? opts.danger : (this.threat ? this.threat.danger : 0);
    const heat = Number.isFinite(opts.heat) ? opts.heat : (this.threat ? this.threat.heat : 0);

    this.mimic = {
      mode,
      target,
      objectType,
      el: target.el || null,
      rect: rect ? { ...rect } : null,
      center: { x: cx, y: cy },
      hue,
      radius: target.radius || (rect ? Math.max(16, Math.min(48, Math.max(rect.width, rect.height) * 0.45)) : 24),
      reason: opts.reason || 'danger',
      startedAt: now,
      until: now + durationMs,
      revealCooldownUntil: now + 450,
      treatCooldownUntil: now + 450
    };

    this.state = 'мимикрия';
    this.stateT = 0;
    this.goalHue = hue;
    this.activeTarget = null;
    this.waveAttention = false;
    this.spot = { x: cx, y: cy };
    this.setLookTarget({ x: cx, y: cy }, 2000);

    if (typeof petLog === 'function') {
      petLog('state', 'mimic_enter', {
        mode,
        target: objectType,
        reason: this.mimic.reason,
        danger: Number(danger.toFixed(2)),
        heat: Number(heat.toFixed(2))
      });
    }
    return true;
  }

  tryArenaMimic(arenaObjects = [], threatSignal = null, now = performance.now()) {
    if (this.state === 'мимикрия' || now < this.mimicCooldownUntil) return false;
    const thr = threatSignal || this.threat;
    if (!thr || thr.heat < 0.62) return false;
    const allowed = new Set(['thorn', 'food', 'ink']);
    let best = null;
    let bestD = 160;
    for (const obj of arenaObjects) {
      if (!obj || !allowed.has(obj.objectType || obj.type)) continue;
      const d = Math.hypot((obj.x ?? obj.center?.x ?? 0) - this.head.x, (obj.y ?? obj.center?.y ?? 0) - this.head.y);
      if (d < bestD) {
        bestD = d;
        best = obj;
      }
    }
    if (!best) return false;
    return this.enterMimic(best, {
      mode: 'arena',
      objectType: best.objectType || best.type,
      reason: 'predator',
      danger: thr.danger,
      heat: thr.heat,
      now
    });
  }

  revealMimic(reason = 'revealed', now = performance.now()) {
    if (this.state !== 'мимикрия' || !this.mimic) return false;
    const minGate = reason === 'treat_lure' ? this.mimic.treatCooldownUntil : this.mimic.revealCooldownUntil;
    if (now < minGate) return false;
    return this.exitMimic(reason, now);
  }

  exitMimic(reason = 'timeout', now = performance.now()) {
    if (!this.mimic) return false;
    const durationMs = Math.max(0, Math.round(now - (this.mimic.startedAt || now)));
    const mode = this.mimic.mode;
    this.mimic = null;
    this.mimicCooldownUntil = now + 15000;
    this.stateT = 0;
    if (reason === 'treat_lure') {
      this.state = 'ест';
      this.eatHoldUntil = now + 2800;
    } else if (reason === 'revealed' && this.fear > 0.3) {
      this.state = 'прячется';
    } else {
      this.state = 'гуляет';
    }
    if (typeof petLog === 'function') {
      petLog('state', 'mimic_exit', { reason, durationMs, mode });
    }
    return true;
  }

  pokeHead() {
    if (this.state === 'мимикрия') {
      this.revealMimic('revealed', performance.now());
    }
    if (this.trust > 0.35) this.pendingSulk = true;
    this.fear = 1;
    this.wary = 1;
    this.fleeSpot = null;
    this.activeTarget = null;
    this.lookTarget = null;
    this.waveAttention = false;
    if (this.lair && Math.hypot(this.head.x - this.lair.x, this.head.y - this.lair.y) < 160 * this.S) {
      this.lair = null;
    }
    this.trust = Math.max(0, this.trust - 0.15);
    this.setMood('подозрительное', 45000 + Math.random() * 30000);
    for (let i = 0; i < 24; i++) {
      this.ink.push({
        x: this.head.x + (Math.random() * 60 - 30) * this.S,
        y: this.head.y + (Math.random() * 60 - 30) * this.S,
        r: (10 + Math.random() * 25) * this.S,
        a: 0.7
      });
    }
  }

  spawnFood(px, py) {
    if (this.food.length < 8) {
      this.food.push({ x: px, y: py, h: Math.random() * 360, held: false });
    }
  }

  pushOutOfInputZone(px, py, zone, margin = 200) {
    if (!zone) return { x: px, y: py, inside: false };
    const dxRect = Math.max(zone.left - px, 0, px - zone.right);
    const dyRect = Math.max(zone.top - py, 0, py - zone.bottom);
    const dist = Math.hypot(dxRect, dyRect);
    if (dist >= margin) return { x: px, y: py, inside: false };

    let vx = px - zone.cx;
    let vy = py - zone.cy;
    let len = Math.hypot(vx, vy);
    if (len < 1) {
      vx = this.head.x >= zone.cx ? 1 : -1;
      vy = this.head.y >= zone.cy ? 0.5 : -0.5;
      len = Math.hypot(vx, vy);
    }
    const ux = vx / len;
    const uy = vy / len;
    const halfW = (zone.right - zone.left) / 2;
    const halfH = (zone.bottom - zone.top) / 2;
    const pushDist = Math.max(halfW, halfH) + margin + 15;
    const minX = 40 * this.S;
    const maxX = Math.max(minX, this.W - 40 * this.S);
    const minY = 40 * this.S;
    const maxY = Math.max(minY, this.H - 40 * this.S);

    let nx = zone.cx + ux * pushDist;
    let ny = zone.cy + uy * pushDist;
    if (nx < minX || nx > maxX) nx = zone.cx - ux * pushDist;
    if (ny < minY || ny > maxY) ny = zone.cy - uy * pushDist;

    return {
      x: Math.min(maxX, Math.max(minX, nx)),
      y: Math.min(maxY, Math.max(minY, ny)),
      inside: true
    };
  }

  think(dt, mouse, nowMs = performance.now(), lastActivityTime = mouse.last, inputAvoidZone = null, threatSignal = null) {
    const nowWall = Date.now();
    if (threatSignal) {
      this.updateThreat(threatSignal, nowMs);
    }
    this.updateMood(nowWall, dt, nowMs, inputAvoidZone);
    const moodName = this.mood ? this.mood.name : 'спокойное';
    const moodCfg = this.getMoodConfig();

    this.hunger = Math.min(1, this.hunger + dt * 0.008);
    this.moisture = Math.max(0, this.moisture - dt * 0.004);
    this.boredom = Math.min(1, this.boredom + dt * 0.012);
    // Flight fear decays in ~4s (1.5x slower when suspicious); wariness decays in ~60s
    const fearDecayMult = moodName === 'подозрительное' ? (1 / 1.5) : 1.0;
    this.fear = Math.max(0, this.fear - dt * 0.25 * fearDecayMult);
    this.wary = Math.max(0, this.wary - dt / 60);
    if (this.fear <= 0.05) {
      this.fleeSpot = null;
    }
    this.stateT -= dt;
    const chewDecayMult = moodName === 'ленивое' ? 0.7 : 1.0;
    this.chew = Math.max(0, this.chew - dt * chewDecayMult);
    this.petGlow = Math.max(0, this.petGlow - dt * 0.7);
    if (this.bubble && nowMs >= this.bubble.until) {
      this.bubble = null;
    }

    const hour = new Date(nowWall).getHours();
    const night = hour < 7 || hour >= 23;
    const idle = Math.max(0, (nowMs - lastActivityTime) / 1000);
    const near = Math.hypot(mouse.x - this.head.x, mouse.y - this.head.y);
    const gentlePetting = near < 120 * this.S && mouse.speed > 1 && mouse.speed < 12 && this.fear < 0.2;

    if (gentlePetting && this.state !== 'обиделся') {
      const trustMult = moodName === 'подозрительное' ? 0.5 : 1.0;
      this.trust = Math.min(1, this.trust + dt * 0.03 * trustMult);
      this.boredom = Math.max(0, this.boredom - dt * 0.05);
      this.wary = Math.max(0, this.wary - dt * 0.08);
      this.petGlow = Math.min(1, this.petGlow + dt * 2.5);
    }

    if (this.pendingTheftSulkAt && nowMs >= this.pendingTheftSulkAt) {
      this.pendingTheftSulkAt = 0;
      if (this.fear < 0.2 && this.state !== 'спит') {
        this.startSulking(nowMs, 'theft');
      }
    }
    if (this.pendingSulk && this.fear < 0.15 && this.state !== 'спит' && this.state !== 'обиделся') {
      this.pendingSulk = false;
      this.startSulking(nowMs, 'poked', 20000 + Math.random() * 10000);
    }

    const prevState = this.state;
    if (this.state === 'бесится') {
      if (this.fear > 0.5) {
        this.zoomiesUntil = 0;
        this.state = 'прячется';
        this.stateT = 0;
      } else if (nowMs >= this.zoomiesUntil) {
        this.state = 'гуляет';
        this.stateT = 0;
        this.head.vx *= 0.2;
        this.head.vy *= 0.2;
        this.activeTarget = null;
        this.pantUntil = nowMs + 2600;
        this.showBubble('💨', 1500, nowMs);
        if (typeof petLog === 'function') {
          petLog('state', 'zoomies_pant', { durationMs: 2600 });
        }
      }
    } else if (this.state === 'мимикрия') {
      if (!this.mimic) {
        this.exitMimic('target_lost', nowMs);
      } else {
        const m = this.mimic;
        if (m.el) {
          if (!m.el.isConnected) {
            this.exitMimic('target_lost', nowMs);
          } else if (typeof m.el.getBoundingClientRect === 'function') {
            const r = m.el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2 || r.right < 0 || r.bottom < 0 || r.left > this.W || r.top > this.H) {
              this.exitMimic('target_lost', nowMs);
            } else {
              m.rect = { left: r.left, top: r.top, width: r.width, height: r.height };
              m.center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
          }
        }
        if (this.mimic) {
          if (this.food.length > 0 && nowMs >= m.treatCooldownUntil) {
            this.exitMimic('treat_lure', nowMs);
          } else if (nowMs >= m.until) {
            this.exitMimic('timeout', nowMs);
          } else if ((m.reason === 'danger' || m.reason === 'predator') && (nowMs - m.startedAt > 1500) && this.threat.danger < 0.25) {
            this.exitMimic('threat_cleared', nowMs);
          }
        }
      }
    } else if (this.state === 'обиделся') {
      if (this.fear > 0.5) {
        this.sulkUntil = 0;
        this.state = 'прячется';
        this.stateT = 0;
      } else if (this.food.length > 0) {
        this.sulkUntil = 0;
        this.state = 'ест';
        this.stateT = 0;
        this.eatHoldUntil = nowMs + 2800 + Math.random() * 700;
        this.showBubble('🙂', 1500, nowMs, true);
        if (typeof petLog === 'function') {
          petLog('state', 'sulk_forgive', { via: 'food' });
        }
      } else if (nowMs >= this.sulkUntil) {
        this.state = 'гуляет';
        this.stateT = 0;
      } else {
        if (!this.sulkMidBubbleShown && nowMs - this.sulkStartAt > (this.sulkUntil - this.sulkStartAt) * 0.48) {
          this.sulkMidBubbleShown = true;
          this.showBubble('...', 1800, nowMs);
        }
        if (gentlePetting && nowMs - this.sulkStartAt > 5000) {
          this.sulkPetAccum += dt;
          if (this.sulkPetAccum >= 2.5) {
            this.sulkUntil = 0;
            this.state = 'гуляет';
            this.stateT = 0;
            this.trust = Math.min(1, this.trust + 0.04);
            this.showBubble('🙂', 1500, nowMs, true);
            if (typeof petLog === 'function') {
              petLog('state', 'sulk_forgive', { via: 'petting' });
            }
          }
        }
      }
    } else {
      const eatActive = Boolean(this.food.length || this.chew > 0);
      const eatHold = this.state === 'ест' && (nowMs < this.eatHoldUntil || (this.hunger > 0.72 && this.stateT < 4.5));
      const score = {
        'прячется': this.fear * 3,
        'ест': (eatActive || eatHold) ? 0.65 + this.hunger : 0,
        'спит': idle > 45 ? 1.2 + (night ? 0.35 : 0) : 0,
        'гуляет': 0.45
      };
      score[this.state] = (score[this.state] || 0) + 0.15;

      const best = Object.keys(score).reduce((a, b) => (score[b] > score[a] ? b : a));
      if (best !== this.state) {
        this.state = best;
        this.stateT = 0;
        if (best === 'ест') {
          this.eatHoldUntil = nowMs + 2800 + Math.random() * 700;
        }
        if (prevState === 'спит' && best !== 'спит') {
          this.setMood('ленивое', 45000 + Math.random() * 35000, nowWall);
        }
      }
    }

    if (this.activeTarget && nowMs > this.activeTarget.until) {
      this.activeTarget = null;
    }
    if (this.activeTarget) {
      const curDist = Math.hypot(this.activeTarget.x - this.head.x, this.activeTarget.y - this.head.y);
      const movedPx = Math.hypot(
        this.head.x - (this.activeTarget.lastCheckX ?? this.head.x),
        this.head.y - (this.activeTarget.lastCheckY ?? this.head.y)
      );
      if (curDist <= this.activeTarget.bestDist - Math.max(4, 15 * this.S)) {
        this.activeTarget.bestDist = curDist;
        this.activeTarget.lastProgressAt = nowMs;
        this.activeTarget.lastCheckX = this.head.x;
        this.activeTarget.lastCheckY = this.head.y;
      } else if (curDist > 65 * this.S && nowMs - this.activeTarget.lastProgressAt > 2500) {
        if (movedPx >= 6 && curDist < this.activeTarget.bestDist) {
          // Still actively making small progress toward target
          this.activeTarget.bestDist = curDist;
          this.activeTarget.lastProgressAt = nowMs;
          this.activeTarget.lastCheckX = this.head.x;
          this.activeTarget.lastCheckY = this.head.y;
        } else {
          // Stuck target (no real movement / blocked by obstacle) -> reset and notify orchestrator
          this.lastAbortReason = { reason: 'stuck_2.5s', dist: Math.round(curDist), ts: nowMs };
          this.activeTarget = null;
          this.spot = {
            x: this.W * (0.2 + Math.random() * 0.65),
            y: this.H * (0.35 + Math.random() * 0.5)
          };
          this.stateT = 3 + Math.random() * 3;
        }
      }
    }
    if (this.lookTarget && nowMs > this.lookTarget.until) {
      this.lookTarget = null;
    }

    const home = this.getHomeZone(inputAvoidZone);
    let tx = this.activeTarget ? this.activeTarget.x : this.spot.x;
    let ty = this.activeTarget ? this.activeTarget.y : this.spot.y;
    let pull = this.activeTarget ? 0.9 : 0.6;

    if (this.state === 'гуляет' && !this.activeTarget && this.stateT <= 0) {
      this.stateT = 4 + Math.random() * 4;
      this.spot = {
        x: this.W * (0.2 + Math.random() * 0.65),
        y: this.H * (0.35 + Math.random() * 0.5)
      };
    }

    if (this.state === 'прячется') {
      if (!this.fleeSpot) {
        this.fleeSpot = {
          x: mouse.x < this.W / 2 ? this.W - 70 * this.S : 70 * this.S,
          y: this.H - 90 * this.S
        };
      }
      tx = this.fleeSpot.x;
      ty = this.fleeSpot.y;
      pull = 3;
      this.goalHue = 205;
    } else if (this.state === 'мимикрия' && this.mimic) {
      tx = this.mimic.center.x;
      ty = this.mimic.center.y;
      pull = 2.0;
      this.goalHue = this.mimic.hue;
      this.spot = { x: tx, y: ty };
    } else if (this.state === 'ест') {
      const f = this.food[0];
      tx = this.head.x;
      ty = this.head.y;
      pull = 1.4;
      if (f && !this.chew) {
        if (!f.held) {
          tx = f.x;
          ty = f.y - 45 * this.S;
          f.held = Math.hypot(f.x - this.head.x, f.y - this.head.y) < 85 * this.S;
        } else {
          const k = Math.min(1, dt * 5);
          f.x += (this.head.x - f.x) * k;
          f.y += (this.head.y + 20 * this.S - f.y) * k;
          if (Math.hypot(f.x - this.head.x, f.y - this.head.y - 20 * this.S) < 6 * this.S) {
            this.food.shift();
            this.chew = 1.8;
            this.hunger = Math.max(0, this.hunger - 0.3);
            this.trust = Math.min(1, this.trust + 0.05);
            this.goalHue = f.h;
            this.setMood('игривое', 60000 + Math.random() * 50000, nowWall);
            if (Math.random() < 0.15) {
              this.startZoomies(nowMs, undefined, inputAvoidZone);
            }
          }
        }
      }
    } else if (this.state === 'бесится') {
      if (nowMs >= this.zoomiesNextTurn) {
        let zx = 60 * this.S + Math.random() * Math.max(40, this.W - 120 * this.S);
        let zy = 60 * this.S + Math.random() * Math.max(40, this.H - 120 * this.S);
        if (inputAvoidZone) {
          const safe = this.pushOutOfInputZone(zx, zy, inputAvoidZone, 200);
          zx = safe.x;
          zy = safe.y;
        }
        this.spot = { x: zx, y: zy };
        this.zoomiesNextTurn = nowMs + 450 + Math.random() * 400;
      }
      tx = this.spot.x;
      ty = this.spot.y;
      pull = 3.2;
      this.boredom = Math.max(0, this.boredom - dt * 0.08);
      if (nowMs >= this.zoomiesInkAt && this.ink.length < 18) {
        this.zoomiesInkAt = nowMs + 350;
        const count = Math.random() < 0.5 ? 1 : 2;
        for (let k = 0; k < count; k++) {
          this.ink.push({
            x: this.head.x + (Math.random() * 26 - 13) * this.S,
            y: this.head.y + (Math.random() * 26 - 13) * this.S,
            r: (6 + Math.random() * 4) * this.S,
            a: 0.4,
            fade: 0.02
          });
        }
      }
    } else if (this.state === 'мимикрия') {
      if (!this.mimic) {
        this.exitMimic('target_lost', nowMs);
      } else {
        const m = this.mimic;
        if (m.el) {
          if (!m.el.isConnected) {
            this.exitMimic('target_lost', nowMs);
          } else if (typeof m.el.getBoundingClientRect === 'function') {
            const r = m.el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2 || r.right < 0 || r.bottom < 0 || r.left > this.W || r.top > this.H) {
              this.exitMimic('target_lost', nowMs);
            } else {
              m.rect = { left: r.left, top: r.top, width: r.width, height: r.height };
              m.center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
          }
        }
        if (this.mimic) {
          if (this.food.length > 0 && nowMs >= m.treatCooldownUntil) {
            this.exitMimic('treat_lure', nowMs);
          } else if (nowMs >= m.until) {
            this.exitMimic('timeout', nowMs);
          } else if ((m.reason === 'danger' || m.reason === 'predator') && (nowMs - m.startedAt > 1500) && this.threat.danger < 0.25) {
            this.exitMimic('threat_cleared', nowMs);
          }
        }
      }
    } else if (this.state === 'обиделся') {
      const sulkLair = this.lair ? home : this.chooseLair(null, inputAvoidZone);
      tx = sulkLair.x;
      ty = sulkLair.y;
      pull = 0.65;
    } else if (this.state === 'спит') {
      const sleepLair = this.lair ? home : this.chooseLair(null, inputAvoidZone);
      tx = sleepLair.x;
      ty = sleepLair.y;
      pull = 0.45;
      this.goalHue = 260;
    }

    if (this.exitingSide) {
      tx = this.exitingSide === 'left' ? -75 * this.S : this.W + 75 * this.S;
      ty = this.head.y;
      pull = 2.4;
    }

    if (nowMs < this.pantUntil && this.state !== 'прячется' && this.state !== 'бесится' && !this.exitingSide) {
      pull = 0.15;
    }

    this.spot.x = Math.min(this.W - 60 * this.S, Math.max(60 * this.S, this.spot.x));
    this.spot.y = Math.min(this.H - 70 * this.S, Math.max(60 * this.S, this.spot.y));

    if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
      tx = home.x;
      ty = home.y;
    }

    // Apply 200px input avoidance to ALL movement (except smooth screen exit)
    if (inputAvoidZone && !this.exitingSide) {
      const safeSpot = this.pushOutOfInputZone(this.spot.x, this.spot.y, inputAvoidZone, 200);
      this.spot.x = safeSpot.x;
      this.spot.y = safeSpot.y;

      const headNear = this.pushOutOfInputZone(this.head.x, this.head.y, inputAvoidZone, 200);
      if (headNear.inside) {
        tx = headNear.x;
        ty = headNear.y;
        pull = Math.max(pull, 2.5);
      } else {
        const safeTarget = this.pushOutOfInputZone(tx, ty, inputAvoidZone, 200);
        tx = safeTarget.x;
        ty = safeTarget.y;
      }
    }

    let speedMult = this.state === 'прячется' ? 1.0 : moodCfg.speedMult;
    let maxSpeed = 250 * speedMult;
    if (this.exitingSide) {
      speedMult = 1.0;
      maxSpeed = 340;
    } else if (this.state === 'бесится') {
      speedMult = 1.0;
      maxSpeed = 620;
    } else if (nowMs < this.pantUntil && this.state !== 'прячется') {
      speedMult = 0.6;
      maxSpeed = 120;
    } else {
      pull *= speedMult;
    }
    const damp = Math.pow(0.95, dt * 60);
    const rawVx = (this.head.vx + (tx - this.head.x) * pull * dt) * damp;
    const rawVy = (this.head.vy + (ty - this.head.y) * pull * dt) * damp;
    this.head.vx = Number.isFinite(rawVx) ? Math.min(maxSpeed, Math.max(-maxSpeed, rawVx)) : 0;
    this.head.vy = Number.isFinite(rawVy) ? Math.min(maxSpeed, Math.max(-maxSpeed, rawVy)) : 0;
    this.head.x += this.head.vx * dt * 3;
    this.head.y += this.head.vy * dt * 3;

    const isBorderTransit = Boolean(this.exitingSide || nowMs < this.enteringUntil);
    const minX = isBorderTransit ? -80 * this.S : 40 * this.S;
    const maxX = isBorderTransit ? this.W + 80 * this.S : Math.max(40 * this.S, this.W - 40 * this.S);
    const minY = isBorderTransit ? -80 * this.S : 40 * this.S;
    const maxY = Math.max(minY, this.H - 40 * this.S);
    this.head.x = Number.isFinite(this.head.x) ? Math.min(maxX, Math.max(minX, this.head.x)) : home.x;
    this.head.y = Number.isFinite(this.head.y) ? Math.min(maxY, Math.max(minY, this.head.y)) : home.y;

    this.hue += ((this.goalHue - this.hue + 540) % 360 - 180) * dt * 0.8;
    mouse.speed *= Math.pow(0.9, dt * 60);

    if (prevState !== this.state && typeof petLog === 'function') {
      petLog('state', 'state_change', {
        prev: prevState,
        next: this.state,
        hunger: Number(this.hunger.toFixed(2)),
        boredom: Number(this.boredom.toFixed(2)),
        trust: Number(this.trust.toFixed(2)),
        fear: Number(this.fear.toFixed(2)),
        wary: Number(this.wary.toFixed(2))
      });
    }

    return prevState !== this.state;
  }

  getSnapshot() {
    return {
      state: this.state,
      hunger: this.hunger,
      moisture: this.moisture,
      boredom: this.boredom,
      trust: this.trust,
      fear: this.fear,
      wary: this.wary,
      hue: this.hue,
      yNorm: Math.min(0.85, Math.max(0.2, this.head.y / Math.max(1, this.H))),
      mood: this.mood ? { name: this.mood.name, until: this.mood.until } : { name: 'спокойное', until: Date.now() + 90000 },
      phase: this.phase ? { ...this.phase } : null,
      presetId: this.presetId,
      accessoryId: this.accessoryId,
      temperament: { ...this.temperament }
    };
  }
}

window.OctopusBrain = OctopusBrain;
})();
