// world_actions.js — Physical archetype responses, combo detector, affinities & v3 memory

(() => {
  if (window.PetWorldActions) return;

  const MEMORY_SCHEMA_VERSION = 3;
  const DEFAULT_AFFINITIES = {
    button: 0.25,
    video: 0.25,
    icon: 0.20,
    image: 0.10,
    heading: 0.05,
    code: -0.10,
    modal: -0.25
  };

class PetWorldActions {
  constructor() {
    this.trophies = []; // { el, kind, domType, ..., regrowAt }
    this.effects = []; // { x, y, vx, vy, r, color, a }
    this.carrying = null; // { trophy, lair, stacked, domType, action, predicted, actual, features24, until }
    this.modifiedStyles = new Map(); // Map<Element, { transition, transform, filter, opacity, outline, outlineOffset }>
    this.combosCollected = {};
    this.comboCooldowns = {};
    this.learnedConcepts = {};
    this.experienceBuffer = []; // up to 500 entries: { features24, domType, action, predicted, actual, ts }
    this.affinities = this.createDefaultAffinities();
    this.vocab = null;
    this.lastExecutedExp = null; // { record, domType, labelText, time }

    this.hotCrumbsCaught = 0;
    this.edgeSurfStart = 0;
    this.lastDragTime = 0;
    this.sleepStartTime = 0;
    this.consolidatedThisSleep = false;

    this.dirty = false;
    this.lastSaveTime = 0;
    this.isMemoryReady = false;
    this.loadPromise = null;

    // Detect F5 / page unload within 5s of dragging an element (layout-break penalty)
    window.addEventListener('beforeunload', () => {
      if (this.lastDragTime && performance.now() - this.lastDragTime < 5000) {
        if (this.lastExecutedExp && this.lastExecutedExp.record) {
          this.lastExecutedExp.record.actual[3] = Math.min(1, this.lastExecutedExp.record.actual[3] + 0.6);
          if (this.lastExecutedExp.domType) {
            this.updateAffinity(this.lastExecutedExp.domType, -0.22, false);
          }
          this.dirty = true;
        }
        this.flushMemory(true);
      }
    });
  }

  createDefaultAffinities() {
    const now = Date.now();
    const out = {};
    for (const [k, v] of Object.entries(DEFAULT_AFFINITIES)) {
      out[k] = { valence: v, familiarity: 0.1, count: 0, lastSeen: now };
    }
    return out;
  }

  setVocab(vocab) {
    this.vocab = vocab || null;
  }

  showReadingBubbleIfReady(target, brain, now = performance.now()) {
    if (!this.vocab || !target || !brain) return false;
    if (target.domType !== 'heading' && target.domType !== 'button' && target.domType !== 'code') return false;
    if (!target.labelText) return false;
    if (now - (brain.lastReadBubbleAt || -Infinity) < 18000) return false;
    const pick = this.vocab.pickBubbleSnippet(target.labelText, brain.phase);
    if (!pick || !pick.snippet) return false;
    brain.lastReadBubbleAt = now;
    brain.showBubble(pick.snippet, pick.isNew ? 2200 : 1200, now, true);
    if (typeof petLog === 'function') {
      petLog('vocab', 'read_bubble', { snippet: pick.snippet, isNew: pick.isNew });
    }
    return true;
  }

  decayAffinities(nowWall = Date.now()) {
    for (const k of Object.keys(DEFAULT_AFFINITIES)) {
      const a = this.affinities[k];
      if (!a) continue;
      const dtHours = Math.max(0, (nowWall - (a.lastSeen || nowWall)) / 3600000);
      if (dtHours > 0) {
        a.valence *= Math.pow(0.5, dtHours / 72);
        a.familiarity *= Math.pow(0.5, dtHours / 120);
        a.lastSeen = nowWall;
      }
    }
  }

  getAffinity(domType) {
    const a = domType && this.affinities[domType];
    if (!a) return { valence: 0, familiarity: 0 };
    return { valence: a.valence, familiarity: a.familiarity };
  }

  updateAffinity(domType, deltaValence, addFamiliarity = true) {
    if (!domType || !this.affinities[domType]) return;
    const a = this.affinities[domType];
    a.valence = Math.max(-1, Math.min(1, a.valence + deltaValence));
    if (addFamiliarity) {
      a.familiarity = Math.max(0, Math.min(1, a.familiarity + 0.06 * (1 - a.familiarity)));
    }
    a.count = (a.count || 0) + 1;
    a.lastSeen = Date.now();
    this.dirty = true;
  }

  isStorageAvailable() {
    try {
      return (
        typeof chrome !== 'undefined' &&
        Boolean(chrome.runtime && chrome.runtime.id && chrome.storage && chrome.storage.local)
      );
    } catch {
      return false;
    }
  }

  reloadMemory() {
    if (!this.isStorageAvailable()) {
      this.isMemoryReady = true;
      return Promise.resolve();
    }
    this.isMemoryReady = false;
    this.loadPromise = new Promise((resolve) => {
      try {
        chrome.storage.local.get(
          ['petMemorySchemaVersion', 'petExperienceBuffer', 'petCombos', 'petConcepts', 'petAffinities'],
          (res) => {
            if (!this.isStorageAvailable() || (chrome.runtime && chrome.runtime.lastError)) {
              this.isMemoryReady = true;
              resolve();
              return;
            }
            const schemaVer = res?.petMemorySchemaVersion;
            if (schemaVer !== MEMORY_SCHEMA_VERSION) {
              // Clean migration to v3: drop stale 17-dim buffers
              this.experienceBuffer = [];
              try {
                chrome.storage.local.set({
                  petMemorySchemaVersion: MEMORY_SCHEMA_VERSION,
                  petExperienceBuffer: []
                });
              } catch {}
            } else {
              this.experienceBuffer = Array.isArray(res?.petExperienceBuffer) ? res.petExperienceBuffer : [];
            }

            this.combosCollected = res?.petCombos || {};
            this.learnedConcepts = res?.petConcepts || {};
            const baseAff = this.createDefaultAffinities();
            if (res?.petAffinities && typeof res.petAffinities === 'object') {
              for (const k of Object.keys(baseAff)) {
                if (res.petAffinities[k] && Number.isFinite(res.petAffinities[k].valence)) {
                  baseAff[k] = {
                    valence: Math.max(-1, Math.min(1, res.petAffinities[k].valence)),
                    familiarity: Math.max(0, Math.min(1, res.petAffinities[k].familiarity ?? 0.1)),
                    count: res.petAffinities[k].count || 0,
                    lastSeen: res.petAffinities[k].lastSeen || Date.now()
                  };
                }
              }
            }
            this.affinities = baseAff;
            this.decayAffinities(Date.now());
            this.dirty = false;
            this.isMemoryReady = true;
            resolve();
          }
        );
      } catch {
        this.isMemoryReady = true;
        resolve();
      }
    });
    return this.loadPromise;
  }

  flushMemory(force = false, isActiveOwner = true) {
    if (!isActiveOwner || !this.dirty) return;
    const now = performance.now();
    if (!force && now - this.lastSaveTime < 5000) return;
    if (!this.isStorageAvailable()) return;

    this.lastSaveTime = now;
    this.dirty = false;
    try {
      chrome.storage.local.set({
        petMemorySchemaVersion: MEMORY_SCHEMA_VERSION,
        petExperienceBuffer: this.experienceBuffer.slice(-500),
        petCombos: this.combosCollected,
        petConcepts: this.learnedConcepts,
        petAffinities: this.affinities
      });
    } catch {
      // Extension context invalidated during reload
    }
  }

  resetMemory(writeToStorage = true) {
    this.restoreAllStyles();
    this.experienceBuffer = [];
    this.affinities = this.createDefaultAffinities();
    if (this.vocab && typeof this.vocab.reset === 'function') {
      this.vocab.reset();
    }
    this.lastExecutedExp = null;
    this.combosCollected = {};
    this.learnedConcepts = {};
    this.trophies = [];
    this.carrying = null;
    this.dirty = false;
    if (writeToStorage && this.isStorageAvailable()) {
      try {
        chrome.storage.local.set({
          petMemorySchemaVersion: MEMORY_SCHEMA_VERSION,
          petExperienceBuffer: [],
          petCombos: {},
          petConcepts: {},
          petAffinities: this.affinities
        });
      } catch {
        // Extension context invalidated during reload
      }
    }
  }

  saveOriginalStyle(el) {
    if (!el || !el.style || this.modifiedStyles.has(el)) return;
    this.modifiedStyles.set(el, {
      transition: el.style.transition,
      transform: el.style.transform,
      filter: el.style.filter,
      opacity: el.style.opacity,
      outline: el.style.outline,
      outlineOffset: el.style.outlineOffset
    });
  }

  restoreElementStyle(el) {
    if (!el || !el.style) return;
    const prev = this.modifiedStyles.get(el);
    if (prev) {
      el.style.transition = prev.transition;
      el.style.transform = prev.transform;
      el.style.filter = prev.filter;
      el.style.opacity = prev.opacity;
      el.style.outline = prev.outline;
      el.style.outlineOffset = prev.outlineOffset;
      this.modifiedStyles.delete(el);
    }
    if (el.dataset) {
      delete el.dataset.octopusStolen;
      delete el.dataset.octopusAnimating;
    }
  }

  restoreAllStyles() {
    for (const el of Array.from(this.modifiedStyles.keys())) {
      this.restoreElementStyle(el);
    }
    this.trophies = [];
    this.carrying = null;
  }

  cancelCarry() {
    if (this.carrying && this.carrying.trophy) {
      this.carrying.trophy.held = false;
      this.carrying.trophy.vx = 0;
      this.carrying.trophy.vy = 0;
    }
    this.carrying = null;
  }

  stepCarry(brain, sensorSnapshot, now) {
    if (!this.carrying) return false;
    const c = this.carrying;
    const tr = c.trophy;
    if (!tr || !this.trophies.includes(tr)) {
      this.carrying = null;
      return false;
    }

    if (brain.fear >= 0.2 || brain.state === 'прячется') {
      tr.held = false;
      this.carrying = null;
      return false;
    }

    const inputAvoidZone = sensorSnapshot ? sensorSnapshot.inputAvoidZone : null;
    if (inputAvoidZone) {
      const dx = Math.max(inputAvoidZone.left - c.lair.x, 0, c.lair.x - inputAvoidZone.right);
      const dy = Math.max(inputAvoidZone.top - c.lair.y, 0, c.lair.y - inputAvoidZone.bottom);
      if (Math.hypot(dx, dy) < 200) {
        c.lair = brain.chooseLair(sensorSnapshot, inputAvoidZone);
      }
    }

    tr.held = true;
    tr.x = brain.head.x;
    tr.y = brain.head.y + 22 * brain.S;
    tr.vx = 0;
    tr.vy = 0;
    brain.setActiveTarget(c.lair.x, c.lair.y, 800);
    brain.spot = { x: c.lair.x, y: c.lair.y };
    brain.setLookTarget({ x: c.lair.x, y: c.lair.y }, 800);

    const dist = Math.hypot(c.lair.x - brain.head.x, c.lair.y - brain.head.y);
    if (dist < 75 * brain.S || now >= c.until) {
      const anchor = brain.getDefaultAnchor ? brain.getDefaultAnchor() : { x: 1000, y: 600 };
      const safeRestX = Number.isFinite(c.lair?.x) ? c.lair.x : anchor.x;
      const safeRestY = Number.isFinite(c.lair?.y) ? c.lair.y : anchor.y;
      tr.held = false;
      tr.x = brain.head.x + (Math.random() * 18 - 9);
      tr.y = brain.head.y + 16 * brain.S;
      tr.restX = safeRestX;
      tr.restY = safeRestY;
      tr.inLair = true;
      tr.vx = (Math.random() - 0.5) * 32;
      tr.vy = -18;

      if (c.stacked) {
        const base = this.trophies.find((o) =>
          o !== tr && !o.held && !o.alive && !o.towerBase &&
          Math.hypot(o.x - c.lair.x, o.y - c.lair.y) < 120
        );
        if (base) {
          base.vx = 0;
          base.vy = 0;
          tr.towerBase = base;
          tr.towerUntil = now + 12000;
          tr.x = base.x;
          tr.y = base.y - (base.h + tr.h) / 2;
          tr.vx = 0;
          tr.vy = 0;
          tr.rot = 0;
        }
      }

      brain.activeTarget = null;
      brain.setLookTarget({ trophy: tr }, 1600);
      this.recordExperience(c.features24 || c.features17, c.action, c.predicted, c.actual, now, c.domType || tr.domType, c.labelText || '');
      if (typeof petLog === 'function') {
        petLog('lair', 'hoard_drop', { domType: c.domType || tr.domType, restX: Math.round(tr.restX), restY: Math.round(tr.restY), stacked: Boolean(c.stacked) });
      }
      this.checkCombos(now);
      this.carrying = null;
      return false;
    }

    return true;
  }

  updateRegrowth(now) {
    if (this.trophies.length === 0) return;
    const kept = [];
    for (const tr of this.trophies) {
      if (tr.regrowAt && now >= tr.regrowAt) {
        if (tr.el) this.restoreElementStyle(tr.el);
      } else {
        kept.push(tr);
      }
    }
    if (kept.length !== this.trophies.length) {
      this.trophies = kept;
    }
  }

  isStealableElement(el) {
    if (!el || !el.style) return false;
    if (el.dataset && el.dataset.octopusStolen === '1') return false;
    const tag = (el.tagName || '').toUpperCase();
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable) {
      return false;
    }
    return true;
  }

  recordExperience(features24, action, predicted5, actual5, now, domType = null, labelText = '') {
    const rec = {
      features24: Array.isArray(features24) ? features24.slice(0, 24) : new Array(24).fill(0),
      domType: domType || null,
      action,
      predicted: Array.isArray(predicted5) ? predicted5.slice(0, 5) : [0, 0, 0, 0, 0],
      actual: Array.isArray(actual5) ? actual5.slice(0, 5) : [0, 0, 0, 0, 0],
      ts: Date.now()
    };
    this.experienceBuffer.push(rec);
    if (this.experienceBuffer.length > 500) {
      this.experienceBuffer.shift();
    }
    this.lastExecutedExp = { record: rec, domType: rec.domType, labelText: labelText || '', time: now };
    if (rec.domType) {
      const dv = (rec.actual[1] || 0) * 0.10 + (rec.actual[2] || 0) * 0.06 - (rec.actual[3] || 0) * 0.22;
      this.updateAffinity(rec.domType, dv, true);
    }
    if (labelText && this.vocab) {
      const posSum = (rec.actual[0] || 0) + (rec.actual[1] || 0) + (rec.actual[2] || 0);
      const painVal = rec.actual[3] || 0;
      if (painVal > 0.45) {
        this.vocab.updateValenceForText(labelText, -0.2);
      } else if (posSum > 0.35 && painVal < 0.25) {
        this.vocab.updateValenceForText(labelText, 0.12);
      }
    }
    this.dirty = true;
    return rec;
  }

  penalizeIntentOrRecent(pendingDecision, type, now) {
    if (pendingDecision && pendingDecision.target) {
      const f24 = (pendingDecision.target.features || []).slice(0, 24);
      const predicted = pendingDecision.predicted || [0, 0.3, 0, 0.05, 0.2];
      const actual = [0, 0, 0, type === 'poke' ? 0.9 : 0.75, 0.05];
      const domType = pendingDecision.target.domType || null;
      const labelText = pendingDecision.target.labelText || '';
      this.recordExperience(f24, pendingDecision.action, predicted, actual, now, domType, labelText);
      if (domType) {
        this.updateAffinity(domType, -0.22, false);
      }
      if (labelText && this.vocab) {
        this.vocab.updateValenceForText(labelText, -0.2);
      }
      return;
    }

    if (this.lastExecutedExp && now - this.lastExecutedExp.time < 5000) {
      const rec = this.lastExecutedExp.record;
      if (rec && Array.isArray(rec.actual)) {
        rec.actual[3] = Math.min(1, (rec.actual[3] || 0) + (type === 'poke' ? 0.6 : 0.45));
        rec.actual[1] = Math.max(0, (rec.actual[1] || 0) - 0.3);
        if (this.lastExecutedExp.domType) {
          this.updateAffinity(this.lastExecutedExp.domType, -0.22, false);
        }
        if (this.lastExecutedExp.labelText && this.vocab) {
          this.vocab.updateValenceForText(this.lastExecutedExp.labelText, -0.2);
        }
        this.dirty = true;
      }
    }
  }

  recordUserInteraction(kind, brain, now) {
    // Record user-initiated interactions (pet, feed, alt_drag) in memory (24-dim passport)
    const f24 = new Array(24).fill(0);
    f24[2] = 1; // cursor-like
    f24[11] = 0.05; f24[12] = 0.05; f24[13] = 0.02; f24[14] = 0.7;
    f24[15] = (((brain.hue % 360) + 360) % 360) / 360;
    f24[16] = 0.6; f24[17] = 0.6;
    if (kind === 'pet') {
      this.applyUserFeedback('pet', now);
      this.recordExperience(f24, 'touch', [0, 0.3, 0, 0.05, 0.2], [0, 0.8, 0, 0.0, 0.4], now);
    } else if (kind === 'feed') {
      this.applyUserFeedback('feed', now);
      this.recordExperience(f24, 'consume', [0.4, 0, 0, 0.05, 0.2], [0.9, 0.2, 0, 0.0, 0.3], now);
    } else if (kind === 'alt_drag') {
      this.recordExperience(f24, 'observe', [0, 0.2, 0, 0.05, 0.2], [0, 0.4, 0.3, 0.05, 0.4], now);
    }
  }

  applyUserFeedback(type, now) {
    if (!this.lastExecutedExp || now - this.lastExecutedExp.time > 5000) return;
    const rec = this.lastExecutedExp.record;
    if (!rec || !Array.isArray(rec.actual)) return;

    if (type === 'poke') {
      rec.actual[3] = Math.min(1, (rec.actual[3] || 0) + 0.5);
      rec.actual[1] = Math.max(0, (rec.actual[1] || 0) - 0.3);
      if (this.lastExecutedExp.domType) {
        this.updateAffinity(this.lastExecutedExp.domType, -0.22, false);
      }
      if (this.lastExecutedExp.labelText && this.vocab) {
        this.vocab.updateValenceForText(this.lastExecutedExp.labelText, -0.2);
      }
      this.dirty = true;
    } else if (type === 'pet' || type === 'feed') {
      rec.actual[1] = Math.min(1, (rec.actual[1] || 0) + 0.35);
      rec.actual[4] = Math.min(1, (rec.actual[4] || 0) + 0.2);
      rec.actual[3] = Math.max(0, (rec.actual[3] || 0) - 0.25);
      if (this.lastExecutedExp.domType) {
        this.updateAffinity(this.lastExecutedExp.domType, 0.14, false);
      }
      if (this.lastExecutedExp.labelText && this.vocab) {
        this.vocab.updateValenceForText(this.lastExecutedExp.labelText, 0.12);
      }
      this.dirty = true;
    }
  }

  applyTempStyle(el, styles, durationMs) {
    if (!el || !el.style || el.dataset.octopusAnimating === '1' || el.dataset.octopusStolen === '1') return;
    this.saveOriginalStyle(el);
    el.dataset.octopusAnimating = '1';
    const prev = this.modifiedStyles.get(el);
    el.style.transition = styles.transition || 'transform 0.25s cubic-bezier(0.34, 1.56, 0.64, 1), filter 0.4s ease';
    if (styles.transform !== undefined) el.style.transform = styles.transform;
    if (styles.filter !== undefined) el.style.filter = styles.filter;

    setTimeout(() => {
      if (el && el.style && el.dataset.octopusStolen !== '1') {
        el.style.transform = prev ? prev.transform : '';
        el.style.filter = prev ? prev.filter : '';
        setTimeout(() => {
          if (el && el.style && el.dataset.octopusStolen !== '1') {
            this.restoreElementStyle(el);
          }
        }, 300);
      }
    }, durationMs);
  }

  applyStolenMask(el) {
    if (!this.isStealableElement(el)) return false;
    this.saveOriginalStyle(el);
    el.dataset.octopusStolen = '1';
    el.style.transition = 'opacity 0.3s ease, filter 0.3s ease';
    el.style.opacity = '0.28';
    el.style.filter = 'grayscale(0.75)';
    el.style.outline = '1.5px dashed rgba(148, 163, 184, 0.75)';
    el.style.outlineOffset = '2px';
    return true;
  }

  createTrophyVisual(target, brain, concept, stacked, now) {
    const trophy = this.createTrophyVisualBase(target, brain, concept, stacked, now);
    if (trophy && (trophy.archetype === 'bubble' || trophy.archetype === 'fruit')) {
      const aliveCount = this.trophies.filter((t) => t.alive).length;
      if (aliveCount < 3) {
        trophy.alive = true;
        trophy.tired = 0;
        trophy.restTimer = 0;
      }
    }
    return trophy;
  }

  createTrophyVisualBase(target, brain, concept, stacked, now) {
    const el = target.el;
    const f = target.features || [];
    const domType = target.domType || 'button';
    const rot = ((Math.random() * 30 - 15) * Math.PI) / 180;
    const resolvedConcept = domType === 'icon'
      ? 'berry'
      : ((concept && concept !== 'mystery') ? concept : (target.archetype || 'nut'));

    const regrowMs = 120000 + Math.random() * 180000; // 2–5 minutes
    const regrowAt = now + regrowMs;
    const x = Math.min(brain.W - 24, Math.max(24, target.center ? target.center.x : brain.head.x));
    const y = Math.min(brain.H - 24, Math.max(24, target.center ? target.center.y : brain.head.y));
    const vx = (Math.random() * 120 - 60);
    const vy = -120;

    // 1. Check for SVG or nested SVG (case-insensitive tagName for HTML documents)
    const elTag = el ? (el.tagName || '').toUpperCase() : '';
    const svgEl = el ? (elTag === 'SVG' ? el : el.querySelector('svg')) : null;
    if (svgEl) {
      try {
        const clone = svgEl.cloneNode(true);
        if (!clone.getAttribute('xmlns')) {
          clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
        }
        const computedColor = window.getComputedStyle(svgEl).color || '#334155';
        let markup = new XMLSerializer().serializeToString(clone);
        markup = markup.replace(/currentColor/g, computedColor);
        const img = new Image();
        img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(markup);
        return {
          kind: 'image',
          domType,
          el,
          img,
          x,
          y,
          vx,
          vy,
          w: 24,
          h: 24,
          rot,
          squash: 0,
          archetype: resolvedConcept || 'fruit',
          features24: f.slice(0, 24),
          stacked,
          placedAt: now,
          regrowAt
        };
      } catch {
        // Fallback to chip
      }
    }

    // 2. Check for IMG or link wrapping an IMG
    const imgEl = el ? (elTag === 'IMG' ? el : el.querySelector('img')) : null;
    if (imgEl && (imgEl.currentSrc || imgEl.src)) {
      const img = new Image();
      img.src = imgEl.currentSrc || imgEl.src;
      const ratio = target.rect.width / Math.max(1, target.rect.height);
      const w = ratio >= 1 ? 28 : Math.max(16, Math.round(28 * ratio));
      const h = ratio >= 1 ? Math.max(16, Math.round(28 / ratio)) : 28;
      return {
        kind: 'image',
        domType,
        el,
        img,
        x,
        y,
        vx,
        vy,
        w,
        h,
        rot,
        squash: 0,
        archetype: (resolvedConcept === 'berry' || resolvedConcept === 'nut') ? 'fruit' : resolvedConcept,
        features24: f.slice(0, 24),
        stacked,
        placedAt: now,
        regrowAt
      };
    }

    // 3. Button / link / text block chip
    const style = el ? window.getComputedStyle(el) : null;
    const rawBg = style ? style.backgroundColor : '';
    const isTransparentBg = !rawBg || rawBg === 'transparent' || /rgba\([^)]+,\s*0\)/.test(rawBg);
    const bgColor = isTransparentBg
      ? `hsl(${Math.round((f[15] || 0.1) * 360)}, 65%, 92%)`
      : rawBg;
    const textColor = (style && style.color) || '#0f172a';
    const radius = style ? Math.min(10, parseFloat(style.borderRadius) || 4) : 4;
    // Never read el.value! Only non-input visible text or alt
    const words = el ? (el.innerText || el.alt || '').trim().split(/\s+/).filter(Boolean).slice(0, 2).join(' ') : '';
    const label = words.slice(0, 14);

    return {
      kind: 'chip',
      domType,
      el,
      bgColor,
      textColor,
      radius,
      label,
      x,
      y,
      vx,
      vy,
      w: Math.min(64, Math.max(24, label.length * 6 + 12)),
      h: 18,
      rot,
      squash: 0,
      archetype: resolvedConcept,
      features24: f.slice(0, 24),
      stacked,
      placedAt: now,
      regrowAt
    };
  }

  executeDecision(decision, brain, sensorSnapshot, now) {
    if (!decision || !decision.target) return;
    const { target, action, concept } = decision;
    const el = target.el || null;
    const domType = target.domType || 'generic';
    const labelText = target.labelText || '';

    if (el && this.vocab && (action === 'touch' || action === 'drag' || action === 'consume' || action === 'observe' || action === 'stack')) {
      if (!(target.traits && target.traits.isInput) && domType !== 'input') {
        this.vocab.ingestElement(el, Date.now());
      }
    }

    if (concept && concept !== 'mystery') {
      this.learnedConcepts[concept] = (this.learnedConcepts[concept] || 0) + 1;
      this.dirty = true;
    }

    const f = target.features || [];
    const features24 = f.slice(0, 24);
    const isHot = f[19] > 0.5;
    const rules = typeof PetWorldRules !== 'undefined' ? PetWorldRules : null;
    const actual = rules
      ? rules.computeRealOutcome(concept, action, { isHot })
      : [0, 0, 0, isHot ? 0.8 : 0.1, 0.2];
    const predicted = decision.predicted || actual;

    if (isHot && (action === 'touch' || action === 'consume' || action === 'drag')) {
      brain.fear = 1;
      brain.wary = 1;
      brain.fleeSpot = null;
      brain.activeTarget = null;
      brain.head.vx += (brain.head.x < target.center.x ? -1 : 1) * 140;
      brain.head.vy -= 80;
      this.hotCrumbsCaught = 0;
      actual[3] = Math.max(actual[3], 0.9);
      this.recordExperience(features24, action, predicted, actual, now, domType);
      return;
    }

    const inputAvoidZone = sensorSnapshot ? sensorSnapshot.inputAvoidZone : null;
    const home = brain.lair || brain.chooseLair(sensorSnapshot, inputAvoidZone);
    if (action === 'hide') {
      brain.setActiveTarget(home.x, home.y, 2000);
      brain.setLookTarget({ x: home.x, y: home.y }, 1600);
    } else if (action === 'observe') {
      if (domType === 'modal') {
        const peekX = target.rect.left > brain.W * 0.3
          ? Math.max(40 * brain.S, target.rect.left - 18 * brain.S)
          : Math.min(brain.W - 40 * brain.S, (target.rect.right ?? (target.rect.left + target.rect.width)) + 18 * brain.S);
        const peekY = Math.max(40 * brain.S, target.rect.top + 16 * brain.S);
        brain.spot = { x: peekX, y: peekY };
        brain.setActiveTarget(peekX, peekY, 2500);
        brain.setLookTarget(target, 2500);
      } else if (domType === 'code') {
        brain.spot = { x: target.rect.left + target.rect.width / 2, y: Math.max(40 * brain.S, target.rect.top - 24 * brain.S) };
        brain.setActiveTarget(brain.spot.x, brain.spot.y, 2500);
        brain.setLookTarget(target, 2500);
        if (!this.showReadingBubbleIfReady(target, brain, now)) {
          brain.showBubble(Math.random() < 0.5 ? '🤔' : '👀', 1500, now);
        }
      } else if (domType === 'heading') {
        brain.spot = { x: target.rect.left + target.rect.width / 2, y: Math.max(40 * brain.S, target.rect.top - 18 * brain.S) };
        brain.setActiveTarget(brain.spot.x, brain.spot.y, 2600);
        brain.startObserveSweep(target, 2600);
        this.showReadingBubbleIfReady(target, brain, now);
      } else {
        brain.setActiveTarget(target.center.x, target.center.y, 2500);
        brain.setLookTarget(target, 2500);
        this.showReadingBubbleIfReady(target, brain, now);
      }
    } else if (action === 'touch' || action === 'consume' || action === 'kick') {
      brain.activeTarget = null;
      brain.setLookTarget(target, 2000);
    } else {
      brain.activeTarget = null;
    }

    let executed = true;
    let startedCarry = false;
    switch (action) {
      case 'touch':
        brain.spot = { x: target.center.x, y: target.center.y };
        brain.boredom = Math.max(0, brain.boredom - 0.05);
        if (domType === 'button') {
          this.applyTempStyle(el, {
            transition: 'transform 0.14s ease-out',
            transform: 'scale(0.92) translateY(2px)'
          }, 140);
        } else if (domType === 'icon') {
          this.applyTempStyle(el, {
            transition: 'transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)',
            transform: 'rotate(360deg) scale(1.12)'
          }, 450);
        } else if (domType === 'image') {
          this.applyTempStyle(el, {
            transition: 'transform 0.25s ease-out',
            transform: Math.random() < 0.5 ? 'rotate(3deg)' : 'rotate(-3deg)'
          }, 350);
        } else if (domType === 'modal') {
          this.applyTempStyle(el, {
            transition: 'transform 0.16s ease-in-out',
            transform: Math.random() < 0.5 ? 'translateX(5px)' : 'translateX(-5px)'
          }, 240);
          brain.showBubble('🤨', 1600, now);
        } else if (domType === 'code') {
          brain.showBubble(Math.random() < 0.5 ? '🤔' : '👀', 1500, now);
        } else {
          this.applyTempStyle(el, {
            transition: 'transform 0.12s ease-out',
            transform: 'rotate(4deg) scale(1.03)'
          }, 250);
        }
        break;

      case 'consume':
        if (domType === 'video' || target.mediaType === 'video') { executed = false; break; }
        brain.spot = { x: target.center.x, y: target.center.y };
        brain.hunger = Math.max(0, brain.hunger - 0.12);
        brain.moisture = Math.min(1, brain.moisture + 0.15);
        brain.chew = 1.2;
        if (typeof f[15] === 'number') {
          brain.goalHue = Math.round(f[15] * 360);
        }
        this.applyTempStyle(el, {
          transition: 'filter 0.4s ease',
          filter: 'saturate(0.25)'
        }, 3000);
        if (concept === 'hot_crumb') {
          this.hotCrumbsCaught += 1;
        }
        if (concept === 'screen' || domType === 'video') {
          this.tryTriggerCombo('oasis', 15000, now);
        }
        break;

      case 'kick': {
        brain.spot = { x: target.center.x, y: target.center.y };
        brain.boredom = Math.max(0, brain.boredom - 0.1);
        const dirX = target.center.x >= brain.head.x ? 18 : -18;
        const dirY = target.center.y >= brain.head.y ? 10 : -10;
        if (domType === 'icon') {
          this.applyTempStyle(el, {
            transition: 'transform 0.45s cubic-bezier(0.34, 1.56, 0.64, 1)',
            transform: 'rotate(360deg) scale(1.12)'
          }, 450);
        } else if (domType === 'modal') {
          this.applyTempStyle(el, {
            transition: 'transform 0.18s ease-in-out',
            transform: `translateX(${dirX > 0 ? 5 : -5}px)`
          }, 260);
          brain.showBubble('🤨', 1600, now);
        } else if (domType === 'button') {
          this.applyTempStyle(el, {
            transition: 'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)',
            transform: `translate(${dirX}px, ${dirY}px) scale(1.08, 0.92) rotate(${dirX > 0 ? 7 : -7}deg)`
          }, 800);
        } else {
          this.applyTempStyle(el, {
            transition: 'transform 0.35s cubic-bezier(0.34, 1.56, 0.64, 1)',
            transform: `translate(${dirX}px, ${dirY}px) rotate(${dirX > 0 ? 7 : -7}deg)`
          }, 800);
        }
        break;
      }

      case 'drag':
        if (domType === 'video' || target.mediaType === 'video') { executed = false; break; }
        this.lastDragTime = now;
        if (el && this.applyStolenMask(el)) {
          const trophy = this.createTrophyVisual(target, brain, concept, false, now);
          trophy.held = true;
          trophy.x = brain.head.x;
          trophy.y = brain.head.y + 22 * brain.S;
          trophy.vx = 0;
          trophy.vy = 0;
          this.trophies.push(trophy);
          if (this.trophies.length > 8) {
            const evicted = this.trophies.shift();
            if (evicted && evicted.el) this.restoreElementStyle(evicted.el);
          }
          this.carrying = {
            trophy,
            lair: home,
            stacked: false,
            domType,
            labelText,
            action,
            predicted,
            actual,
            features24,
            until: now + 6500
          };
          brain.setActiveTarget(home.x, home.y, 2000);
          brain.setLookTarget({ x: home.x, y: home.y }, 2000);
          startedCarry = true;
        } else {
          executed = false;
        }
        break;

      case 'stack':
        if (domType === 'video' || target.mediaType === 'video') { executed = false; break; }
        if (el && this.applyStolenMask(el)) {
          const trophy = this.createTrophyVisual(target, brain, concept, true, now);
          trophy.held = true;
          trophy.x = brain.head.x;
          trophy.y = brain.head.y + 22 * brain.S;
          trophy.vx = 0;
          trophy.vy = 0;
          this.trophies.push(trophy);
          if (this.trophies.length > 8) {
            const evicted = this.trophies.shift();
            if (evicted && evicted.el) this.restoreElementStyle(evicted.el);
          }
          this.carrying = {
            trophy,
            lair: home,
            stacked: true,
            domType,
            action,
            predicted,
            actual,
            features24,
            until: now + 6500
          };
          brain.setActiveTarget(home.x, home.y, 2000);
          brain.setLookTarget({ x: home.x, y: home.y }, 2000);
          startedCarry = true;
        } else {
          executed = false;
        }
        break;

      case 'observe':
        if (domType !== 'modal' && domType !== 'code' && domType !== 'heading') {
          brain.spot = { x: target.rect.left + target.rect.width / 2, y: Math.max(40 * brain.S, target.rect.top - 18 * brain.S) };
          brain.setActiveTarget(brain.spot.x, brain.spot.y, 2500);
          brain.setLookTarget(target, 2500);
        }
        if (f[19] > 0.5) {
          if (!this.edgeSurfStart) this.edgeSurfStart = now;
          if (now - this.edgeSurfStart > 8000) {
            this.tryTriggerCombo('edge_surfing', 20000, now);
          }
        } else {
          this.edgeSurfStart = 0;
        }
        break;

      case 'hide':
        brain.spot = { x: home.x, y: home.y };
        break;

      case 'prank':
        if ((!sensorSnapshot || !sensorSnapshot.inputAvoidZone) && (f[28] || 0) > 0.45 && brain.ink.length < 18) {
          for (let i = 0; i < 6; i++) {
            brain.ink.push({
              x: brain.head.x + (Math.random() * 50 - 25) * brain.S,
              y: brain.head.y + (Math.random() * 50 - 25) * brain.S,
              r: (8 + Math.random() * 14) * brain.S,
              a: 0.75
            });
          }
        } else {
          executed = false;
        }
        break;
    }

    if (executed && !startedCarry) {
      this.recordExperience(features24, action, predicted, actual, now, domType, labelText);
    }

    if (!startedCarry) {
      this.checkCombos(now);
    }
  }

  tryTriggerCombo(name, cooldownMs, now) {
    const last = this.comboCooldowns[name] || 0;
    if (now - last < cooldownMs) return false;
    this.comboCooldowns[name] = now;
    this.combosCollected[name] = (this.combosCollected[name] || 0) + 1;
    this.dirty = true;
    if (typeof petLog === 'function') {
      petLog('lair', 'combo', { name, count: this.combosCollected[name] });
    }
    return true;
  }

  checkCombos(now) {
    if (this.trophies.length >= 2) {
      this.tryTriggerCombo('lair_basic', 20000, now);
    }
    const stackedCount = this.trophies.filter((t) => t.stacked).length;
    if (stackedCount >= 2) {
      this.tryTriggerCombo('button_tower', 25000, now);
    }
    if (this.hotCrumbsCaught >= 2) {
      this.hotCrumbsCaught = 0;
      this.tryTriggerCombo('bakery_raid', 20000, now);
    }
    const distinctArchetypes = new Set(this.trophies.map((t) => t.archetype));
    if (distinctArchetypes.size >= 4) {
      this.tryTriggerCombo('trophy_museum', 30000, now);
    }
  }

  checkPairCollisions(brain, now) {
    const list = this.trophies;
    if (!list || list.length < 2) return;

    const toRemove = new Set();
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        const a = list[i];
        const b = list[j];
        if (!a || !b || toRemove.has(a) || toRemove.has(b)) continue;
        const rA = Math.max(a.w, a.h) / 2;
        const rB = Math.max(b.w, b.h) / 2;
        if (Math.hypot(a.x - b.x, a.y - b.y) > rA + rB + 4) continue;

        const pair = [a.archetype, b.archetype].sort();
        const key = `${pair[0]}+${pair[1]}`;
        const midX = (a.x + b.x) / 2;
        const midY = (a.y + b.y) / 2;
        const petNear = brain && Math.hypot(midX - brain.head.x, midY - brain.head.y) < 180 * brain.S;

        if (key === 'hot_crumb+screen' && this.tryTriggerCombo('pair_sprout', 30000, now)) {
          // Sprout grows and can be eaten
          if (brain && brain.food.length < 8) {
            brain.food.push({ x: midX, y: Math.max(24, midY - 14), h: 120, held: false });
          }
          for (let k = 0; k < 10; k++) {
            this.effects.push({
              x: midX,
              y: midY,
              vx: (Math.random() - 0.5) * 90,
              vy: -40 - Math.random() * 80,
              r: 3 + Math.random() * 3,
              color: k % 2 ? '#4ade80' : '#22c55e',
              a: 1
            });
          }
          if (petNear) {
            this.recordExperience(a.features17 || [], 'consume', [0.2, 0.2, 0.2, 0.05, 0.2], [0.85, 0.4, 0.5, 0.0, 0.75], now);
          }
        } else if (key === 'bubble+thorn' && this.tryTriggerCombo('pair_pop', 30000, now)) {
          // Bubble pops with splashes
          const bubble = a.archetype === 'bubble' ? a : b;
          for (let k = 0; k < 14; k++) {
            const ang = (Math.PI * 2 * k) / 14;
            const spd = 60 + Math.random() * 110;
            this.effects.push({
              x: bubble.x,
              y: bubble.y,
              vx: Math.cos(ang) * spd,
              vy: Math.sin(ang) * spd - 30,
              r: 2.5 + Math.random() * 3,
              color: k % 2 ? '#38bdf8' : '#bae6fd',
              a: 1
            });
          }
          if (bubble.el) this.restoreElementStyle(bubble.el);
          toRemove.add(bubble);
          if (petNear) {
            this.recordExperience(bubble.features17 || [], 'touch', [0.0, 0.4, 0.0, 0.05, 0.3], [0.0, 0.5, 0.0, 0.2, 0.85], now);
          }
        } else if (key === 'nut+nut' && !a.towerBase && !b.towerBase && this.tryTriggerCombo('pair_tower', 30000, now)) {
          // Stack two nuts into a tower that can be knocked down
          const bottom = a.y >= b.y ? a : b;
          const top = bottom === a ? b : a;
          bottom.vx = 0;
          bottom.vy = 0;
          bottom.rot = 0;
          top.towerBase = bottom;
          top.towerUntil = now + 8000;
          top.held = false;
          top.x = bottom.x;
          top.y = bottom.y - (bottom.h + top.h) / 2;
          top.vx = 0;
          top.vy = 0;
          top.rot = 0;
          for (let k = 0; k < 8; k++) {
            this.effects.push({
              x: top.x,
              y: top.y,
              vx: (Math.random() - 0.5) * 70,
              vy: -30 - Math.random() * 50,
              r: 2.5,
              color: '#facc15',
              a: 1
            });
          }
          if (petNear) {
            this.recordExperience(top.features17 || [], 'stack', [0.0, 0.2, 0.4, 0.05, 0.2], [0.0, 0.6, 0.9, 0.0, 0.7], now);
          }
        }
      }
    }

    if (toRemove.size > 0) {
      this.trophies = list.filter((item) => !toRemove.has(item));
    }

    // Step visual effects
    if (this.effects.length > 0) {
      const nextEffects = [];
      for (const ef of this.effects) {
        ef.x += ef.vx * 0.016;
        ef.y += ef.vy * 0.016;
        ef.vy += 200 * 0.016;
        ef.a -= 0.025;
        if (ef.a > 0.02) nextEffects.push(ef);
      }
      this.effects = nextEffects;
    }
  }

  updateSleepConsolidation(brain, now) {
    if (brain.state === 'спит') {
      if (!this.sleepStartTime) {
        this.sleepStartTime = now;
        this.consolidatedThisSleep = false;
      }
      if (!this.consolidatedThisSleep && now - this.sleepStartTime > 180000) {
        this.consolidatedThisSleep = true;
        this.decayAffinities(Date.now());
        this.dirty = true;
        this.flushMemory(true, true);
      }
    } else {
      this.sleepStartTime = 0;
      this.consolidatedThisSleep = false;
    }
  }
}

window.PetWorldActions = PetWorldActions;
})();
