// sensors.js — Privacy-first DOM & environment sensor parser (25 normalized features)

(() => {
  if (window.PetSensors) return;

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
    this.caretHeatZone = null; // { x, y, time }
    this.hotCrumbs = []; // { x, y, createdAt }

    this.pageWetness = 0.2;
    this.lastWetnessCheck = 0;
    this.lastScanMs = 0;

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
    // Never read e.key or input values! Only track typing cadence and caret position.
    const now = performance.now();
    this.lastActivityTime = now;
    this.typingTimestamps.push(now);
    this.typingTimestamps = this.typingTimestamps.filter((t) => now - t < 2000);

    const active = document.activeElement;
    if (!active || this.isElementPrivateOrIgnored(active)) return;

    const tag = active.tagName;
    const isEditable = tag === 'INPUT' || tag === 'TEXTAREA' || active.isContentEditable;
    if (!isEditable) return;

    const pos = this.getCaretCoords(active);
    if (pos) {
      this.caretHeatZone = { x: pos.x, y: pos.y, time: now };
      // Spawn a hot_crumb slightly behind caret
      this.hotCrumbs.push({
        x: pos.x - 10 + (Math.random() * 8 - 4),
        y: pos.y + (Math.random() * 8 - 4),
        createdAt: now
      });
      if (this.hotCrumbs.length > 10) {
        this.hotCrumbs.shift();
      }
    }
  }

  getCaretCoords(el) {
    try {
      if (el.isContentEditable) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const rect = sel.getRangeAt(0).getBoundingClientRect();
          if (rect && (rect.left > 0 || rect.top > 0)) {
            return { x: rect.left, y: rect.top + rect.height / 2 };
          }
        }
      }
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        return {
          x: rect.left + Math.min(rect.width * 0.7, 24 + (this.typingTimestamps.length * 6) % Math.max(20, rect.width - 30)),
          y: rect.top + rect.height / 2
        };
      }
    } catch {
      // Ignore selection errors
    }
    return null;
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
    // Prune old typing timestamps & hot crumbs (3s lifetime)
    this.typingTimestamps = this.typingTimestamps.filter((t) => now - t < 2000);
    this.hotCrumbs = this.hotCrumbs.filter((c) => now - c.createdAt < 3000);
    if (this.caretHeatZone && now - this.caretHeatZone.time > 2500) {
      this.caretHeatZone = null;
    }

    if (now - this.lastWetnessCheck > 2000) {
      this.lastWetnessCheck = now;
      const bg = window.getComputedStyle(document.body || document.documentElement).backgroundColor;
      const [r, g, b] = this.parseRgb(bg) || [245, 245, 245];
      const [, s] = this.rgbToHsl(r, g, b);
      this.pageWetness = Math.min(1, s * 1.2 + 0.1);
    }
  }

  classifySimpleArchetype(el, features) {
    const tag = (el.tagName || '').toUpperCase();
    if (features[12] > 0.5) return features[13] > 0.5 ? 'screen_hot' : 'screen';
    if (features[14] > 0.5) return 'input';
    if (tag === 'BUTTON' || el.getAttribute('role') === 'button') return 'nut';
    if (tag === 'IMG' || tag === 'SVG') return 'fruit';
    return 'berry';
  }

  scanInCone(brain, mouse, now) {
    const t0 = performance.now();
    this.updateEnvironment(now);
    if (this.isDomainBlocked()) {
      this.lastScanMs = performance.now() - t0;
      return { targets: [], hotCrumbs: [], caretHeatZone: null };
    }

    const W = window.innerWidth;
    const H = window.innerHeight;
    const eyeX = brain.head.x;
    const eyeY = brain.head.y - 2 * brain.S;
    const look = brain.getLookPoint(mouse, now, this.caretHeatZone);
    const coneAngle = Math.atan2(look.y - eyeY, look.x - eyeX);
    const radius = 0.5 * Math.sqrt((W * H) / Math.PI);
    const halfFov = Math.PI / 4;

    const envTypingRate = Math.min(1, this.typingTimestamps.length / 10);
    const nearMouse = Math.hypot(mouse.x - brain.head.x, mouse.y - brain.head.y);
    const envCursorThreat = mouse.x > -900 ? Math.min(1, (mouse.speed / 60) * (1 - Math.min(1, nearMouse / (250 * brain.S + 1)))) : 0;

    // Collect all visible elements inside viewport and cone, then sort by distance and take 12 closest
    const inCone = [];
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

      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const dist = Math.hypot(cx - eyeX, cy - eyeY);
      if (dist > radius || dist < 8) continue;

      let diff = Math.atan2(cy - eyeY, cx - eyeX) - coneAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > halfFov) continue;

      inCone.push({ el, tag, rect, cx, cy, dist });
    }

    inCone.sort((a, b) => a.dist - b.dist);

    const targets = [];
    for (let i = 0; i < inCone.length && targets.length < 12; i++) {
      const { el, tag, rect, cx, cy } = inCone[i];
      if (this.isElementPrivateOrIgnored(el)) continue;

      const style = window.getComputedStyle(el);
      const [r, g, b] = this.parseRgb(style.backgroundColor) || this.parseRgb(style.color) || [245, 245, 245];
      const [h, s, l] = this.rgbToHsl(r, g, b);
      const br = parseFloat(style.borderRadius) || 0;
      const roundness = Math.min(1, br / Math.max(1, Math.min(rect.width, rect.height) / 2));

      const isMedia = (tag === 'VIDEO' || tag === 'AUDIO' || tag === 'CANVAS' || tag === 'IFRAME') ? 1 : 0;
      const isPlaying = (tag === 'VIDEO' || tag === 'AUDIO') && !el.paused && !el.ended ? 1 : 0;
      const isInput = (tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable) ? 1 : 0;
      const isClickable = (tag === 'A' || tag === 'BUTTON' || el.getAttribute('role') === 'button' || style.cursor === 'pointer') ? 1 : 0;
      const isStructural = (tag === 'HEADER' || tag === 'NAV' || tag === 'ASIDE' || tag === 'FOOTER' || tag === 'TABLE') ? 1 : 0;

      const caretHeat = this.caretHeatZone && Math.hypot(cx - this.caretHeatZone.x, cy - this.caretHeatZone.y) <= 35 ? 1 : 0;
      const textLen = (el.innerText || '').trim().length;
      const textDensity = Math.min(1, textLen / Math.max(1, (rect.width * rect.height) / 120));

      const isDynamicAlert = tag === 'DIALOG' || el.getAttribute('role') === 'dialog' || el.getAttribute('role') === 'alert';
      const freshness = isDynamicAlert ? 0.85 : 0.0;

      // 25 normalized features in exact order from ml/build_pet_dataset.py
      const features = [
        Math.min(1, rect.width / W),                              // 0: raw_width_norm
        Math.min(1, rect.height / H),                             // 1: raw_height_norm
        Math.min(1, ((rect.width * rect.height) / (W * H)) * 4),  // 2: raw_area_norm
        Math.min(1, rect.width / (rect.width + rect.height)),     // 3: raw_aspect_ratio
        roundness,                                                // 4: raw_roundness
        h,                                                        // 5: raw_hue_norm
        s,                                                        // 6: raw_saturation
        l,                                                        // 7: raw_lightness
        Math.abs(l - 0.5) * 2,                                    // 8: raw_contrast (approx)
        textDensity,                                              // 9: raw_text_density
        isClickable,                                              // 10: raw_is_clickable
        isStructural,                                             // 11: raw_is_structural
        isMedia,                                                  // 12: raw_is_media
        isPlaying,                                                // 13: raw_is_playing
        isInput,                                                  // 14: raw_is_input_box
        freshness,                                                // 15: raw_freshness
        caretHeat,                                                // 16: raw_caret_heat
        this.scrollSpeed,                                         // 17: env_scroll_speed
        envTypingRate,                                            // 18: env_typing_rate
        envCursorThreat,                                          // 19: env_cursor_threat
        this.pageWetness,                                         // 20: env_page_wetness
        brain.hunger,                                             // 21: pet_hunger
        brain.moisture,                                           // 22: pet_moisture
        brain.boredom,                                            // 23: pet_boredom
        brain.trust                                               // 24: pet_trust
      ];

      targets.push({
        el,
        rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
        center: { x: cx, y: cy },
        archetype: this.classifySimpleArchetype(el, features),
        temp: isPlaying || caretHeat ? 'hot' : 'cool',
        features
      });
    }

    const crumbs = this.hotCrumbs.map((c) => ({
      x: c.x,
      y: c.y,
      freshness: Math.max(0, 1 - (now - c.createdAt) / 3000)
    }));

    // Add active hotCrumbs inside the vision cone directly into targets for ONNX
    for (const c of crumbs) {
      const dist = Math.hypot(c.x - eyeX, c.y - eyeY);
      if (dist > radius || dist < 6) continue;
      let diff = Math.atan2(c.y - eyeY, c.x - eyeX) - coneAngle;
      while (diff > Math.PI) diff -= Math.PI * 2;
      while (diff < -Math.PI) diff += Math.PI * 2;
      if (Math.abs(diff) > halfFov) continue;

      const caretDist = this.caretHeatZone ? Math.hypot(c.x - this.caretHeatZone.x, c.y - this.caretHeatZone.y) : 999;
      const crumbCaretHeat = caretDist <= 35 ? Math.max(0, 1 - caretDist / 35) : 0;
      const wNorm = Math.min(1, 12 / W);
      const hNorm = Math.min(1, 12 / H);

      targets.push({
        el: null,
        rect: { left: c.x - 6, top: c.y - 6, width: 12, height: 12 },
        center: { x: c.x, y: c.y },
        archetype: 'hot_crumb',
        temp: crumbCaretHeat > 0.65 ? 'hot' : 'cool',
        features: [
          wNorm, hNorm, Math.min(1, wNorm * hNorm * 4), 0.5, 0.25,
          0.08, 0.5, 0.65, 0.7, 1.0, 0, 0,
          0, 0, 0, c.freshness, crumbCaretHeat,
          this.scrollSpeed, envTypingRate, envCursorThreat, this.pageWetness,
          brain.hunger, brain.moisture, brain.boredom, brain.trust
        ]
      });
    }

    this.lastScanMs = performance.now() - t0;
    return {
      targets,
      hotCrumbs: crumbs,
      caretHeatZone: this.caretHeatZone,
      scanMs: this.lastScanMs
    };
  }
}

window.PetSensors = PetSensors;
})();
