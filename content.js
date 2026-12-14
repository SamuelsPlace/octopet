// content.js — Isolated Shadow DOM overlay, passive listeners, and rAF lifecycle

(() => {
  if (window.__octopusPetInitialized) return;
  window.__octopusPetInitialized = true;

  let host = null;
  let canvas = null;
  let brain = null;
  let body = null;
  let sensors = null;
  let onnxBrain = null;
  let worldActions = null;
  let isActive = false;
  let rafId = null;
  let prevTime = performance.now();
  let lastSyncTime = 0;
  let showVision = false;
  let lastScanTime = 0;
  let lastInferTime = 0;
  let inferInFlight = false;
  let pendingDecision = null;
  let draggingPet = null;
  let sensorSnapshot = { targets: [], inputAvoidZone: null };

  const mouse = {
    x: -999,
    y: -999,
    speed: 0,
    last: performance.now()
  };

  function ensureOverlay() {
    if (host && canvas) {
      host.style.display = 'block';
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

    const shadow = host.attachShadow({ mode: 'open' });
    canvas = document.createElement('canvas');
    canvas.style.cssText = 'width: 100%; height: 100%; display: block; pointer-events: none;';
    shadow.appendChild(canvas);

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

    if (
      onnxBrain &&
      brain.state !== 'спит' &&
      brain.fear < 0.2 &&
      !draggingPet &&
      !inferInFlight &&
      !pendingDecision &&
      (!worldActions || worldActions.isMemoryReady) &&
      sensorSnapshot.targets.length > 0 &&
      now - lastInferTime > 650
    ) {
      lastInferTime = now;
      inferInFlight = true;
      onnxBrain.evaluateTargets(sensorSnapshot.targets, brain, worldActions).then((decision) => {
        if (!isActive || !brain || !decision || !decision.target) return;
        const tgt = decision.target;
        const holdMs = 2800;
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
      window.PetObjects.step(worldActions.trophies, dt, brain.W, brain.H);
      for (const o of worldActions.trophies) {
        if (o.held) continue;
        if (Math.hypot(o.x - brain.head.x, o.y - brain.head.y) < 40 * brain.S) {
          o.vx = brain.head.vx * 4 + (o.x - brain.head.x) * 3;
          o.vy = -200;
        }
      }
    }

    body.draw(now / 1000, mouse, {
      enabled: showVision,
      targets: sensorSnapshot.targets,
      inputAvoidZone: inputAvoidZone || sensorSnapshot.inputAvoidZone,
      scanMs: sensorSnapshot.scanMs || 0,
      decisionInfo: onnxBrain ? onnxBrain.lastDecisionInfo : null,
      trophies: worldActions ? worldActions.trophies : []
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

    // Alt + Drag to move octopus
    if (draggingPet && brain && body) {
      if (Math.hypot(e.clientX - draggingPet.startX, e.clientY - draggingPet.startY) > 6) {
        draggingPet.moved = true;
      }
      if (draggingPet.moved) {
        brain.head.x = e.clientX;
        brain.head.y = e.clientY;
        brain.head.vx = 0;
        brain.head.vy = 0;
        brain.spot = { x: e.clientX, y: e.clientY };
        brain.activeTarget = null;
        pendingDecision = null;
        body.resetArmsToHead();
      }
      return;
    }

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
      const nearOcto = Math.hypot(e.clientX - brain.head.x, e.clientY - brain.head.y) < 75 * brain.S;
      if (nearOcto) {
        draggingPet = { startX: e.clientX, startY: e.clientY, moved: false };
      } else {
        brain.spawnFood(e.clientX, e.clientY);
        if (worldActions) worldActions.recordUserInteraction('feed', brain, mouse.last);
        syncToBackground();
      }
      return;
    }

    if (brain.isHeadHit(e.clientX, e.clientY)) {
      brain.pokeHead();
      if (worldActions) worldActions.penalizeIntentOrRecent(pendingDecision, 'poke', mouse.last);
      pendingDecision = null;
      syncToBackground();
    }
  }

  function onPointerUp(e) {
    if (!draggingPet) return;
    const wasMoved = draggingPet.moved;
    draggingPet = null;
    if (!isActive || !brain) return;

    const now = performance.now();
    if (wasMoved) {
      if (worldActions) worldActions.recordUserInteraction('alt_drag', brain, now);
      syncToBackground();
    } else if (e.altKey) {
      brain.spawnFood(e.clientX, e.clientY);
      if (worldActions) worldActions.recordUserInteraction('feed', brain, now);
      syncToBackground();
    }
  }

  window.addEventListener('pointermove', onPointerMove, { passive: true });
  window.addEventListener('pointerdown', onPointerDown, { passive: true });
  window.addEventListener('pointerup', onPointerUp, { passive: true });
  window.addEventListener('pointercancel', onPointerUp, { passive: true });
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
