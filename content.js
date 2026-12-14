// content.js — Isolated Shadow DOM overlay, passive listeners, and rAF lifecycle

(() => {
  if (window.__octopusPetInitialized) return;
  window.__octopusPetInitialized = true;

  let host = null;
  let shadowRoot = null;
  let canvas = null;
  let petHandle = null;
  let trophyHandles = [];
  let brain = null;
  let body = null;
  let sensors = null;
  let vocab = null;
  let onnxBrain = null;
  let worldActions = null;
  let activities = null;
  let isActive = false;
  let rafId = null;
  let prevTime = performance.now();
  let lastSyncTime = 0;
  let lastVocabDecayAt = 0;
  let lastPath = window.location.pathname || '';
  let showVision = false;
  let lastScanTime = 0;
  let lastInferTime = 0;
  let inferInFlight = false;
  let pendingDecision = null;
  let decisionEpoch = 0;
  let goalSeq = 0;
  let dragState = null;
  let hiddenAt = 0;
  let exitTimer = null;
  let sensorSnapshot = { targets: [], inputAvoidZone: null, siteMood: 'general', env: null };

  function clearActiveGoal(abortReason = null) {
    decisionEpoch += 1;
    if (pendingDecision) {
      if (abortReason && typeof petLog === 'function') {
        petLog('target', 'target_abort', {
          goalId: pendingDecision.goalId || null,
          action: pendingDecision.action,
          reason: abortReason
        });
      }
      if (onnxBrain && pendingDecision.target) {
        onnxBrain.markTargetCooldown(pendingDecision.target.el, performance.now());
      }
      pendingDecision = null;
    }
    if (activities && activities.isActive(performance.now())) {
      activities.cancel(brain, abortReason);
    }
    if (brain) {
      brain.activeTarget = null;
      brain.lastAbortReason = null;
    }
  }

  function getActiveIntent(now = performance.now()) {
    if (pendingDecision) return pendingDecision;
    if (activities && activities.isActive(now) && activities.current && activities.current.decisionMeta) {
      const meta = activities.current.decisionMeta;
      return {
        action: meta.action || activities.current.name,
        predicted: meta.predicted,
        features24: meta.features24,
        target: { domType: meta.domType || null }
      };
    }
    return null;
  }

  const mouse = {
    x: -999,
    y: -999,
    speed: 0,
    last: performance.now()
  };

  function createGrabHandle(isPet) {
    const el = document.createElement('div');
    el.style.cssText = [
      'position: fixed',
      'left: 0',
      'top: 0',
      'pointer-events: auto',
      'cursor: grab',
      'touch-action: none',
      'background: transparent',
      'user-select: none',
      isPet ? 'border-radius: 50%' : 'border-radius: 6px'
    ].join(';');
    return el;
  }

  function pushDragSample(samples, x, y, t) {
    samples.push({ x, y, t });
    if (samples.length > 4) samples.shift();
  }

  function computeThrowVelocity(samples, now) {
    if (!samples || samples.length < 2) return { vx: 0, vy: 0 };
    const s2 = samples[samples.length - 1];
    if (now - s2.t > 120) return { vx: 0, vy: 0 };
    const s1 = samples[samples.length - 2];
    const dtMs = Math.max(8, s2.t - s1.t);
    const vx = Math.max(-1200, Math.min(1200, ((s2.x - s1.x) / dtMs) * 1000));
    const vy = Math.max(-1200, Math.min(1200, ((s2.y - s1.y) / dtMs) * 1000));
    return { vx, vy };
  }

  function bindPetHandleEvents(handle) {
    handle.addEventListener('pointerdown', (e) => {
      if (!isActive || !brain) return;
      e.preventDefault();
      e.stopPropagation();
      try { handle.setPointerCapture(e.pointerId); } catch {}
      handle.style.cursor = 'grabbing';

      const now = performance.now();
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.last = now;
      if (sensors) sensors.markActivity(now);

      dragState = {
        kind: 'pet',
        handle,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        x: e.clientX,
        y: e.clientY,
        moved: false,
        punished: false,
        grabbedPending: pendingDecision,
        samples: [{ x: e.clientX, y: e.clientY, t: now }]
      };
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragState || dragState.kind !== 'pet' || dragState.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.last = now;
      if (sensors) sensors.markActivity(now);

      dragState.x = e.clientX;
      dragState.y = e.clientY;
      pushDragSample(dragState.samples, e.clientX, e.clientY, now);

      if (!dragState.moved && Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) >= 6) {
        dragState.moved = true;
        if (dragState.grabbedPending) {
          if (worldActions) {
            worldActions.penalizeIntentOrRecent(dragState.grabbedPending, 'drag_away', now);
          }
          dragState.punished = true;
          dragState.grabbedPending = null;
        }
        clearActiveGoal('dragged_by_user');
        if (worldActions) worldActions.cancelCarry();
        if (brain) {
          brain.activeTarget = null;
          brain.lookTarget = null;
          brain.spot = { x: e.clientX, y: e.clientY };
        }
      }
    });

    const finishPetDrag = (e) => {
      if (!dragState || dragState.kind !== 'pet' || dragState.pointerId !== e.pointerId) return;
      e.stopPropagation();
      handle.style.cursor = 'grab';
      try { handle.releasePointerCapture(e.pointerId); } catch {}

      const st = dragState;
      dragState = null;
      if (!isActive || !brain) return;

      const now = performance.now();
      if (!st.moved) {
        if (e.altKey) {
          brain.spawnFood(e.clientX, e.clientY);
          if (worldActions) worldActions.recordUserInteraction('feed', brain, now);
        } else {
          brain.pokeHead();
          if (worldActions) {
            worldActions.cancelCarry();
            worldActions.penalizeIntentOrRecent(st.grabbedPending || getActiveIntent(now), 'poke', now);
          }
          clearActiveGoal('poked_by_user');
        }
        syncToBackground();
      } else {
        const { vx, vy } = computeThrowVelocity(st.samples, now);
        brain.head.vx = Math.max(-250, Math.min(250, vx * 0.33));
        brain.head.vy = Math.max(-250, Math.min(250, vy * 0.33));
        brain.spot = { x: brain.head.x, y: brain.head.y };
        if (worldActions && !st.punished) {
          worldActions.recordUserInteraction('alt_drag', brain, now);
        }
        syncToBackground();
      }
    };

    handle.addEventListener('pointerup', finishPetDrag);
    handle.addEventListener('pointercancel', finishPetDrag);
  }

  function bindTrophyHandleEvents(handle, indexGetter) {
    handle.addEventListener('pointerdown', (e) => {
      if (!isActive || !worldActions) return;
      const o = worldActions.trophies[indexGetter()];
      if (!o) return;
      e.preventDefault();
      e.stopPropagation();
      try { handle.setPointerCapture(e.pointerId); } catch {}
      handle.style.cursor = 'grabbing';

      const now = performance.now();
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.last = now;
      if (sensors) sensors.markActivity(now);

      const startedInLair = Boolean(
        o.inLair ||
        (brain && brain.lair && Math.hypot(o.x - brain.lair.x, o.y - brain.lair.y) < 130 * brain.S)
      );

      o.held = true;
      o.vx = 0;
      o.vy = 0;

      dragState = {
        kind: 'trophy',
        trophy: o,
        handle,
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        startedInLair,
        theftTriggered: false,
        offsetX: o.x - e.clientX,
        offsetY: o.y - e.clientY,
        samples: [{ x: e.clientX, y: e.clientY, t: now }]
      };
    });

    handle.addEventListener('pointermove', (e) => {
      if (!dragState || dragState.kind !== 'trophy' || dragState.pointerId !== e.pointerId) return;
      e.preventDefault();
      e.stopPropagation();
      const now = performance.now();
      mouse.x = e.clientX;
      mouse.y = e.clientY;
      mouse.last = now;
      if (sensors) sensors.markActivity(now);

      const o = dragState.trophy;
      o.x = e.clientX + dragState.offsetX;
      o.y = e.clientY + dragState.offsetY;
      o.vx = 0;
      o.vy = 0;
      pushDragSample(dragState.samples, e.clientX, e.clientY, now);

      if (
        dragState.startedInLair &&
        !dragState.theftTriggered &&
        brain &&
        brain.state !== 'спит' &&
        Math.hypot(e.clientX - dragState.startX, e.clientY - dragState.startY) > 35
      ) {
        dragState.theftTriggered = true;
        o.inLair = false;
        o.restX = null;
        o.restY = null;
        brain.onLairTheft(e.clientX, e.clientY, now);
      }
    });

    const finishTrophyDrag = (e) => {
      if (!dragState || dragState.kind !== 'trophy' || dragState.pointerId !== e.pointerId) return;
      e.stopPropagation();
      handle.style.cursor = 'grab';
      try { handle.releasePointerCapture(e.pointerId); } catch {}

      const st = dragState;
      dragState = null;
      const o = st.trophy;
      if (!o) return;
      o.held = false;
      const { vx, vy } = computeThrowVelocity(st.samples, performance.now());
      o.vx = vx;
      o.vy = vy;
    };

    handle.addEventListener('pointerup', finishTrophyDrag);
    handle.addEventListener('pointercancel', finishTrophyDrag);
  }

  function updateGrabHandles() {
    if (!shadowRoot || !brain) return;
    if (petHandle) {
      const size = Math.max(36, Math.round(110 * brain.S));
      petHandle.style.display = 'block';
      petHandle.style.width = `${size}px`;
      petHandle.style.height = `${size}px`;
      petHandle.style.transform = `translate3d(${brain.head.x - size / 2}px, ${brain.head.y - size / 2}px, 0)`;
    }

    const list = worldActions && Array.isArray(worldActions.trophies) ? worldActions.trophies : [];
    while (trophyHandles.length < list.length) {
      const idx = trophyHandles.length;
      const h = createGrabHandle(false);
      bindTrophyHandleEvents(h, () => idx);
      shadowRoot.appendChild(h);
      trophyHandles.push(h);
    }

    for (let i = 0; i < trophyHandles.length; i++) {
      const h = trophyHandles[i];
      if (i < list.length) {
        const o = list[i];
        const w = Math.max(24, Math.round(o.w + 8));
        const hPx = Math.max(24, Math.round(o.h + 8));
        h.style.display = 'block';
        h.style.width = `${w}px`;
        h.style.height = `${hPx}px`;
        h.style.transform = `translate3d(${o.x - w / 2}px, ${o.y - hPx / 2}px, 0)`;
      } else {
        h.style.display = 'none';
      }
    }
  }

  function ensureOverlay() {
    if (host && canvas) {
      host.style.display = 'block';
      if (petHandle) petHandle.style.display = 'block';
      return;
    }

    host = document.createElement('div');
    host.id = 'octopus-pet-overlay-host';
    host.style.cssText = [
      'position: fixed',
      'inset: 0',
      'width: 100vw',
      'height: 100vh',
      'z-index: 2147483647',
      'pointer-events: none',
      'margin: 0',
      'padding: 0',
      'border: none',
      'background: transparent',
      'overflow: hidden'
    ].join(';');

    shadowRoot = host.attachShadow({ mode: 'open' });
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'width: 100%; height: 100%; display: block; pointer-events: none;';
    shadowRoot.appendChild(canvas);

    petHandle = createGrabHandle(true);
    bindPetHandleEvents(petHandle);
    shadowRoot.appendChild(petHandle);

    (document.documentElement || document.body).appendChild(host);
    resizeCanvas();
  }

  function resizeCanvas() {
    if (!canvas) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.max(1, Math.floor(W * dpr));
    canvas.height = Math.max(1, Math.floor(H * dpr));
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (brain) {
      brain.resize(W, H);
    }
  }

  function isContextValid() {
    try {
      return typeof chrome !== 'undefined' && Boolean(chrome.runtime && chrome.runtime.id);
    } catch {
      return false;
    }
  }

  function syncToBackground() {
    if (!brain) return;
    if (!isContextValid()) {
      stopPet();
      return;
    }
    try {
      const snap = brain.getSnapshot();
      snap.carrying = Boolean(
        (worldActions && worldActions.carrying) ||
        (activities && activities.current && activities.current.carried)
      );
      const res = chrome.runtime.sendMessage({
        type: 'SYNC_STATE',
        petState: snap
      });
      if (res && typeof res.catch === 'function') {
        res.catch(() => {});
      }
    } catch {
      stopPet();
    }
  }

  function startPet(entry, petState) {
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
    ensureOverlay();
    const W = window.innerWidth;
    const H = window.innerHeight;

    brain = new window.OctopusBrain(W, H, petState);
    brain.placeForEntry(entry || 'home', petState ? petState.yNorm : undefined);
    body = new window.OctopusBody(canvas, brain);
    body.resetArmsToHead();
    if (!sensors && window.PetSensors) {
      sensors = new window.PetSensors();
    }
    if (sensors) {
      sensors.markActivity(performance.now());
    }
    if (!vocab && window.PetVocab) {
      vocab = new window.PetVocab();
    }
    if (!onnxBrain && window.OnnxPetBrain) {
      onnxBrain = new window.OnnxPetBrain();
      onnxBrain.init();
    }
    if (!worldActions && window.PetWorldActions) {
      worldActions = new window.PetWorldActions();
    }
    if (worldActions && vocab) {
      worldActions.setVocab(vocab);
    }
    if (!activities && window.PetActivities) {
      activities = new window.PetActivities();
    }
    if (worldActions) {
      worldActions.reloadMemory();
    }
    if (vocab) {
      vocab.load().then(() => {
        if (!isActive || !brain) return;
        vocab.ingestPageContext(sensors ? sensors.isDomainBlocked() : false);
        brain.ensurePhase(vocab);
        lastPath = window.location.pathname || '';
      });
    } else {
      brain.ensurePhase(null);
    }

    mouse.last = performance.now();
    isActive = true;
    if (typeof petLog === 'function') {
      petLog('tabs', 'pet_enter', {
        entry: entry || 'home',
        x: Math.round(brain.head.x),
        y: Math.round(brain.head.y),
        yNorm: Number((brain.head.y / Math.max(1, H)).toFixed(2))
      });
    }

    if (rafId === null) {
      prevTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  function stopPet() {
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
    if (worldActions) {
      worldActions.flushMemory(true, isActive);
      worldActions.restoreAllStyles();
    }
    if (vocab) {
      vocab.save(true);
    }
    isActive = false;
    clearActiveGoal();
    dragState = null;
    if (petHandle) petHandle.style.display = 'none';
    for (const h of trophyHandles) h.style.display = 'none';
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    if (canvas) {
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
    if (host) {
      host.style.display = 'none';
    }
  }

  function frame(now) {
    if (!isActive || !brain || !body) {
      rafId = null;
      return;
    }
    if (!isContextValid()) {
      stopPet();
      return;
    }

    const dt = Math.min(0.05, (now - prevTime) / 1000);
    prevTime = now;

    const lastActivity = sensors ? sensors.lastActivityTime : mouse.last;
    const inputAvoidZone = sensors ? sensors.getInputAvoidZone(now) : null;
    const stateChanged = brain.think(dt, mouse, now, lastActivity, inputAvoidZone, sensorSnapshot ? sensorSnapshot.threat : null);

    if (brain.lastAbortReason && brain.lastAbortReason.reason === 'stuck_2.5s') {
      const abortInfo = brain.lastAbortReason;
      brain.lastAbortReason = null;
      if (pendingDecision || (activities && activities.isActive(now))) {
        clearActiveGoal('stuck_2.5s');
      } else if (typeof petLog === 'function') {
        petLog('target', 'target_abort', { action: 'wander', reason: 'stuck_2.5s', dist: abortInfo.dist });
      }
    }

    if (dragState && dragState.kind === 'pet' && dragState.moved) {
      brain.head.x = dragState.x;
      brain.head.y = dragState.y;
      brain.head.vx = 0;
      brain.head.vy = 0;
    }

    body.physics(now / 1000, mouse);

    if (sensors && now - lastScanTime > 150) {
      lastScanTime = now;
      sensorSnapshot = sensors.scanInCone(brain, mouse, now, worldActions);
    }

    // Cancel pending decision if user is typing near it
    if (pendingDecision && inputAvoidZone && pendingDecision.target && pendingDecision.target.center) {
      const c = pendingDecision.target.center;
      if (sensors && sensors.distToRect(c.x, c.y, inputAvoidZone) < 200) {
        clearActiveGoal('input_avoid_zone');
      }
    }

    // Two-phase action execution using live element bounds and distToRect (< 55 * S)
    if (pendingDecision && !brain.exitingSide) {
      if (now >= pendingDecision.expiresAt) {
        clearActiveGoal('timeout');
      } else {
        const tgt = pendingDecision.target;
        let liveRect = tgt ? tgt.rect : null;
        let targetInvalid = false;
        let invalidReason = '';

        if (tgt && tgt.el) {
          if (!tgt.el.isConnected) {
            targetInvalid = true;
            invalidReason = 'el_disconnected';
          } else {
            const r = tgt.el.getBoundingClientRect();
            if (r.width < 2 || r.height < 2 || r.right < 0 || r.bottom < 0 || r.left > brain.W || r.top > brain.H) {
              targetInvalid = true;
              invalidReason = 'out_of_viewport';
            } else {
              liveRect = { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
              tgt.rect = liveRect;
              tgt.center = { x: r.left + r.width / 2, y: r.top + r.height / 2 };
            }
          }
        } else if (tgt && tgt.trophy && Number.isFinite(tgt.trophy.x) && Number.isFinite(tgt.trophy.y)) {
          const o = tgt.trophy;
          liveRect = {
            left: o.x - o.w / 2,
            top: o.y - o.h / 2,
            right: o.x + o.w / 2,
            bottom: o.y + o.h / 2,
            width: o.w,
            height: o.h
          };
          tgt.rect = liveRect;
          tgt.center = { x: o.x, y: o.y };
        }

        if (targetInvalid) {
          clearActiveGoal(invalidReason || 'invalid_target');
        } else {
          // Pull brain.activeTarget to live reachable point on element
          if (liveRect && pendingDecision.action !== 'hide' && pendingDecision.action !== 'prank') {
            let tx, ty;
            if (pendingDecision.action === 'observe') {
              tx = Math.min(brain.W - 40 * brain.S, Math.max(40 * brain.S, liveRect.left + liveRect.width / 2));
              ty = Math.min(brain.H - 40 * brain.S, Math.max(40 * brain.S, liveRect.top - 18 * brain.S));
            } else {
              const rRight = liveRect.right ?? (liveRect.left + liveRect.width);
              const rBottom = liveRect.bottom ?? (liveRect.top + liveRect.height);
              const cL = Math.max(40 * brain.S, liveRect.left);
              const cR = Math.min(brain.W - 40 * brain.S, rRight);
              const cT = Math.max(40 * brain.S, liveRect.top);
              const cB = Math.min(brain.H - 40 * brain.S, rBottom);
              tx = cL <= cR
                ? Math.min(cR, Math.max(cL, brain.head.x))
                : Math.min(brain.W - 40 * brain.S, Math.max(40 * brain.S, liveRect.left + liveRect.width / 2));
              ty = cT <= cB
                ? Math.min(cB, Math.max(cT, brain.head.y))
                : Math.min(brain.H - 40 * brain.S, Math.max(40 * brain.S, liveRect.top + liveRect.height / 2));
            }
            if (brain.activeTarget) {
              brain.activeTarget.x = tx;
              brain.activeTarget.y = ty;
            } else {
              brain.setActiveTarget(tx, ty, Math.max(500, pendingDecision.expiresAt - now));
            }
          }

          let dist = 999;
          let centerDist = 999;
          if (liveRect && sensors) {
            dist = sensors.distToRect(brain.head.x, brain.head.y, liveRect);
          } else if (tgt && tgt.center) {
            dist = Math.hypot(tgt.center.x - brain.head.x, tgt.center.y - brain.head.y);
          }
          if (tgt && tgt.center) {
            centerDist = Math.hypot(tgt.center.x - brain.head.x, tgt.center.y - brain.head.y);
          }
          const nowPerf = performance.now();
          const elapsedNow = Math.max(0, Math.round(nowPerf - (pendingDecision.startedAt || nowPerf)));
          const isApproachAction =
            pendingDecision.action === 'touch' ||
            pendingDecision.action === 'consume' ||
            pendingDecision.action === 'kick' ||
            pendingDecision.action === 'drag' ||
            pendingDecision.action === 'stack';
          const minApproachMs = isApproachAction ? ((pendingDecision.initialDist || 0) > 60 ? 220 : 120) : 0;
          const contactReached = isApproachAction
            ? (dist < 55 * brain.S && centerDist < Math.max(85 * brain.S, (liveRect ? Math.min(liveRect.width, liveRect.height) * 0.5 + 45 * brain.S : 85 * brain.S)) && elapsedNow >= minApproachMs)
            : (dist < 55 * brain.S);
          const instant = pendingDecision.action === 'hide' || pendingDecision.action === 'prank';
          if (instant || contactReached) {
            const doneDecision = pendingDecision;
            pendingDecision = null;
            brain.activeTarget = null;
            brain.lastAbortReason = null;
            if (worldActions) {
              worldActions.executeDecision(doneDecision, brain, sensorSnapshot, now);
            }
            if (typeof petLog === 'function') {
              petLog('target', 'target_done', {
                goalId: doneDecision.goalId || null,
                action: doneDecision.action,
                target: doneDecision.domType || doneDecision.entityType || 'dom',
                elapsedMs: Math.max(0, Math.round(performance.now() - (doneDecision.startedAt || performance.now())))
              });
            }
          }
        }
      }
    }

    // Step carrying dragged/stacked trophy to pet-chosen lair
    const isCarrying = (!brain.exitingSide && worldActions) ? worldActions.stepCarry(brain, sensorSnapshot, now) : false;

    const isPanting = now < (brain.pantUntil || 0);
    const blockedForControl =
      Boolean(brain.exitingSide) ||
      brain.state === 'спит' ||
      brain.state === 'бесится' ||
      brain.state === 'обиделся' ||
      brain.state === 'мимикрия' ||
      brain.fear >= 0.2 ||
      isPanting ||
      dragState;

    // Trigger browser mimicry when sulking or under high threat with a suitable nearby DOM target
    if (
      !brain.exitingSide &&
      brain.state !== 'мимикрия' &&
      brain.state !== 'спит' &&
      brain.state !== 'бесится' &&
      brain.fear < 0.7 &&
      now >= (brain.mimicCooldownUntil || 0) &&
      (brain.state === 'обиделся' || (brain.threat && brain.threat.danger >= 0.68)) &&
      sensorSnapshot &&
      Array.isArray(sensorSnapshot.targets) &&
      sensorSnapshot.targets.length > 0
    ) {
      const mimicAllowed = new Set(['button', 'icon', 'image', 'heading']);
      const cand = sensorSnapshot.targets.find((t) =>
        t &&
        mimicAllowed.has(t.domType) &&
        !(t.traits && t.traits.isInput) &&
        (!inputAvoidZone || !sensors || sensors.distToRect(t.center.x, t.center.y, inputAvoidZone) >= 140)
      );
      if (cand) {
        clearActiveGoal('mimic_evade');
        brain.enterMimic(cand, {
          mode: 'browser',
          reason: brain.state === 'обиделся' ? 'sulk' : 'danger',
          danger: brain.threat ? brain.threat.danger : 0,
          heat: brain.threat ? brain.threat.heat : 0,
          now
        });
      }
    }

    // Pure-executor activities + unified ONNX v3 evaluation
    if (blockedForControl) {
      if (activities) activities.cancel(brain);
    } else if (activities && activities.isActive(now)) {
      activities.step(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now);
    }

    // ~3% chance of spontaneous zoomies during idle walk when bored & trusting
    if (
      !blockedForControl &&
      !isCarrying &&
      !pendingDecision &&
      (!activities || !activities.isActive(now)) &&
      !inputAvoidZone &&
      brain.state === 'гуляет' &&
      brain.boredom > 0.65 &&
      brain.trust > 0.35 &&
      Math.random() < 0.004
    ) {
      brain.startZoomies(now, undefined, inputAvoidZone);
    }

    if (
      onnxBrain &&
      sensors &&
      !blockedForControl &&
      !isCarrying &&
      (!activities || !activities.isActive(now)) &&
      !inferInFlight &&
      !pendingDecision &&
      (!worldActions || worldActions.isMemoryReady) &&
      now - lastInferTime > 650
    ) {
      lastInferTime = now;
      inferInFlight = true;
      const myEpoch = decisionEpoch;
      const candidates = sensors.buildUnifiedCandidates(sensorSnapshot, brain, worldActions, mouse, now);
      onnxBrain.evaluateCandidates(candidates, brain, worldActions, {
        mouse,
        inputAvoidZone,
        siteMood: sensorSnapshot.siteMood || 'general',
        attentionCooldownUntil: activities ? activities.attentionCooldownUntil : 0,
        vocab
      }).then((decision) => {
        if (!isActive || !brain || !decision || myEpoch !== decisionEpoch) return;
        const holdMs = 2800;
        const tgt = decision.target;
        const nowRun = performance.now();
        const goalId = ++goalSeq;
        const isMultiStep =
          decision.action === 'hoard' ||
          decision.action === 'roll' ||
          decision.action === 'chase' ||
          decision.action === 'gift' ||
          decision.action === 'seek_attention' ||
          decision.action === 'rest' ||
          (decision.action === 'observe' && tgt && (
            tgt.entityType === 'trophy' ||
            tgt.entityType === 'cursor' ||
            tgt.entityType === 'lair' ||
            tgt.domType === 'video' ||
            tgt.domType === 'heading'
          ));

        if (isMultiStep && activities) {
          if (tgt) {
            brain.setLookTarget(tgt, 4000);
          }
          activities.startActivity(
            decision.action,
            tgt,
            brain,
            worldActions,
            sensorSnapshot,
            mouse,
            inputAvoidZone,
            nowRun,
            {
              goalId,
              action: decision.action,
              predicted: decision.predicted,
              features24: decision.features24,
              domType: decision.domType || (tgt ? tgt.domType : null),
              labelText: tgt ? (tgt.labelText || '') : ''
            }
          );
          return;
        }

        if (!tgt) return;
        if (decision.action === 'hide') {
          const home = brain.lair || brain.chooseLair(sensorSnapshot, inputAvoidZone);
          brain.setActiveTarget(home.x, home.y, holdMs);
          brain.setLookTarget({ x: home.x, y: home.y }, holdMs);
        } else if (decision.action === 'observe') {
          if (tgt.domType === 'heading' && typeof brain.startObserveSweep === 'function') {
            brain.startObserveSweep(tgt, holdMs + 1500);
          }
          brain.setActiveTarget(
            tgt.rect.left + tgt.rect.width / 2,
            Math.max(40 * brain.S, tgt.rect.top - 18 * brain.S),
            holdMs
          );
          brain.setLookTarget(tgt, holdMs + 1500);
        } else {
          brain.setActiveTarget(tgt.center.x, tgt.center.y, holdMs);
          brain.setLookTarget(tgt, holdMs + 1000);
        }
        const nowDecision = performance.now();
        const initialDist = tgt.center ? Math.round(Math.hypot(tgt.center.x - brain.head.x, tgt.center.y - brain.head.y)) : 0;
        pendingDecision = {
          ...decision,
          goalId,
          initialDist,
          startedAt: nowDecision,
          expiresAt: nowDecision + holdMs
        };
        if (typeof petLog === 'function') {
          petLog('target', 'target_set', {
            goalId,
            action: decision.action,
            target: decision.domType || decision.entityType || 'dom',
            dist: initialDist
          });
        }
      }).finally(() => {
        inferInFlight = false;
      });
    }

    if (worldActions) {
      worldActions.updateRegrowth(now);
      worldActions.updateSleepConsolidation(brain, now);
      worldActions.flushMemory(false, isActive);
    }

    if (vocab && now - lastVocabDecayAt > 60000) {
      lastVocabDecayAt = now;
      const curPath = window.location.pathname || '';
      if (curPath !== lastPath) {
        lastPath = curPath;
        vocab.ingestPageContext(sensors ? sensors.isDomainBlocked() : false);
      }
      vocab.decay(Date.now());
      brain.ensurePhase(vocab);
      vocab.save(false);
    }

    if (window.PetObjects && worldActions && Array.isArray(worldActions.trophies)) {
      window.PetObjects.step(worldActions.trophies, dt, brain.W, brain.H, brain.head, now, brain.lair);
      const activeActName = activities && activities.isActive(now) && activities.current ? activities.current.name : '';
      const skipAutoKickActivity = activeActName === 'hoard' || activeActName === 'gift';

      for (const o of worldActions.trophies) {
        if (o.held) continue;
        const d = Math.hypot(o.x - brain.head.x, o.y - brain.head.y);
        if (o.alive && o.restTimer > 0 && d < 52 * brain.S) {
          // Caught exhausted living trophy
          o.restTimer = 0;
          o.tired = 0;
          o.vx = brain.head.vx * 3 + (o.x - brain.head.x) * 4;
          o.vy = -140;
          brain.boredom = Math.max(0, brain.boredom - 0.12);
        } else if (!o.alive && !skipAutoKickActivity && (!o.inLair || brain.state === 'бесится') && d < 40 * brain.S) {
          o.inLair = false;
          o.restX = null;
          o.restY = null;
          o.towerBase = null;
          o.vx = brain.head.vx * 4 + (o.x - brain.head.x) * 3;
          o.vy = -200;
        }
      }
      worldActions.checkPairCollisions(brain, now);

      if (activities && !activities.isActive(now) && !pendingDecision && !brain.activeTarget && !dragState && brain.state === 'гуляет' && brain.fear < 0.2) {
        const aliveTarget = worldActions.trophies.find((o) => o.alive && !o.held);
        if (aliveTarget && (!inputAvoidZone || !sensors || sensors.distToRect(aliveTarget.x, aliveTarget.y, inputAvoidZone) >= 200)) {
          brain.setActiveTarget(aliveTarget.x, aliveTarget.y, 1000);
        }
      }
    }

    updateGrabHandles();

    body.draw(now / 1000, mouse, {
      enabled: showVision,
      targets: sensorSnapshot.targets,
      siteMood: sensorSnapshot.siteMood || 'general',
      inputAvoidZone: inputAvoidZone || sensorSnapshot.inputAvoidZone,
      scanMs: sensorSnapshot.scanMs || 0,
      decisionInfo: onnxBrain ? onnxBrain.lastDecisionInfo : null,
      activityName: activities && activities.isActive(now) ? activities.getLabel() : '',
      lair: brain.lair,
      trophies: worldActions ? worldActions.trophies : [],
      effects: worldActions ? worldActions.effects : []
    });

    if (stateChanged || now - lastSyncTime > 1000) {
      lastSyncTime = now;
      syncToBackground();
    }

    rafId = requestAnimationFrame(frame);
  }

  function wipeInkAt(px, py) {
    if (!brain || brain.ink.length === 0) return;
    for (const k of brain.ink) {
      if (Math.hypot(px - k.x, py - k.y) < k.r + 12) {
        k.a -= 0.15;
      }
    }
  }

  let lastPetFeedbackTime = 0;

  function onPointerMove(e) {
    if (!isActive) return;
    const prevX = mouse.x;
    const dx = prevX > -900 ? e.clientX - prevX : 0;
    const d = prevX > -900 ? Math.hypot(dx, e.clientY - mouse.y) : 0;
    if (prevX > -900) {
      mouse.speed = mouse.speed * 0.7 + d * 0.3;
    }
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.last = performance.now();
    if (sensors) sensors.markActivity(mouse.last);
    wipeInkAt(e.clientX, e.clientY);

    if (dragState) return;

    // Explicit shoo gesture: 2+ fast back-and-forth waves near head within 1s
    if (brain && brain.recordShooSample(dx, mouse.speed, e.clientX, e.clientY, mouse.last)) {
      if (worldActions) {
        worldActions.cancelCarry();
        worldActions.penalizeIntentOrRecent(getActiveIntent(mouse.last), 'shoo', mouse.last);
      }
      clearActiveGoal('shooed_by_user');
      syncToBackground();
      return;
    }

    if (brain && brain.state === 'мимикрия') {
      const near = Math.hypot(e.clientX - brain.head.x, e.clientY - brain.head.y);
      if (near < 48 * brain.S && mouse.speed > 4) {
        brain.revealMimic('revealed', mouse.last);
        syncToBackground();
      }
    }

    if (brain && worldActions && mouse.last - lastPetFeedbackTime > 1500) {
      const near = Math.hypot(e.clientX - brain.head.x, e.clientY - brain.head.y);
      if (near < 120 * brain.S && mouse.speed > 1 && mouse.speed < 12 && brain.fear < 0.2) {
        lastPetFeedbackTime = mouse.last;
        worldActions.recordUserInteraction('pet', brain, mouse.last);
      }
    }
  }

  function onPointerDown(e) {
    if (!isActive || !brain) return;
    mouse.x = e.clientX;
    mouse.y = e.clientY;
    mouse.last = performance.now();
    if (sensors) sensors.markActivity(mouse.last);
    wipeInkAt(e.clientX, e.clientY);

    if (e.altKey) {
      brain.spawnFood(e.clientX, e.clientY);
      brain.revealMimic('treat_lure', mouse.last);
      if (worldActions) worldActions.recordUserInteraction('feed', brain, mouse.last);
      syncToBackground();
    } else if (brain.state === 'мимикрия' && brain.isHeadHit(e.clientX, e.clientY)) {
      brain.revealMimic('revealed', mouse.last);
      syncToBackground();
    }
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('resize', resizeCanvas, { passive: true });
  document.addEventListener('visibilitychange', () => {
    const now = performance.now();
    if (document.hidden) {
      hiddenAt = now;
      if (isActive && worldActions) {
        worldActions.flushMemory(true, true);
      }
    } else if (isActive && brain && brain.state !== 'спит' && hiddenAt > 0 && now - hiddenAt > 15000) {
      hiddenAt = 0;
      brain.head.vy -= 38;
      const lookPt = mouse.x > -900 ? mouse : { x: brain.W / 2, y: brain.H / 2 };
      brain.setLookTarget(lookPt, 2000);
      if (brain.trust > 0.3) {
        brain.showBubble('👀', 1500, now);
      }
    } else {
      hiddenAt = 0;
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'PET_ENTER') {
      if (typeof msg.showVision === 'boolean') showVision = msg.showVision;
      startPet(msg.entry, msg.petState);
      sendResponse({ ok: true });
      return false;
    } else if (msg.type === 'PET_EXIT') {
      if (isActive && brain) {
        if (exitTimer) {
          clearTimeout(exitTimer);
          exitTimer = null;
        }
        clearActiveGoal('pet_exit');
        if (worldActions) worldActions.cancelCarry();
        if (typeof petLog === 'function') {
          petLog('tabs', 'pet_exit', {
            side: msg.side || 'right',
            x: Math.round(brain.head.x),
            y: Math.round(brain.head.y)
          });
        }
        brain.startExit(msg.side || 'right');
        exitTimer = setTimeout(() => {
          exitTimer = null;
          stopPet();
        }, 950);
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
      return false;
    } else if (msg.type === 'PET_LEAVE') {
      stopPet();
    } else if (msg.type === 'VISION_TOGGLE') {
      showVision = Boolean(msg.showVision);
    } else if (msg.type === 'SET_CUSTOMIZATION') {
      if (brain) {
        brain.applyCustomization({
          presetId: msg.presetId,
          accessoryId: msg.accessoryId,
          temperament: msg.temperament
        });
        syncToBackground();
      }
    } else if (msg.type === 'RESET_MEMORY') {
      clearActiveGoal('reset_memory');
      if (worldActions) worldActions.resetMemory(false);
      if (vocab) vocab.reset();
      if (brain) {
        brain.phase = null;
        brain.ensurePhase(vocab);
      }
    }
  });

  // Notify background that this tab's content script is ready
  if (isContextValid()) {
    try {
      chrome.runtime.sendMessage({ type: 'CONTENT_READY' }, (res) => {
        try {
          if (!isContextValid() || chrome.runtime.lastError) return;
          if (res && res.active) {
            if (typeof res.showVision === 'boolean') showVision = res.showVision;
            startPet(res.entry, res.petState);
          }
        } catch {}
      });
    } catch {}
  }
})();
