// sensors.js — Privacy-first DOM & environment sensor parser (v3: 50-feature candidates)

(() => {
  if (window.PetSensors) return;

const V3_DOM_TYPES = ['button', 'icon', 'image', 'video', 'heading', 'modal', 'code'];
const V3_SITE_MOODS = ['video', 'shop', 'code', 'article', 'social'];
const V3_PET_MOODS = ['спокойное', 'игривое', 'ленивое', 'подозрительное'];

class PetSensors {
  constructor() {
    this.STOP_DOMAINS = [
      'mail.google.com',
      'outlook.live.com',
      'mail.yandex.ru',
      'e.mail.ru',
      'online.sberbank.ru',
      'tinkoff.ru',
      'tbank.ru',
      'alfabank.ru',
      'vtb.ru',
      'paypal.com'
    ];

    this.scrollSpeed = 0;
    this.lastScrollY = window.scrollY;
    this.lastScrollTime = performance.now();
    this.lastActivityTime = performance.now();

    this.typingTimestamps = [];
    this.lastTypingTime = -Infinity;
    this.activeInputEl = null;

    this.pageWetness = 0.2;
    this.lastWetnessCheck = 0;
    this.lastScanMs = 0;
    this.lastThreatLogAt = -Infinity;

    this.siteMood = 'general';
    this.lastSiteMoodCheck = 0;
    this.lastSiteMoodPath = window.location.pathname || '';

    this.CANDIDATE_SELECTOR =
      'a, button, input, textarea, select, img, video, audio, canvas, iframe, svg, ' +
      'p, h1, h2, h3, hr, dialog, [role="dialog"], [role="alert"], progress, ' +
      'blockquote, pre, code, table, header, nav, aside, footer, [role="button"], [contenteditable="true"]';
    this.visibleSet = new Set();
    this.observedElements = new WeakSet();
    this.io = null;
    this.mo = null;

    this.onScroll = this.onScroll.bind(this);
    this.onKeyDown = this.onKeyDown.bind(this);

    window.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('keydown', this.onKeyDown, { passive: true });
    this.initObservers();
  }

  observeElement(el) {
    if (!el || el.nodeType !== 1 || !this.io || this.observedElements.has(el)) return;
    if (el.id === 'octopus-pet-overlay-host') return;
    this.observedElements.add(el);
    this.io.observe(el);
  }

  observeSubtree(root) {
    if (!root || root.nodeType !== 1) return;
    if (root.matches && root.matches(this.CANDIDATE_SELECTOR)) {
      this.observeElement(root);
    }
    if (root.querySelectorAll) {
      const list = root.querySelectorAll(this.CANDIDATE_SELECTOR);
      for (let i = 0; i < list.length; i++) {
        this.observeElement(list[i]);
      }
    }
  }

  initObservers() {
    if (typeof IntersectionObserver !== 'undefined') {
      this.io = new IntersectionObserver((entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            this.visibleSet.add(entry.target);
          } else {
            this.visibleSet.delete(entry.target);
          }
        }
      }, { threshold: 0 });

      const initial = document.querySelectorAll(this.CANDIDATE_SELECTOR);
      for (let i = 0; i < initial.length; i++) {
        this.observeElement(initial[i]);
      }
    }

    if (typeof MutationObserver !== 'undefined' && document.documentElement) {
      this.mo = new MutationObserver((mutations) => {
        for (const m of mutations) {
          for (const node of m.addedNodes) {
            if (node.nodeType === 1) this.observeSubtree(node);
          }
          for (const node of m.removedNodes) {
            if (node.nodeType === 1) {
              this.visibleSet.delete(node);
            }
          }
        }
      });
      this.mo.observe(document.documentElement, { childList: true, subtree: true });
    }
  }

  isDomainBlocked() {
    const host = (window.location.hostname || '').toLowerCase();
    return this.STOP_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
  }

  isElementPrivateOrIgnored(el) {
    if (!el || el.nodeType !== 1) return true;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'TEMPLATE' || tag === 'NOSCRIPT' || tag === 'HEAD' || tag === 'META' || tag === 'LINK') {
      return true;
    }
    if (tag === 'INPUT' && (el.type || '').toLowerCase() === 'password') {
      return true;
    }
    // Skip already stolen elements so they don't re-enter targets
    if (el.dataset && el.dataset.octopusStolen === '1') return true;
    if (el.id === 'octopus-pet-overlay-host') return true;

    const style = window.getComputedStyle(el);
    if (style.display === 'none' || style.visibility === 'hidden' || parseFloat(style.opacity) === 0) {
      return true;
    }

    // Ignore empty layout containers (div/section without direct text or media)
    if ((tag === 'DIV' || tag === 'SECTION') && el.children.length > 0 && (!el.innerText || el.innerText.trim().length === 0)) {
      return true;
    }
    return false;
  }

  markActivity(now = performance.now()) {
    this.lastActivityTime = now;
  }

  onScroll() {
    const now = performance.now();
    this.lastActivityTime = now;
    const dt = Math.max(16, now - this.lastScrollTime);
    const dy = Math.abs(window.scrollY - this.lastScrollY);
    this.scrollSpeed = Math.min(1, (dy / dt) * 0.5);
    this.lastScrollY = window.scrollY;
    this.lastScrollTime = now;
  }

  onKeyDown() {
    // Never read e.key or input values! Only track typing cadence and active input bounds.
    const now = performance.now();
    this.lastActivityTime = now;
    this.typingTimestamps.push(now);
    this.typingTimestamps = this.typingTimestamps.filter((t) => now - t < 2000);

    const active = document.activeElement;
    if (!active || this.isElementPrivateOrIgnored(active)) return;

    const tag = (active.tagName || '').toUpperCase();
    const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable;
    if (!isEditable) return;

    this.lastTypingTime = now;
    this.activeInputEl = active;
  }

  getInputAvoidZone(now = performance.now()) {
    if (now - this.lastTypingTime >= 5000 || !this.activeInputEl || !this.activeInputEl.isConnected) {
      return null;
    }
    const rect = this.activeInputEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      left: rect.left,
      top: rect.top,
      right: rect.right,
      bottom: rect.bottom,
      cx: rect.left + rect.width / 2,
      cy: rect.top + rect.height / 2
    };
  }

  distToRect(px, py, rect) {
    const dx = Math.max(rect.left - px, 0, px - rect.right);
    const dy = Math.max(rect.top - py, 0, py - rect.bottom);
    return Math.hypot(dx, dy);
  }

  static computeThreatSignal(opts = {}) {
    const mode = opts.mode === 'arena' ? 'arena' : 'browser';
    const head = opts.head || { x: 0, y: 0 };
    const scale = Number.isFinite(opts.scale) && opts.scale > 0 ? opts.scale : 0.5;
    const moodName = opts.moodName || 'спокойное';
    const trust = Number.isFinite(opts.trust) ? opts.trust : 0.2;

    let heat = 0;
    let approachSpeed = 0;
    let srcX = null;
    let srcY = null;
    let sourceType = 'none';

    if (mode === 'arena' && opts.arena) {
      const selfMass = Math.max(1, opts.arena.selfMass || 1);
      const predators = Array.isArray(opts.arena.predators) ? opts.arena.predators : [];
      const hazards = Array.isArray(opts.arena.hazards) ? opts.arena.hazards : [];

      for (const p of predators) {
        if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
        const pMass = p.mass || 1;
        if (pMass <= selfMass * 1.05) continue;
        const massRatio = Math.min(1, (pMass - selfMass) / Math.max(1, selfMass * 2));
        const d = Math.max(1, Math.hypot(p.x - head.x, p.y - head.y));
        const maxRange = 320 + 80 * massRatio;
        const prox = Math.max(0, 1 - d / maxRange);
        const pHeat = Math.min(1, prox * (0.4 + 0.6 * massRatio));
        if (pHeat > heat) {
          heat = pHeat;
          srcX = p.x;
          srcY = p.y;
          sourceType = 'predator';
          const vx = p.vx || 0;
          const vy = p.vy || 0;
          approachSpeed = Math.max(0, ((head.x - p.x) * vx + (head.y - p.y) * vy) / d);
        }
      }

      for (const h of hazards) {
        if (!h || !Number.isFinite(h.x) || !Number.isFinite(h.y)) continue;
        const d = Math.max(1, Math.hypot(h.x - head.x, h.y - head.y));
        const hRange = (h.radius || 40) + 120;
        const prox = Math.max(0, 1 - d / hRange);
        const hHeat = Math.min(1, prox * (h.danger ?? 0.85));
        if (hHeat > heat) {
          heat = hHeat;
          srcX = h.x;
          srcY = h.y;
          sourceType = 'hazard';
          approachSpeed = 0;
        }
      }
    } else {
      const inputAvoidZone = opts.inputAvoidZone || null;
      const mouse = opts.mouse || null;

      let inputHeat = 0;
      if (inputAvoidZone && Number.isFinite(inputAvoidZone.cx) && Number.isFinite(inputAvoidZone.cy)) {
        const dx = Math.max(inputAvoidZone.left - head.x, 0, head.x - inputAvoidZone.right);
        const dy = Math.max(inputAvoidZone.top - head.y, 0, head.y - inputAvoidZone.bottom);
        const dRect = Math.hypot(dx, dy);
        inputHeat = Math.max(0, Math.min(1, 1 - dRect / 220));
      }

      let cursorHeat = 0;
      let cursorApproach = 0;
      if (mouse && Number.isFinite(mouse.x) && mouse.x > -900) {
        const dMouse = Math.hypot(mouse.x - head.x, mouse.y - head.y);
        const range = 260 * scale + 40;
        const prox = Math.max(0, 1 - dMouse / range);
        const spd = mouse.speed || 0;
        const spdFactor = Math.min(1, spd / 45);
        cursorHeat = Math.min(1, prox * (0.25 + 0.75 * spdFactor));
        cursorApproach = spd * prox;
      }

      if (inputHeat >= cursorHeat && inputHeat > 0) {
        heat = inputHeat;
        srcX = inputAvoidZone.cx;
        srcY = inputAvoidZone.cy;
        sourceType = 'input';
      } else if (cursorHeat > 0) {
        heat = cursorHeat;
        srcX = mouse.x;
        srcY = mouse.y;
        sourceType = 'cursor';
        approachSpeed = cursorApproach;
      }
      if (inputHeat > 0.2 && cursorHeat > 0.2) {
        heat = Math.min(1, Math.max(inputHeat, cursorHeat) + 0.15);
      }
    }

    let threatVec = { dx: 0, dy: 0 };
    let evadeVec = { dx: 0, dy: 0 };
    if (srcX !== null && srcY !== null) {
      const len = Math.hypot(srcX - head.x, srcY - head.y);
      if (len > 1) {
        const dx = (srcX - head.x) / len;
        const dy = (srcY - head.y) / len;
        threatVec = { dx: Number(dx.toFixed(3)), dy: Number(dy.toFixed(3)) };
        evadeVec = { dx: Number((-dx).toFixed(3)), dy: Number((-dy).toFixed(3)) };
      }
    }

    const approachBoost = Math.min(0.25, approachSpeed * 0.008);
    const moodBoost = heat > 0.08 && moodName === 'подозрительное' ? 0.14 : 0;
    const trustBoost = heat > 0.08 ? Math.max(0, 0.4 - trust) * 0.35 : 0;
    const danger = Math.max(0, Math.min(1, heat * (1 + approachBoost) + moodBoost + trustBoost));

    return {
      mode,
      heat: Number(heat.toFixed(3)),
      danger: Number(danger.toFixed(3)),
      threatVec,
      evadeVec,
      sourceType
    };
  }

  computeThreatSignal(opts = {}) {
    return PetSensors.computeThreatSignal(opts);
  }

  parseRgb(str) {
    if (!str || str === 'transparent') return null;
    const m = str.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
    if (!m) return null;
    if (m[4] !== undefined && parseFloat(m[4]) === 0) return null;
    return [parseInt(m[1], 10), parseInt(m[2], 10), parseInt(m[3], 10)];
  }

  rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b), min = Math.min(r, g, b);
    let h = 0, s = 0;
    const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h /= 6;
    }
    return [h, s, l];
  }

  updateEnvironment(now) {
    // Decay scroll speed
    if (now - this.lastScrollTime > 120) {
      this.scrollSpeed *= 0.85;
    }
    // Prune old typing timestamps
    this.typingTimestamps = this.typingTimestamps.filter((t) => now - t < 2000);
    if (now - this.lastTypingTime >= 5000) {
      this.activeInputEl = null;
    }

    if (now - this.lastWetnessCheck > 2000) {
      this.lastWetnessCheck = now;
      const bg = window.getComputedStyle(document.body || document.documentElement).backgroundColor;
      const [r, g, b] = this.parseRgb(bg) || [245, 245, 245];
      const [, s] = this.rgbToHsl(r, g, b);
      this.pageWetness = Math.min(1, s * 1.2 + 0.1);
    }
  }

  detectMediaType(el, tag, rect) {
    if (!el) return 'none';
    if (tag === 'VIDEO' || (el.querySelector && el.querySelector('video'))) {
      return 'video';
    }
    if (tag === 'IFRAME' && rect.width >= 160 && rect.height >= 100) {
      return 'video';
    }
    const imgEl = tag === 'IMG' ? el : (el.querySelector ? el.querySelector('img') : null);
    if (imgEl) {
      const src = ((imgEl.currentSrc || imgEl.src || '').split('?')[0] || '').toLowerCase();
      if (src.endsWith('.gif')) return 'gif';
      if (Math.max(rect.width, rect.height) < 48) return 'icon';
      return 'image';
    }
    if (tag === 'SVG') {
      return Math.max(rect.width, rect.height) < 48 ? 'icon' : 'image';
    }
    return 'none';
  }

  classifySimpleArchetype(el, features, mediaType = 'none') {
    const tag = (el.tagName || '').toUpperCase();
    if (features[12] > 0.5) return features[13] > 0.5 ? 'screen_hot' : 'screen';
    if (features[14] > 0.5) return 'input';
    if (mediaType === 'icon') return 'berry';
    if (tag === 'IMG' || tag === 'SVG') return 'fruit';
    if (features[4] > 0.7 && features[2] < 0.08) return 'bubble';
    if (tag === 'BUTTON' || el.getAttribute('role') === 'button') return 'nut';
    return 'berry';
  }

  getSiteMood(force = false) {
    if (this.isDomainBlocked()) {
      this.siteMood = 'general';
      return this.siteMood;
    }
    const now = performance.now();
    const curPath = window.location.pathname || '';
    if (force || curPath !== this.lastSiteMoodPath || now - this.lastSiteMoodCheck > 10000) {
      this.lastSiteMoodPath = curPath;
      this.lastSiteMoodCheck = now;
      const prev = this.siteMood;
      if (window.PetArchetypes && typeof window.PetArchetypes.detectSiteMood === 'function') {
        this.siteMood = window.PetArchetypes.detectSiteMood(false);
      } else {
        this.siteMood = 'general';
      }
      if (this.siteMood !== prev && typeof petLog === 'function') {
        petLog('vocab', 'site_mood', { prev, next: this.siteMood });
      }
    }
    return this.siteMood;
  }

  domTypeToArchetype(domType, isPlaying = 0) {
    switch (domType) {
      case 'video': return isPlaying ? 'screen_hot' : 'screen';
      case 'button': return 'nut';
      case 'icon': return 'berry';
      case 'image': return 'fruit';
      case 'heading': return 'cliff';
      case 'modal': return 'burrow';
      case 'code': return 'twig';
      case 'input': return 'burrow';
      default: return 'toy';
    }
  }

  extractPublicLabel(el, maxLen = 80) {
    if (!el || el.nodeType !== 1) return '';
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) return '';
    if (typeof el.closest === 'function' && el.closest('input, textarea, select, [contenteditable="true"]')) {
      return '';
    }
    const aria = el.getAttribute ? el.getAttribute('aria-label') : '';
    const title = el.getAttribute ? el.getAttribute('title') : '';
    let alt = el.getAttribute ? el.getAttribute('alt') : '';
    if (!alt && el.querySelector) {
      const img = el.querySelector('img[alt]');
      if (img) alt = img.getAttribute('alt') || '';
    }
    const rawText = aria || title || alt || (el.innerText || '');
    if (!rawText || typeof rawText !== 'string') return '';
    return rawText.replace(/\s+/g, ' ').trim().slice(0, maxLen);
  }

  buildCandidateVector50(params) {
    const entityType = params.entityType || 'dom';
    const domType = params.domType || '';
    const v = new Array(50).fill(0);

    // 0..3: entity type one-hot
    v[0] = entityType === 'dom' ? 1 : 0;
    v[1] = entityType === 'trophy' ? 1 : 0;
    v[2] = entityType === 'cursor' ? 1 : 0;
    v[3] = entityType === 'lair' ? 1 : 0;

    // 4..10: DOM archetype one-hot (7)
    const dtIdx = V3_DOM_TYPES.indexOf(domType);
    if (dtIdx >= 0) v[4 + dtIdx] = 1;

    // 11..19: item visual & semantic traits (9)
    v[11] = params.widthNorm || 0;
    v[12] = params.heightNorm || 0;
    v[13] = params.areaNorm || 0;
    v[14] = params.roundness || 0;
    v[15] = params.hueNorm || 0;
    v[16] = params.saturation || 0;
    v[17] = params.lightness ?? 0.5;
    v[18] = params.isClickable ? 1 : 0;
    v[19] = params.isHotOrPlaying ? 1 : 0;

    // 20..23: object state & distance (4)
    v[20] = params.trophyAlive ? 1 : 0;
    v[21] = params.trophyTired ? 1 : 0;
    v[22] = params.trophyInLair ? 1 : 0;
    v[23] = Math.max(0, Math.min(1, params.distNorm ?? 0.3));

    // 24..27: affinity + Stage 4 slots (4)
    v[24] = Math.max(-1, Math.min(1, params.affinityValence ?? 0));
    v[25] = Math.max(0, Math.min(1, params.affinityFamiliarity ?? 0));
    v[26] = 0; // word_valence (Stage 4)
    v[27] = 0; // phase_match (Stage 4)

    // 28..32: environment (5)
    v[28] = params.scrollSpeed || 0;
    v[29] = params.typingRate || 0;
    v[30] = params.cursorThreat || 0;
    v[31] = params.pageWetness ?? 0.2;
    v[32] = params.isNight ? 1 : 0;

    // 33..37: site mood one-hot (5) ('general' = all 0)
    const smIdx = V3_SITE_MOODS.indexOf(params.siteMood || 'general');
    if (smIdx >= 0) v[33 + smIdx] = 1;

    // 38..42: pet needs & trust (5)
    v[38] = params.hunger ?? 0.2;
    v[39] = params.moisture ?? 0.8;
    v[40] = params.boredom ?? 0.2;
    v[41] = params.trust ?? 0.6;
    v[42] = params.wary ?? 0;

    // 43..46: pet mood one-hot (4)
    const pmIdx = V3_PET_MOODS.indexOf(params.petMood || 'спокойное');
    v[43 + (pmIdx >= 0 ? pmIdx : 0)] = 1;

    // 47..49: pet temperament (3)
    v[47] = params.klepto ?? 0.5;
    v[48] = params.mischief ?? 0.5;
    v[49] = params.caution ?? 0.5;

    return v;
  }

  scanInCone(brain, mouse, now, worldActions = null) {
    const t0 = performance.now();
    this.updateEnvironment(now);
    const inputAvoidZone = this.getInputAvoidZone(now);
    const hour = new Date().getHours();
    const isNight = (hour >= 23 || hour < 7) ? 1 : 0;
    const siteMood = this.getSiteMood();
    const envTypingRate = Math.min(1, this.typingTimestamps.length / 10);
    const threat = this.computeThreatSignal({
      mode: 'browser',
      head: brain.head,
      scale: brain.S,
      inputAvoidZone,
      mouse,
      moodName: brain.mood ? brain.mood.name : 'спокойное',
      trust: brain.trust,
      now
    });
    const envCursorThreat = threat.danger;

    const envMeta = {
      scrollSpeed: this.scrollSpeed,
      typingRate: envTypingRate,
      cursorThreat: envCursorThreat,
      pageWetness: this.pageWetness,
      isNight,
      siteMood
    };

    if (this.isDomainBlocked()) {
      this.lastScanMs = performance.now() - t0;
      return {
        targets: [],
        playingVideo: null,
        inputAvoidZone,
        threat,
        lastActivityTime: this.lastActivityTime,
        scanMs: this.lastScanMs,
        siteMood: 'general',
        env: envMeta
      };
    }

    const W = window.innerWidth;
    const H = window.innerHeight;
    const diag = Math.max(1, Math.hypot(W, H));
    const eyeX = brain.head.x;
    const eyeY = brain.head.y - 2 * brain.S;
    const look = brain.getLookPoint(mouse, now, inputAvoidZone);
    const coneAngle = Math.atan2(look.y - eyeY, look.x - eyeX);
    const radius = 0.5 * Math.sqrt((W * H) / Math.PI);
    const halfFov = Math.PI / 4;

    // Ensure all <video> elements are tracked even if IntersectionObserver missed dynamic attach
    const videos = document.getElementsByTagName('video');
    for (let v = 0; v < videos.length; v++) {
      this.observeElement(videos[v]);
      const vr = videos[v].getBoundingClientRect();
      if (vr.width >= 120 && vr.height >= 80 && vr.right > 0 && vr.bottom > 0 && vr.left < W && vr.top < H) {
        this.visibleSet.add(videos[v]);
      }
    }

    // Collect all visible elements inside viewport and cone, then sort by distance and take 12 closest
    const inCone = [];
    let playingVideo = null;
    for (const el of this.visibleSet) {
      if (!el.isConnected) {
        this.visibleSet.delete(el);
        continue;
      }
      const tag = (el.tagName || '').toUpperCase();
      const rect = el.getBoundingClientRect();
      if (tag === 'HR') {
        if (rect.width < 20 || rect.height < 1) continue;
      } else if (rect.width < 12 || rect.height < 12) {
        continue;
      }
      if (rect.right < 0 || rect.bottom < 0 || rect.left > W || rect.top > H) continue;

      if (tag === 'VIDEO' && !el.paused && !el.ended && rect.width >= 120 && rect.height >= 80) {
        playingVideo = {
          el,
          rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height, right: rect.right, bottom: rect.bottom },
          center: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 },
          mediaType: 'video'
        };
      }

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      if (inputAvoidZone && this.distToRect(cx, cy, inputAvoidZone) < 200) continue;

      // Use nearest point on rect so large elements (video, big images) are seen inside the cone
      const nx = Math.min(rect.right, Math.max(rect.left, eyeX));
      const ny = Math.min(rect.bottom, Math.max(rect.top, eyeY));
      const dist = Math.hypot(nx - eyeX, ny - eyeY);
      if (dist > radius) continue;
      if (dist < 8 && Math.hypot(cx - eyeX, cy - eyeY) < 8) continue;

      const aimX = dist > 4 ? nx : cx;
      const aimY = dist > 4 ? ny : cy;
      let diff = Math.atan2(aimY - eyeY, aimX - eyeX) - coneAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > halfFov) continue;

      inCone.push({ el, tag, rect, cx, cy, dist });
    }

    inCone.sort((a, b) => a.dist - b.dist);

    const temp = brain.temperament || { klepto: 0.5, mischief: 0.5, caution: 0.5 };
    const petMood = brain.mood?.name || 'спокойное';
    const petWary = brain.waryUntil && now < brain.waryUntil ? 1 : (brain.fear > 0.35 ? brain.fear : 0);

    const targets = [];
    for (let i = 0; i < inCone.length && targets.length < 12; i++) {
      const { el, tag, rect, cx, cy, dist } = inCone[i];
      if (this.isElementPrivateOrIgnored(el)) continue;

      const style = window.getComputedStyle(el);
      const [r, g, b] = this.parseRgb(style.backgroundColor) || this.parseRgb(style.color) || [245, 245, 245];
      const [h, s, l] = this.rgbToHsl(r, g, b);
      const br = parseFloat(style.borderRadius) || 0;
      const roundness = Math.min(1, br / Math.max(1, Math.min(rect.width, rect.height) / 2));

      const mediaType = this.detectMediaType(el, tag, rect);
      let domType = 'generic';
      let traits = {
        isClickable: (tag === 'A' || tag === 'BUTTON' || el.getAttribute('role') === 'button' || style.cursor === 'pointer') ? 1 : 0,
        isPlaying: (tag === 'VIDEO' || tag === 'AUDIO') && !el.paused && !el.ended ? 1 : 0,
        isInput: (tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable) ? 1 : 0
      };
      if (window.PetArchetypes && typeof window.PetArchetypes.classifyDomElement === 'function') {
        const cls = window.PetArchetypes.classifyDomElement(el, rect, style, mediaType);
        domType = cls.domType;
        traits = cls.traits;
      }

      const aff = worldActions && typeof worldActions.getAffinity === 'function'
        ? worldActions.getAffinity(domType)
        : { valence: 0, familiarity: 0 };

      const widthNorm = Math.min(1, rect.width / W);
      const heightNorm = Math.min(1, rect.height / H);
      const areaNorm = Math.min(1, ((rect.width * rect.height) / (W * H)) * 4);
      const isHotOrPlaying = traits.isPlaying ? 1 : 0;

      const features = this.buildCandidateVector50({
        entityType: 'dom',
        domType: domType === 'generic' || domType === 'input' ? '' : domType,
        widthNorm,
        heightNorm,
        areaNorm,
        roundness,
        hueNorm: h,
        saturation: s,
        lightness: l,
        isClickable: traits.isClickable,
        isHotOrPlaying,
        trophyAlive: 0,
        trophyTired: 0,
        trophyInLair: 0,
        distNorm: Math.min(1, dist / diag),
        affinityValence: aff.valence,
        affinityFamiliarity: aff.familiarity,
        scrollSpeed: this.scrollSpeed,
        typingRate: envTypingRate,
        cursorThreat: envCursorThreat,
        pageWetness: this.pageWetness,
        isNight,
        siteMood,
        hunger: brain.hunger,
        moisture: brain.moisture,
        boredom: brain.boredom,
        trust: brain.trust,
        wary: petWary,
        petMood,
        klepto: temp.klepto,
        mischief: temp.mischief,
        caution: temp.caution
      });

      targets.push({
        entityType: 'dom',
        el,
        domType,
        traits,
        labelText: traits.isInput ? '' : this.extractPublicLabel(el, 80),
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        center: { x: cx, y: cy },
        mediaType,
        archetype: this.domTypeToArchetype(domType, isHotOrPlaying),
        temp: isHotOrPlaying ? 'hot' : 'cool',
        features
      });
    }

    this.lastScanMs = performance.now() - t0;
    return {
      targets,
      playingVideo,
      inputAvoidZone,
      threat,
      lastActivityTime: this.lastActivityTime,
      scanMs: this.lastScanMs,
      siteMood,
      env: envMeta
    };
  }

  buildUnifiedCandidates(sensorSnapshot, brain, worldActions, mouse, now) {
    const W = window.innerWidth || 1280;
    const H = window.innerHeight || 720;
    const diag = Math.max(1, Math.hypot(W, H));
    const env = sensorSnapshot?.env || {
      scrollSpeed: this.scrollSpeed,
      typingRate: 0,
      cursorThreat: 0,
      pageWetness: this.pageWetness,
      isNight: 0,
      siteMood: sensorSnapshot?.siteMood || 'general'
    };
    const temp = brain.temperament || { klepto: 0.5, mischief: 0.5, caution: 0.5 };
    const petMood = brain.mood?.name || 'спокойное';
    const petWary = brain.waryUntil && now < brain.waryUntil ? 1 : (brain.fear > 0.35 ? brain.fear : 0);

    const commonPet = {
      scrollSpeed: env.scrollSpeed,
      typingRate: env.typingRate,
      cursorThreat: env.cursorThreat,
      pageWetness: env.pageWetness,
      isNight: env.isNight,
      siteMood: env.siteMood,
      hunger: brain.hunger,
      moisture: brain.moisture,
      boredom: brain.boredom,
      trust: brain.trust,
      wary: petWary,
      petMood,
      klepto: temp.klepto,
      mischief: temp.mischief,
      caution: temp.caution
    };

    const candidates = [];
    for (const t of (sensorSnapshot?.targets || [])) {
      candidates.push(t);
    }

    const lairSpot = brain.lairSpot || (typeof brain.getHomeZone === 'function' ? brain.getHomeZone() : { x: W - 90, y: H - 90 });

    // Trophy candidates (for roll, chase, gift, seek_attention, look/observe)
    const trophies = worldActions?.trophies || [];
    for (const tr of trophies) {
      const domType = tr.domType || 'button';
      const aff = worldActions && typeof worldActions.getAffinity === 'function'
        ? worldActions.getAffinity(domType)
        : { valence: 0, familiarity: 0 };
      const dist = Math.hypot((tr.x || 0) - brain.head.x, (tr.y || 0) - brain.head.y);
      const distLair = Math.hypot((tr.x || 0) - lairSpot.x, (tr.y || 0) - lairSpot.y);
      const f24 = tr.features24 || [];
      const w = tr.w || 28;
      const h = tr.h || 20;

      const features = this.buildCandidateVector50({
        ...commonPet,
        entityType: 'trophy',
        domType: V3_DOM_TYPES.includes(domType) ? domType : 'button',
        widthNorm: f24[0] ?? Math.min(1, w / W),
        heightNorm: f24[1] ?? Math.min(1, h / H),
        areaNorm: f24[2] ?? Math.min(1, ((w * h) / (W * H)) * 4),
        roundness: f24[4] ?? 0.3,
        hueNorm: f24[5] ?? 0.1,
        saturation: f24[6] ?? 0.4,
        lightness: f24[7] ?? 0.5,
        isClickable: f24[10] ?? 0.5,
        isHotOrPlaying: 0,
        trophyAlive: tr.alive ? 1 : 0,
        trophyTired: (tr.fatigue || 0) > 0.7 ? 1 : 0,
        trophyInLair: distLair < 160 * (brain.S || 0.5) ? 1 : 0,
        distNorm: Math.min(1, dist / diag),
        affinityValence: aff.valence,
        affinityFamiliarity: aff.familiarity
      });

      candidates.push({
        entityType: 'trophy',
        el: null,
        trophy: tr,
        domType,
        labelText: tr.label || '',
        traits: { isClickable: 1, isPlaying: 0, isInput: 0 },
        rect: { left: (tr.x || 0) - w / 2, top: (tr.y || 0) - h / 2, width: w, height: h },
        center: { x: tr.x || lairSpot.x, y: tr.y || lairSpot.y },
        mediaType: tr.kind === 'svg' || tr.kind === 'img' ? 'icon' : 'none',
        archetype: tr.archetype || 'toy',
        temp: 'cool',
        features
      });
    }

    // Cursor candidate (for seek_attention / observe)
    if (mouse && mouse.x > -900) {
      const distCursor = Math.hypot(mouse.x - brain.head.x, mouse.y - brain.head.y);
      const cursorFeatures = this.buildCandidateVector50({
        ...commonPet,
        entityType: 'cursor',
        domType: '',
        widthNorm: 0.02,
        heightNorm: 0.03,
        areaNorm: 0.01,
        roundness: 0.5,
        hueNorm: 0,
        saturation: 0,
        lightness: 0.5,
        isClickable: 0,
        isHotOrPlaying: 0,
        trophyAlive: 0,
        trophyTired: 0,
        trophyInLair: 0,
        distNorm: Math.min(1, distCursor / diag),
        affinityValence: 0,
        affinityFamiliarity: 0
      });
      candidates.push({
        entityType: 'cursor',
        el: null,
        trophy: null,
        domType: 'cursor',
        traits: { isClickable: 0, isPlaying: 0, isInput: 0 },
        rect: { left: mouse.x - 10, top: mouse.y - 10, width: 20, height: 20 },
        center: { x: mouse.x, y: mouse.y },
        mediaType: 'none',
        archetype: 'toy',
        temp: 'cool',
        features: cursorFeatures
      });
    }

    // Lair / rest candidate (always available)
    const distLairNow = Math.hypot(lairSpot.x - brain.head.x, lairSpot.y - brain.head.y);
    const lairFeatures = this.buildCandidateVector50({
      ...commonPet,
      entityType: 'lair',
      domType: '',
      widthNorm: 0.1,
      heightNorm: 0.1,
      areaNorm: 0.04,
      roundness: 0.5,
      hueNorm: 0.55,
      saturation: 0.25,
      lightness: 0.45,
      isClickable: 0,
      isHotOrPlaying: 0,
      trophyAlive: 0,
      trophyTired: 0,
      trophyInLair: 1,
      distNorm: Math.min(1, distLairNow / diag),
      affinityValence: 0.25,
      affinityFamiliarity: 0.5
    });
    candidates.push({
      entityType: 'lair',
      el: null,
      trophy: null,
      domType: 'lair',
      traits: { isClickable: 0, isPlaying: 0, isInput: 0 },
      rect: { left: lairSpot.x - 30, top: lairSpot.y - 30, width: 60, height: 60 },
      center: { x: lairSpot.x, y: lairSpot.y },
      mediaType: 'none',
      archetype: 'burrow',
      temp: 'cool',
      features: lairFeatures
    });

    return candidates;
  }
}

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PetSensors;
  }
  if (typeof window !== 'undefined') {
    window.PetSensors = PetSensors;
  }
})();
