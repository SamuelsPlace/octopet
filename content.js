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
  let onnxBrain = null;
  let worldActions = null;
  let activities = null;
  let isActive = false;
  let rafId = null;
  let prevTime = performance.now();
  let lastSyncTime = 0;
  let showVision = false;
  let lastScanTime = 0;
  let lastInferTime = 0;
  let inferInFlight = false;
  let pendingDecision = null;
  let dragState = null;
  let sensorSnapshot = { targets: [], inputAvoidZone: null };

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
        if (activities) activities.cancel();
        pendingDecision = null;
        if (brain) {
          brain.activeTarget = null;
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
            worldActions.penalizeIntentOrRecent(st.grabbedPending || pendingDecision, 'poke', now);
          }
          pendingDecision = null;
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

      o.held = true;
      o.vx = 0;
      o.vy = 0;

      dragState = {
        kind: 'trophy',
        trophy: o,
        handle,
        pointerId: e.pointerId,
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

  function syncToBackground() {
    if (!brain) return;
    chrome.runtime.sendMessage({
      type: 'SYNC_STATE',
      petState: brain.getSnapshot()
    }).catch(() => {});
  }

  function startPet(entry, petState) {
    ensureOverlay();
    const W = window.innerWidth;
    const H = window.innerHeight;

    brain = new window.OctopusBrain(W, H, petState);
    brain.placeForEntry(entry || 'home');
    body = new window.OctopusBody(canvas, brain);
    body.resetArmsToHead();
    if (!sensors && window.PetSensors) {
      sensors = new window.PetSensors();
    }
    if (sensors) {
      sensors.markActivity(performance.now());
    }
    if (!onnxBrain && window.OnnxPetBrain) {
      onnxBrain = new window.OnnxPetBrain();
      onnxBrain.init();
    }
    if (!worldActions && window.PetWorldActions) {
      worldActions = new window.PetWorldActions();
    }
    if (!activities && window.PetActivities) {
      activities = new window.PetActivities();
    }
    if (worldActions) {
      worldActions.reloadMemory();
    }

    mouse.last = performance.now();
    isActive = true;
    console.info('[OctopusPet] startPet', {
      x: Math.round(brain.head.x),
      y: Math.round(brain.head.y),
      S: brain.S,
      W,
      H,
      entry: entry || 'home'
    });

    if (rafId === null) {
      prevTime = performance.now();
      rafId = requestAnimationFrame(frame);
    }
  }

  function stopPet() {
    if (worldActions) {
      worldActions.flushMemory(true, isActive);
      worldActions.restoreAllStyles();
    }
    isActive = false;
    pendingDecision = null;
    if (activities) activities.cancel();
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

    const dt = Math.min(0.05, (now - prevTime) / 1000);
    prevTime = now;

    const lastActivity = sensors ? sensors.lastActivityTime : mouse.last;
    const inputAvoidZone = sensors ? sensors.getInputAvoidZone(now) : null;
    const stateChanged = brain.think(dt, mouse, now, lastActivity, inputAvoidZone);

    if (dragState && dragState.kind === 'pet' && dragState.moved) {
      brain.head.x = dragState.x;
      brain.head.y = dragState.y;
      brain.head.vx = 0;
      brain.head.vy = 0;
    }

    body.physics(now / 1000, mouse);

    if (sensors && now - lastScanTime > 150) {
      lastScanTime = now;
      sensorSnapshot = sensors.scanInCone(brain, mouse, now);
    }

    // Cancel pending decision if user is typing near it
    if (pendingDecision && inputAvoidZone && pendingDecision.target && pendingDecision.target.center) {
      const c = pendingDecision.target.center;
      if (sensors && sensors.distToRect(c.x, c.y, inputAvoidZone) < 200) {
        pendingDecision = null;
        brain.activeTarget = null;
      }
    }

    // Two-phase action execution: wait until octopus reaches target (< 90 * S)
    if (pendingDecision) {
      if (now >= pendingDecision.expiresAt) {
        if (onnxBrain && pendingDecision.target) {
          onnxBrain.markTargetCooldown(pendingDecision.target.el, now);
        }
        brain.activeTarget = null;
        pendingDecision = null;
      } else {
        const tgt = pendingDecision.target;
        const dist = tgt && tgt.center ? Math.hypot(tgt.center.x - brain.head.x, tgt.center.y - brain.head.y) : 999;
        const instant = pendingDecision.action === 'hide' || pendingDecision.action === 'prank';
        if (instant || dist < 90 * brain.S) {
          if (worldActions) {
            worldActions.executeDecision(pendingDecision, brain, sensorSnapshot, now);
          }
          pendingDecision = null;
        }
      }
    }

    // Manage activities vs ONNX turns (every 3rd choice yields to ONNX)
    if (brain.state === 'спит' || brain.fear >= 0.2 || dragState) {
      if (activities) activities.cancel();
    } else if (activities && !pendingDecision && !inferInFlight) {
      if (sensorSnapshot.playingVideo && (!activities.isActive(now) || activities.current.name !== 'look')) {
        activities.markOnnxTurnDone();
        activities.cancel();
      }
      if (sensorSnapshot.targets.length === 0 && activities.shouldYieldToOnnx(now)) {
        activities.markOnnxTurnDone();
      }
      if (!activities.isActive(now) && !activities.shouldYieldToOnnx(now)) {
        activities.pickNext(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now);
      }
      if (activities.isActive(now)) {
        activities.step(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now);
      }
    }

    if (
      onnxBrain &&
      brain.state !== 'спит' &&
      brain.fear < 0.2 &&
      !dragState &&
      (!activities || !activities.isActive(now)) &&
      !inferInFlight &&
      !pendingDecision &&
      (!worldActions || worldActions.isMemoryReady) &&
      sensorSnapshot.targets.length > 0 &&
      now - lastInferTime > 650
    ) {
      lastInferTime = now;
      inferInFlight = true;
      if (activities) activities.markOnnxTurnDone();
      onnxBrain.evaluateTargets(sensorSnapshot.targets, brain, worldActions, { mouse, inputAvoidZone }).then((decision) => {
        if (!isActive || !brain || !decision) return;
        const holdMs = 2800;
        if (decision.action === 'rest' || decision.action === 'roll' || decision.action === 'chase' || decision.action === 'gift' || decision.action === 'look') {
          if (activities) {
            activities.current = {
              name: decision.action,
              until: performance.now() + 4500,
              targetObj: decision.target && decision.target.trophy ? decision.target.trophy : null,
              lookTarget: decision.target && !decision.target.trophy ? decision.target : (decision.target && decision.target.trophy ? { rect: decision.target.rect, center: decision.target.center } : null),
              carried: null
            };
          }
          return;
        }
        if (!decision.target) return;
        const tgt = decision.target;
        if (decision.action === 'hide') {
          const home = brain.getHomeZone();
          brain.setActiveTarget(home.x, home.y, holdMs);
        } else if (decision.action === 'observe') {
          brain.setActiveTarget(
            tgt.rect.left + tgt.rect.width / 2,
            Math.max(40 * brain.S, tgt.rect.top - 18 * brain.S),
            holdMs
          );
        } else {
          brain.setActiveTarget(tgt.center.x, tgt.center.y, holdMs);
        }
        pendingDecision = {
          ...decision,
          expiresAt: performance.now() + holdMs
        };
      }).finally(() => {
        inferInFlight = false;
      });
    }

    if (worldActions) {
      worldActions.updateRegrowth(now);
      worldActions.updateSleepConsolidation(brain, now);
      worldActions.flushMemory(false, isActive);
    }

    if (window.PetObjects && worldActions && Array.isArray(worldActions.trophies)) {
      window.PetObjects.step(worldActions.trophies, dt, brain.W, brain.H, brain.head, now);
      for (const o of worldActions.trophies) {
        if (o.held) continue;
        if (Math.hypot(o.x - brain.head.x, o.y - brain.head.y) < 40 * brain.S) {
          if (o.alive && o.restTimer > 0) {
            // Caught exhausted living trophy
            o.restTimer = 0;
            o.tired = 0;
            o.vx = brain.head.vx * 3 + (o.x - brain.head.x) * 4;
            o.vy = -140;
            brain.boredom = Math.max(0, brain.boredom - 0.12);
          } else if (!o.alive) {
            o.towerBase = null;
            o.vx = brain.head.vx * 4 + (o.x - brain.head.x) * 3;
            o.vy = -200;
          }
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
      inputAvoidZone: inputAvoidZone || sensorSnapshot.inputAvoidZone,
      scanMs: sensorSnapshot.scanMs || 0,
      decisionInfo: onnxBrain ? onnxBrain.lastDecisionInfo : null,
      activityName: activities && activities.isActive(now) ? activities.getLabel() : '',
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
      if (worldActions) worldActions.penalizeIntentOrRecent(pendingDecision, 'shoo', mouse.last);
      pendingDecision = null;
      syncToBackground();
      return;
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
      if (worldActions) worldActions.recordUserInteraction('feed', brain, mouse.last);
      syncToBackground();
    }
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('resize', resizeCanvas, { passive: true });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden && isActive && worldActions) {
      worldActions.flushMemory(true, true);
    }
  });

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (msg.type === 'PET_ENTER') {
      if (typeof msg.showVision === 'boolean') showVision = msg.showVision;
      startPet(msg.entry, msg.petState);
      sendResponse({ ok: true });
      return false;
    } else if (msg.type === 'PET_LEAVE') {
      stopPet();
    } else if (msg.type === 'VISION_TOGGLE') {
      showVision = Boolean(msg.showVision);
    } else if (msg.type === 'RESET_MEMORY') {
      pendingDecision = null;
      if (worldActions) worldActions.resetMemory(false);
    }
  });

  // Notify background that this tab's content script is ready
  chrome.runtime.sendMessage({ type: 'CONTENT_READY' }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res && res.active) {
      if (typeof res.showVision === 'boolean') showVision = res.showVision;
      startPet(res.entry, res.petState);
    }
  });
})();
