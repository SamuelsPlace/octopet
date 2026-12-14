// objects.js — Physics step for stolen trophies (falling, rolling, bouncing)

(() => {
  if (window.PetObjects) return;

  window.PetObjects = {
    step(list, dt, W, H) {
      for (const o of list) {
        if (o.held) continue;
        o.vx = o.vx || 0;
        o.vy = o.vy || 0;
        o.vy += 900 * dt;
        o.x += o.vx * dt;
        o.y += o.vy * dt;
        const r = Math.max(o.w, o.h) / 2;
        if (o.x < r) { o.x = r; o.vx = -o.vx * 0.6; }
        if (o.x > W - r) { o.x = W - r; o.vx = -o.vx * 0.6; }
        if (o.y > H - r) { o.y = H - r; o.vy = -o.vy * 0.4; o.vx *= 0.97; }
        o.rot = (o.rot || 0) + (o.vx / Math.max(1, r)) * dt;
      }
    }
  };
})();
