// activities.js — Varied 5–15s autonomous activities with anti-repeat weights

(() => {
  if (window.PetActivities) return;

  const NAMES_RU = {
    roll: 'катать',
    chase: 'гоняться',
    gift: 'принести',
    look: 'рассматривать',
    rest: 'отдыхать'
  };

  class PetActivities {
    constructor() {
      this.current = null; // { name, until, targetObj, targetRect, carried }
      this.history = []; // { name, ts }
      this.lastTwo = [];
      this.choiceCounter = 0;
      this.yieldToOnnxUntil = 0;
    }

    isActive(now = performance.now()) {
      return Boolean(this.current && now < this.current.until);
    }

    getLabel() {
      if (!this.current) return '';
      const ru = NAMES_RU[this.current.name] || this.current.name;
      return `${this.current.name} (${ru})`;
    }

    cancel() {
      if (this.current && this.current.carried) {
        this.current.carried.held = false;
      }
      this.current = null;
    }

    shouldYieldToOnnx(now) {
      return now < this.yieldToOnnxUntil;
    }

    markOnnxTurnDone() {
      this.yieldToOnnxUntil = 0;
    }

    pickNext(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now) {
      if (this.current) {
        if (now < this.current.until) return;
        this.cancel();
      }

      // Prune 10-minute history
      this.history = this.history.filter((h) => now - h.ts < 600000);

      this.choiceCounter += 1;
      // Every 3rd choice goes to old ONNX/heuristic logic (eat, drag, etc.)
      if (this.choiceCounter % 3 === 0) {
        this.yieldToOnnxUntil = now + 4500;
        return;
      }

      const trophies = worldActions && Array.isArray(worldActions.trophies) ? worldActions.trophies : [];
      const rollObj = trophies.find((o) => !o.alive && !o.held) || null;
      const chaseObj = trophies.find((o) => o.alive && !o.held) || null;
      const giftObj = trophies.find((o) => !o.held) || null;
      const targets = sensorSnapshot && Array.isArray(sensorSnapshot.targets) ? sensorSnapshot.targets : [];
      const playingVideo = (sensorSnapshot && sensorSnapshot.playingVideo) ||
        targets.find((t) => t.mediaType === 'video' && t.features && t.features[13] > 0.5) || null;

      // If a video is playing, sit near its bottom corner and watch ('look')
      if (playingVideo) {
        const duration = 6000 + Math.random() * 6000;
        this.history.push({ name: 'look', ts: now });
        this.lastTwo.push('look');
        if (this.lastTwo.length > 2) this.lastTwo.shift();
        this.current = {
          name: 'look',
          until: now + duration,
          targetObj: null,
          lookTarget: playingVideo,
          carried: null
        };
        return;
      }

      // If no trophies exist yet, let ONNX/memory explore the page most of the time instead of alternating look/rest
      if (!rollObj && !chaseObj && !giftObj && this.choiceCounter % 4 !== 0) {
        this.yieldToOnnxUntil = now + 4500;
        return;
      }

      const lookTarget = targets.length > 0 ? targets[Math.floor(Math.random() * targets.length)] : null;

      const cursorValid = mouse && mouse.x > -900 &&
        (!inputAvoidZone || Math.hypot(mouse.x - inputAvoidZone.cx, mouse.y - inputAvoidZone.cy) > 220);

      const candidates = [
        { name: 'roll', base: 1.0, ok: Boolean(rollObj) },
        { name: 'chase', base: 1.1, ok: Boolean(chaseObj) },
        { name: 'gift', base: 0.9, ok: Boolean(giftObj && cursorValid && !inputAvoidZone) },
        { name: 'look', base: 1.0, ok: Boolean(lookTarget) },
        { name: 'rest', base: 0.7, ok: true }
      ];

      let totalWeight = 0;
      const weights = candidates.map((c) => {
        if (!c.ok) return 0;
        if (this.lastTwo.length >= 2 && this.lastTwo[0] === c.name && this.lastTwo[1] === c.name) {
          return 0;
        }
        const recent = this.history.filter((h) => h.name === c.name).length;
        const w = c.base / (1 + recent);
        totalWeight += w;
        return w;
      });

      let chosen = 'rest';
      if (totalWeight > 0) {
        let r = Math.random() * totalWeight;
        for (let i = 0; i < candidates.length; i++) {
          r -= weights[i];
          if (r <= 0) {
            chosen = candidates[i].name;
            break;
          }
        }
      }

      const duration = (chosen === 'rest' || chosen === 'look')
        ? (3500 + Math.random() * 3500)
        : (5000 + Math.random() * 7000);
      this.history.push({ name: chosen, ts: now });
      this.lastTwo.push(chosen);
      if (this.lastTwo.length > 2) this.lastTwo.shift();

      this.current = {
        name: chosen,
        until: now + duration,
        targetObj: chosen === 'roll' ? rollObj : (chosen === 'chase' ? chaseObj : (chosen === 'gift' ? giftObj : null)),
        lookTarget: chosen === 'look' ? lookTarget : null,
        carried: null
      };
    }

    step(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now) {
      if (!this.current) return;
      if (now >= this.current.until) {
        this.cancel();
        return;
      }

      const cur = this.current;
      const list = worldActions && Array.isArray(worldActions.trophies) ? worldActions.trophies : [];

      if (cur.name === 'roll') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : list.find((o) => !o.alive && !o.held);
        if (!obj) { this.cancel(); return; }
        cur.targetObj = obj;
        brain.setActiveTarget(obj.x, obj.y, 600);
        brain.spot = { x: obj.x, y: obj.y };
        if (Math.hypot(obj.x - brain.head.x, obj.y - brain.head.y) < 55 * brain.S) {
          obj.vx = (obj.x >= brain.head.x ? 1 : -1) * (160 + Math.random() * 120);
          obj.vy = -180;
        }
      } else if (cur.name === 'chase') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : list.find((o) => o.alive && !o.held);
        if (!obj) { this.cancel(); return; }
        cur.targetObj = obj;
        brain.setActiveTarget(obj.x, obj.y, 600);
        brain.spot = { x: obj.x, y: obj.y };
      } else if (cur.name === 'gift') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : null;
        if (!obj || inputAvoidZone || !mouse || mouse.x <= -900) {
          this.cancel();
          return;
        }
        if (!cur.carried) {
          brain.setActiveTarget(obj.x, obj.y, 600);
          if (Math.hypot(obj.x - brain.head.x, obj.y - brain.head.y) < 55 * brain.S) {
            obj.held = true;
            obj.vx = 0;
            obj.vy = 0;
            cur.carried = obj;
          }
        } else {
          const dropX = Math.min(brain.W - 40, Math.max(40, mouse.x));
          const dropY = Math.min(brain.H - 40, Math.max(40, mouse.y));
          brain.setActiveTarget(dropX, dropY, 600);
          cur.carried.x = brain.head.x;
          cur.carried.y = brain.head.y + 24 * brain.S;
          if (Math.hypot(dropX - brain.head.x, dropY - brain.head.y) < 70 * brain.S) {
            cur.carried.held = false;
            cur.carried.vx = (Math.random() * 40 - 20);
            cur.carried.vy = -60;
            cur.carried = null;
            this.cancel();
          }
        }
      } else if (cur.name === 'look') {
        const tgt = cur.lookTarget;
        if (!tgt || !tgt.rect) { this.cancel(); return; }
        if (tgt.mediaType === 'video') {
          if (tgt.el && (tgt.el.paused || tgt.el.ended)) {
            this.cancel();
            return;
          }
          const liveRect = tgt.el && tgt.el.isConnected ? tgt.el.getBoundingClientRect() : tgt.rect;
          const margin = 46 * brain.S;
          // Sit outside the bottom corner of the video player without overlapping it
          let lx = liveRect.right + margin;
          if (lx > brain.W - 36 * brain.S) {
            lx = liveRect.left - margin;
          }
          if (lx < 36 * brain.S) {
            lx = Math.min(brain.W - 36 * brain.S, Math.max(36 * brain.S, liveRect.left + liveRect.width - margin));
          }
          let ly = liveRect.bottom + 12 * brain.S;
          if (ly > brain.H - 42 * brain.S) {
            ly = Math.max(42 * brain.S, liveRect.bottom - 18 * brain.S);
          }
          brain.spot = { x: lx, y: ly };
          brain.activeTarget = null;
        } else {
          const lx = tgt.rect.left + tgt.rect.width / 2;
          const ly = Math.max(40 * brain.S, tgt.rect.top - 22 * brain.S);
          brain.setActiveTarget(lx, ly, 600);
          brain.spot = { x: lx, y: ly };
        }
      } else if (cur.name === 'rest') {
        const home = brain.getHomeZone();
        brain.setActiveTarget(home.x, home.y, 600);
        brain.spot = { x: home.x, y: home.y };
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PetActivities;
  }
  window.PetActivities = PetActivities;
})();
