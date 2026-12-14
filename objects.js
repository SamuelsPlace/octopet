// objects.js — Physics step for trophies (gravity/rolling & living flee behavior)

(() => {
  if (window.PetObjects) return;

  window.PetObjects = {
    step(list, dt, W, H, petHead, now = performance.now()) {
      for (const o of list) {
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
            o.vx *= 0.9;
            o.vy *= 0.9;
            if (o.restTimer === 0) {
              o.tired = 0;
            }
          } else {
            const dist = petHead ? Math.hypot(o.x - petHead.x, o.y - petHead.y) : 9999;
            if (dist < 150) {
              const nx = (o.x - petHead.x) / Math.max(1, dist);
              const ny = (o.y - petHead.y) / Math.max(1, dist);
              o.vx += nx * 500 * dt;
              o.vy += ny * 500 * dt;
              o.tired = (o.tired || 0) + dt;
              if (o.tired > 4) {
                o.restTimer = 3.0;
              }
            } else {
              o.vx += (Math.random() - 0.5) * 140 * dt;
              o.vy += (Math.random() - 0.5) * 140 * dt;
              o.vx *= 0.985;
              o.vy *= 0.985;
              o.tired = Math.max(0, (o.tired || 0) - dt * 0.5);
            }
          }

          const spd = Math.hypot(o.vx, o.vy);
          if (spd > 220) {
            o.vx = (o.vx / spd) * 220;
            o.vy = (o.vy / spd) * 220;
          }

          o.x += o.vx * dt;
          o.y += o.vy * dt;
          if (o.x < r) { o.x = r; o.vx = Math.abs(o.vx) * 0.8; }
          if (o.x > W - r) { o.x = W - r; o.vx = -Math.abs(o.vx) * 0.8; }
          if (o.y < r) { o.y = r; o.vy = Math.abs(o.vy) * 0.8; }
          if (o.y > H - r) { o.y = H - r; o.vy = -Math.abs(o.vy) * 0.8; }
          o.rot = (o.rot || 0) + (o.vx / Math.max(1, r)) * dt * 0.4;
        } else {
          o.vy += 900 * dt;
          o.x += o.vx * dt;
          o.y += o.vy * dt;
          if (o.x < r) { o.x = r; o.vx = -o.vx * 0.6; }
          if (o.x > W - r) { o.x = W - r; o.vx = -o.vx * 0.6; }
          if (o.y > H - r) { o.y = H - r; o.vy = -o.vy * 0.4; o.vx *= 0.97; }
          o.rot = (o.rot || 0) + (o.vx / Math.max(1, r)) * dt;
        }
      }
    }
  };
})();
