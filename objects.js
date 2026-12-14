// objects.js — Physics step for trophies (gravity/rolling & living flee behavior)

(() => {
  if (window.PetObjects) return;

  window.PetObjects = {
    step(list, dt, W, H, petHead, now = performance.now(), lair = null) {
      for (const o of list) {
        if (o.inLair) {
          if (!lair || !Number.isFinite(o.restX) || !Number.isFinite(o.restY) || Math.hypot(o.restX - lair.x, o.restY - lair.y) > 40) {
            o.inLair = false;
            o.restX = null;
            o.restY = null;
          }
        }
        if (o.held) continue;
        if (o.towerBase && o.towerUntil > now) {
          if (!list.includes(o.towerBase) || o.towerBase.held || Math.hypot(o.towerBase.vx || 0, o.towerBase.vy || 0) > 45) {
            o.towerBase = null;
          } else {
            o.x = o.towerBase.x;
            o.y = o.towerBase.y - (o.towerBase.h + o.h) / 2;
            o.vx = 0;
            o.vy = 0;
            o.rot = 0;
            continue;
          }
        }
        o.vx = o.vx || 0;
        o.vy = o.vy || 0;
        const r = Math.max(o.w, o.h) / 2;

        if (o.alive) {
          if (o.restTimer > 0) {
            o.restTimer = Math.max(0, o.restTimer - dt);
            const restDamp = Math.pow(0.84, dt * 60);
            o.vx *= restDamp;
            o.vy *= restDamp;
            if (o.restTimer === 0) {
              o.tired = 0;
            }
          } else {
            const dist = petHead ? Math.hypot(o.x - petHead.x, o.y - petHead.y) : 9999;
            if (dist < 190) {
              const nx = (o.x - petHead.x) / Math.max(1, dist);
              const ny = (o.y - petHead.y) / Math.max(1, dist);
              o.vx += nx * 420 * dt;
              o.vy += ny * 420 * dt;
              o.tired = (o.tired || 0) + dt;
              if (o.tired > 4) {
                o.restTimer = 3.0;
              }
            } else {
              o.vx += (Math.random() - 0.5) * 140 * dt;
              o.vy += (Math.random() - 0.5) * 140 * dt;
              const damp = Math.pow(0.985, dt * 60);
              o.vx *= damp;
              o.vy *= damp;
              o.tired = Math.max(0, (o.tired || 0) - dt * 0.2);
            }
          }

          const spd = Math.hypot(o.vx, o.vy);
          if (spd > 165) {
            o.vx = (o.vx / spd) * 165;
            o.vy = (o.vy / spd) * 165;
          }

          o.x += o.vx * dt;
          o.y += o.vy * dt;
          if (o.x < r) { o.x = r; o.vx = Math.abs(o.vx) * 0.8; }
          if (o.x > W - r) { o.x = W - r; o.vx = -Math.abs(o.vx) * 0.8; }
          if (o.y < r) { o.y = r; o.vy = Math.abs(o.vy) * 0.8; }
          if (o.y > H - r) { o.y = H - r; o.vy = -Math.abs(o.vy) * 0.8; }
          o.rot = (o.rot || 0) + (o.vx / Math.max(1, r)) * dt * 0.4;
        } else {
          const domType = o.domType || 'button';
          o.squash = (o.squash || 0) * Math.pow(0.82, dt * 60);
          if (o.squash < 0.01) o.squash = 0;

          const grav = domType === 'image' ? 520 : 900;
          o.vy += grav * dt;
          o.x += o.vx * dt;
          o.y += o.vy * dt;

          const bounce =
            domType === 'button' ? 0.58 :
            (domType === 'icon' ? 0.52 : (domType === 'image' ? 0.2 : 0.15));

          if (o.x < r) { o.x = r; o.vx = -o.vx * bounce; }
          if (o.x > W - r) { o.x = W - r; o.vx = -o.vx * bounce; }
          const nearLairFloor = Number.isFinite(o.restY) && Number.isFinite(o.restX) && Math.abs(o.x - o.restX) < 130;
          const floorY = nearLairFloor ? Math.min(H - r, o.restY + 18) : (H - r);
          if (o.y >= floorY) {
            if (domType === 'button' && Math.abs(o.vy) > 45) {
              o.squash = Math.min(0.28, Math.abs(o.vy) / 900);
            }
            o.y = floorY;
            o.vy = Math.abs(o.vy) < 18 ? 0 : -o.vy * bounce;
            let floorFriction = 0.97;
            if (o.inLair && nearLairFloor) floorFriction = 0.88;
            else if (domType === 'heading' || domType === 'code') floorFriction = 0.78;
            else if (domType === 'image') floorFriction = 0.985;
            o.vx *= Math.pow(floorFriction, dt * 60);
          }

          if (domType === 'image' && o.y < floorY - 2) {
            o.rot = Math.sin(now * 0.006 + o.x * 0.02) * 0.18;
          } else if ((domType === 'heading' || domType === 'code') && o.y >= floorY - 2) {
            o.rot = (o.rot || 0) * Math.pow(0.82, dt * 60);
          } else {
            const spinMult = domType === 'icon' ? 2.2 : 1.0;
            o.rot = (o.rot || 0) + (o.vx / Math.max(1, r)) * dt * spinMult;
          }
        }
      }
    }
  };
})();
