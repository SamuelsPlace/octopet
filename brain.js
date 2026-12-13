// brain.js — Utility AI, needs, and state management (separated from rendering)

(() => {
  if (window.OctopusBrain) return;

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
    this.state = initialState.state ?? 'гуляет';
    this.stateT = 0;
    this.chew = 0;
    this.petGlow = 0;

    const home = this.getHomeZone();
    this.head = { x: home.x, y: home.y, vx: 0, vy: 0 };
    this.spot = { x: home.x, y: home.y };
    this.activeTarget = null; // { x, y, until }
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

  getHomeZone() {
    const padX = Math.max(16, 20 * this.S);
    const padY = Math.max(16, 18 * this.S);
    return {
      x: Math.max(60 * this.S, this.W - 95 * this.S - padX),
      y: Math.max(60 * this.S, this.H - 95 * this.S - padY)
    };
  }

  resize(W, H) {
    this.W = W;
    this.H = H;
    this.S = this.computeScale(W, H);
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

  placeForEntry(entry) {
    const home = this.getHomeZone();
    this.head.vx = 0;
    this.head.vy = 0;

    if (entry === 'left') {
      this.head.x = -50 * this.S;
      this.head.y = home.y;
      this.spot = { x: home.x, y: home.y };
      this.stateT = 4;
    } else if (entry === 'right') {
      this.head.x = this.W + 50 * this.S;
      this.head.y = home.y;
      this.spot = { x: home.x, y: home.y };
      this.stateT = 4;
    } else if (entry === 'emergency') {
      this.head.x = home.x;
      this.head.y = -50 * this.S;
      this.spot = { x: home.x, y: home.y };
      this.stateT = 3;
    } else {
      this.head.x = home.x;
      this.head.y = home.y;
      this.spot = { x: home.x, y: home.y };
    }
  }

  setActiveTarget(x, y, durationMs = 2500) {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    this.activeTarget = {
      x,
      y,
      until: performance.now() + durationMs
    };
  }

  getLookPoint(mouse, now = performance.now(), inputAvoidZone = null) {
    // When frightened, turn eyes and vision cone AWAY from cursor
    if ((this.state === 'прячется' || this.fear > 0.2) && mouse && mouse.x > -900) {
      return {
        x: Math.max(20, Math.min(this.W - 20, this.head.x + (this.head.x - mouse.x))),
        y: Math.max(20, Math.min(this.H - 20, this.head.y + (this.head.y - mouse.y)))
      };
    }
    if (this.food[0]) return this.food[0];
    // Never look at cursor while user is typing (or within 5s after)
    if (inputAvoidZone) {
      return this.activeTarget || this.spot;
    }

    const nearCursor = mouse && mouse.x > -900 && (now - mouse.last) < 1500 &&
      Math.hypot(mouse.x - this.head.x, mouse.y - this.head.y) < 220 * this.S;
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
    this.fear = 1;
    this.wary = 1;
    this.fleeSpot = null;
    this.activeTarget = null;
    this.trust = Math.max(0, this.trust - 0.08);
  }

  isHeadHit(px, py) {
    return Math.hypot(px - this.head.x, py - this.head.y) < 55 * this.S;
  }

  pokeHead() {
    this.fear = 1;
    this.wary = 1;
    this.fleeSpot = null;
    this.activeTarget = null;
    this.trust = Math.max(0, this.trust - 0.15);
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

  think(dt, mouse, nowMs, lastActivityTime = mouse.last, inputAvoidZone = null) {
    this.hunger = Math.min(1, this.hunger + dt * 0.008);
    this.moisture = Math.max(0, this.moisture - dt * 0.004);
    this.boredom = Math.min(1, this.boredom + dt * 0.012);
    // Flight fear decays in ~4s; wariness decays in ~60s
    this.fear = Math.max(0, this.fear - dt * 0.25);
    this.wary = Math.max(0, this.wary - dt / 60);
    if (this.fear <= 0.05) {
      this.fleeSpot = null;
    }
    this.stateT -= dt;
    this.chew = Math.max(0, this.chew - dt);
    this.petGlow = Math.max(0, this.petGlow - dt * 0.7);

    const hour = new Date().getHours();
    const night = hour < 7 || hour >= 23;
    const idle = Math.max(0, (nowMs - lastActivityTime) / 1000);
    const near = Math.hypot(mouse.x - this.head.x, mouse.y - this.head.y);

    if (near < 120 * this.S && mouse.speed > 1 && mouse.speed < 12 && this.fear < 0.2) {
      this.trust = Math.min(1, this.trust + dt * 0.03);
      this.boredom = Math.max(0, this.boredom - dt * 0.05);
      this.wary = Math.max(0, this.wary - dt * 0.08);
      this.petGlow = Math.min(1, this.petGlow + dt * 2.5);
    }

    const score = {
      'прячется': this.fear * 3,
      'ест': (this.food.length || this.chew) ? 0.6 + this.hunger : 0,
      'спит': idle > 45 ? 1.2 + (night ? 0.35 : 0) : 0,
      'гуляет': 0.45
    };
    score[this.state] = (score[this.state] || 0) + 0.15;

    const best = Object.keys(score).reduce((a, b) => (score[b] > score[a] ? b : a));
    const prevState = this.state;
    if (best !== this.state) {
      this.state = best;
      this.stateT = 0;
    }

    if (this.activeTarget && nowMs > this.activeTarget.until) {
      this.activeTarget = null;
    }

    const home = this.getHomeZone();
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
          }
        }
      }
    } else if (this.state === 'спит') {
      tx = home.x;
      ty = home.y;
      pull = 0.45;
      this.goalHue = 260;
    }

    this.spot.x = Math.min(this.W - 60 * this.S, Math.max(60 * this.S, this.spot.x));
    this.spot.y = Math.min(this.H - 70 * this.S, Math.max(60 * this.S, this.spot.y));

    if (!Number.isFinite(tx) || !Number.isFinite(ty)) {
      tx = home.x;
      ty = home.y;
    }

    // Apply 200px input avoidance to ALL movement (wandering, home, fleeing, sleeping)
    if (inputAvoidZone) {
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

    const maxSpeed = 250;
    const rawVx = (this.head.vx + (tx - this.head.x) * pull * dt) * 0.95;
    const rawVy = (this.head.vy + (ty - this.head.y) * pull * dt) * 0.95;
    this.head.vx = Number.isFinite(rawVx) ? Math.min(maxSpeed, Math.max(-maxSpeed, rawVx)) : 0;
    this.head.vy = Number.isFinite(rawVy) ? Math.min(maxSpeed, Math.max(-maxSpeed, rawVy)) : 0;
    this.head.x += this.head.vx * dt * 3;
    this.head.y += this.head.vy * dt * 3;

    const minX = 40 * this.S;
    const maxX = Math.max(minX, this.W - 40 * this.S);
    const minY = 40 * this.S;
    const maxY = Math.max(minY, this.H - 40 * this.S);
    this.head.x = Number.isFinite(this.head.x) ? Math.min(maxX, Math.max(minX, this.head.x)) : home.x;
    this.head.y = Number.isFinite(this.head.y) ? Math.min(maxY, Math.max(minY, this.head.y)) : home.y;

    this.hue += ((this.goalHue - this.hue + 540) % 360 - 180) * dt * 0.8;
    mouse.speed *= 0.9;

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
      hue: this.hue
    };
  }
}

window.OctopusBrain = OctopusBrain;
})();
