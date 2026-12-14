// activities.js — Pure multi-step activity executor (decisions come from OnnxPetBrain)

(() => {
  if (typeof window !== 'undefined' && window.PetActivities) return;

  const NAMES_RU = {
    roll: 'катать',
    chase: 'гоняться',
    gift: 'принести',
    hoard: 'тащит в логово',
    seek_attention: 'просит внимания',
    observe: 'рассматривать',
    look: 'рассматривать',
    rest: 'отдыхать'
  };

  class PetActivities {
    constructor() {
      this.current = null; // { name, until, targetObj, lookTarget, carried, decisionMeta, ... }
      this.attentionCooldownUntil = 0;
      this._brain = null;
    }

    isActive(now = performance.now()) {
      return Boolean(this.current && now < this.current.until);
    }

    getLabel() {
      if (!this.current) return '';
      const ru = NAMES_RU[this.current.name] || this.current.name;
      return `${this.current.name} (${ru})`;
    }

    finishWithOutcome(outcome5, worldActions, now) {
      const cur = this.current;
      if (!cur || cur.recorded || !worldActions || typeof worldActions.recordExperience !== 'function') return;
      cur.recorded = true;
      const meta = cur.decisionMeta;
      if (meta && Array.isArray(meta.features24)) {
        worldActions.recordExperience(
          meta.features24,
          meta.action || cur.name,
          meta.predicted || [0, 0.2, 0, 0.02, 0.3],
          outcome5,
          now,
          meta.domType || null,
          meta.labelText || ''
        );
      }
      if (typeof petLog === 'function') {
        const nowPerf = typeof performance !== 'undefined' ? performance.now() : now;
        petLog('target', 'target_done', {
          goalId: cur.goalId || null,
          action: cur.name,
          target: (meta && meta.domType) || 'activity',
          elapsedMs: Math.max(0, Math.round(nowPerf - (cur.startedAt || nowPerf)))
        });
      }
    }

    cancel(brain = null, reason = null) {
      const b = brain || this._brain;
      if (b) {
        b.waveAttention = false;
        b.activeTarget = null;
        b.lastAbortReason = null;
      }
      if (this.current && this.current.carried) {
        this.current.carried.held = false;
      }
      if (this.current && reason && !this.current.recorded && typeof petLog === 'function') {
        petLog('target', 'target_abort', {
          goalId: this.current.goalId || null,
          action: this.current.name,
          reason
        });
      }
      if (this.current) {
        this.current.startedAt = 0;
        this.current.decisionMeta = null;
      }
      this.current = null;
    }

    startActivity(actionName, target, brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now = performance.now(), decisionMeta = null) {
      this._brain = brain;
      if (this.current) {
        this.cancel(brain);
      }

      const name = actionName === 'look' ? 'observe' : actionName;
      let targetObj = target && target.trophy ? target.trophy : null;
      let lookTarget = null;

      if (name === 'observe' || name === 'look') {
        lookTarget = target || null;
        if (target && target.el && worldActions && worldActions.vocab && !(target.traits && target.traits.isInput) && target.domType !== 'input') {
          worldActions.vocab.ingestElement(target.el, Date.now());
        }
        if (target && worldActions && typeof worldActions.showReadingBubbleIfReady === 'function') {
          worldActions.showReadingBubbleIfReady(target, brain, now);
        }
        if (target && target.domType === 'heading' && brain && typeof brain.startObserveSweep === 'function') {
          brain.startObserveSweep(target, 4200);
        }
      }

      let duration;
      if (name === 'seek_attention') {
        duration = 11000;
        this.attentionCooldownUntil = now + 90000;
      } else if (name === 'hoard') {
        duration = 7500;
      } else if (name === 'observe') {
        duration = target && target.domType === 'video' ? (6500 + Math.random() * 4500) : (3800 + Math.random() * 2800);
      } else if (name === 'rest') {
        duration = 3500 + Math.random() * 3500;
      } else {
        duration = 5000 + Math.random() * 6000;
      }

      const startPerf = typeof performance !== 'undefined' ? performance.now() : now;
      this.current = {
        goalId: (decisionMeta && decisionMeta.goalId) || null,
        name,
        until: now + duration,
        startedAt: startPerf,
        wavedBubble: false,
        hintShown: false,
        dropOffsetX: 0,
        targetObj,
        lookTarget,
        carried: null,
        startX: targetObj ? targetObj.x : 0,
        startY: targetObj ? targetObj.y : 0,
        maxMoved: 0,
        caught: false,
        recorded: false,
        decisionMeta: decisionMeta || {
          action: actionName,
          predicted: [0, 0.2, 0, 0.02, 0.3],
          features24: target && Array.isArray(target.features) ? target.features.slice(0, 24) : new Array(24).fill(0),
          domType: target ? target.domType : null,
          labelText: target ? (target.labelText || '') : ''
        }
      };
      if (typeof petLog === 'function') {
        const dist = target && target.center && brain
          ? Math.round(Math.hypot(target.center.x - brain.head.x, target.center.y - brain.head.y))
          : 0;
        petLog('target', 'target_set', {
          goalId: this.current.goalId,
          action: name,
          target: (target && (target.domType || target.entityType)) || 'rest',
          dist
        });
      }
      return this.current;
    }

    step(brain, worldActions, sensorSnapshot, mouse, inputAvoidZone, now) {
      this._brain = brain;
      if (!this.current) return;
      const cur = this.current;
      const list = worldActions && Array.isArray(worldActions.trophies) ? worldActions.trophies : [];

      if (cur.name === 'roll' && cur.targetObj) {
        const moved = Math.hypot(cur.targetObj.x - cur.startX, cur.targetObj.y - cur.startY);
        if (moved > cur.maxMoved) cur.maxMoved = moved;
      }

      if (now >= cur.until) {
        if (cur.name === 'roll') {
          this.finishWithOutcome([0, cur.maxMoved > 150 ? 0.6 : 0.05, 0, 0, 0.15], worldActions, now);
        } else if (cur.name === 'chase') {
          this.finishWithOutcome([0, cur.caught ? 0.8 : 0.3, 0, 0, 0.15], worldActions, now);
        } else if (cur.name === 'seek_attention') {
          brain.waveAttention = false;
          const mouseIdleSec = mouse && mouse.x > -900 ? Math.max(0, (now - mouse.last) / 1000) : Infinity;
          if (mouseIdleSec < 15) {
            brain.startSulking(now, 'ignored');
          }
          this.finishWithOutcome([0, 0.05, 0, 0.15, 0], worldActions, now);
        } else if (cur.name === 'observe' || cur.name === 'rest') {
          this.finishWithOutcome([0, 0, 0, 0, 0.2], worldActions, now);
        } else if (cur.name === 'gift') {
          this.finishWithOutcome([0, 0.2, 0, 0.05, 0.1], worldActions, now);
        }
        this.cancel(brain);
        return;
      }

      if (cur.name === 'roll') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : list.find((o) => !o.alive && !o.held);
        if (!obj) { this.cancel(brain); return; }
        cur.targetObj = obj;
        brain.setActiveTarget(obj.x, obj.y, 600);
        brain.setLookTarget({ trophy: obj }, 800);
        brain.spot = { x: obj.x, y: obj.y };
        if (Math.hypot(obj.x - brain.head.x, obj.y - brain.head.y) < 55 * brain.S) {
          obj.vx = (obj.x >= brain.head.x ? 1 : -1) * (180 + Math.random() * 140);
          obj.vy = -190;
        }
      } else if (cur.name === 'chase') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : list.find((o) => o.alive && !o.held);
        if (!obj) { this.cancel(brain); return; }
        cur.targetObj = obj;
        brain.setActiveTarget(obj.x, obj.y, 600);
        brain.setLookTarget({ trophy: obj }, 800);
        brain.spot = { x: obj.x, y: obj.y };
        if (!cur.caught && Math.hypot(obj.x - brain.head.x, obj.y - brain.head.y) < 52 * brain.S) {
          cur.caught = true;
          obj.vx = (obj.x >= brain.head.x ? 1 : -1) * 140;
          obj.vy = -120;
          brain.showBubble('✨', 1200, now);
          this.finishWithOutcome([0, 0.8, 0, 0, 0.25], worldActions, now);
          this.cancel(brain);
        }
      } else if (cur.name === 'gift') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : null;
        if (!obj || inputAvoidZone || !mouse || mouse.x <= -900) {
          this.cancel(brain);
          return;
        }
        if (!cur.carried) {
          brain.setActiveTarget(obj.x, obj.y, 600);
          brain.setLookTarget({ trophy: obj }, 800);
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
          brain.setLookTarget({ x: dropX, y: dropY }, 800);
          cur.carried.x = brain.head.x;
          cur.carried.y = brain.head.y + 24 * brain.S;
          if (Math.hypot(dropX - brain.head.x, dropY - brain.head.y) < 70 * brain.S) {
            cur.carried.held = false;
            cur.carried.vx = (Math.random() * 40 - 20);
            cur.carried.vy = -60;
            cur.carried = null;
            if (worldActions && cur.decisionMeta) {
              worldActions.lastActionForFeedback = {
                features24: cur.decisionMeta.features24,
                action: 'gift',
                predicted: cur.decisionMeta.predicted,
                domType: cur.decisionMeta.domType,
                time: now
              };
            }
            this.finishWithOutcome([0, 0.3, 0, 0, 0.2], worldActions, now);
            this.cancel(brain);
          }
        }
      } else if (cur.name === 'observe') {
        const tgt = cur.lookTarget;
        if (!tgt) { this.cancel(brain); return; }
        if (tgt.trophy && list.includes(tgt.trophy)) {
          const obj = tgt.trophy;
          brain.setActiveTarget(obj.x, Math.max(40 * brain.S, obj.y - 40 * brain.S), 600);
          brain.setLookTarget({ trophy: obj }, 800);
          brain.spot = { x: obj.x, y: Math.max(40 * brain.S, obj.y - 40 * brain.S) };
          return;
        }
        if (!tgt.rect) { this.cancel(brain); return; }
        if (tgt.mediaType === 'video' || tgt.domType === 'video') {
          if (tgt.el && (tgt.el.paused || tgt.el.ended)) {
            this.finishWithOutcome([0, 0.1, 0, 0, 0.2], worldActions, now);
            this.cancel(brain);
            return;
          }
          const liveRect = tgt.el && tgt.el.isConnected ? tgt.el.getBoundingClientRect() : tgt.rect;
          const margin = 46 * brain.S;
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
          brain.setActiveTarget(lx, ly, 600);
          brain.setLookTarget(tgt, 800);
        } else {
          const liveRect = tgt.el && tgt.el.isConnected ? tgt.el.getBoundingClientRect() : tgt.rect;
          const lx = liveRect.left + liveRect.width / 2;
          const ly = Math.max(40 * brain.S, liveRect.top - 22 * brain.S);
          brain.setActiveTarget(lx, ly, 600);
          brain.setLookTarget(tgt, 800);
          brain.spot = { x: lx, y: ly };
        }
      } else if (cur.name === 'hoard') {
        const obj = cur.targetObj && list.includes(cur.targetObj) ? cur.targetObj : null;
        if (!obj) { this.cancel(brain); return; }
        if (!brain.lair) brain.chooseLair(sensorSnapshot, inputAvoidZone);

        if (!cur.carried) {
          brain.setActiveTarget(obj.x, obj.y, 600);
          brain.setLookTarget({ trophy: obj }, 800);
          if (Math.hypot(obj.x - brain.head.x, obj.y - brain.head.y) < 55 * brain.S) {
            obj.held = true;
            obj.inLair = false;
            obj.towerBase = null;
            obj.vx = 0;
            obj.vy = 0;
            cur.carried = obj;
            cur.dropOffsetX = (Math.random() * 90 - 45) * brain.S;
          }
        } else {
          const home = brain.getHomeZone(inputAvoidZone);
          const dropX = Math.min(brain.W - 40 * brain.S, Math.max(40 * brain.S, home.x + (cur.dropOffsetX || 0)));
          const dropY = home.y;
          brain.setActiveTarget(dropX, dropY, 600);
          brain.setLookTarget({ x: dropX, y: dropY }, 800);
          brain.spot = { x: dropX, y: dropY };
          cur.carried.x = brain.head.x;
          cur.carried.y = brain.head.y + 22 * brain.S;
          if (Math.hypot(dropX - brain.head.x, dropY - brain.head.y) < 65 * brain.S) {
            const anchor = brain.getDefaultAnchor ? brain.getDefaultAnchor() : { x: 1000, y: 600 };
            const safeRestX = Number.isFinite(home.x) ? home.x : anchor.x;
            const safeRestY = Number.isFinite(home.y) ? home.y : anchor.y;
            cur.carried.held = false;
            cur.carried.vx = (Math.random() - 0.5) * 25;
            cur.carried.vy = -30;
            cur.carried.restX = safeRestX;
            cur.carried.restY = safeRestY;
            cur.carried.inLair = true;
            brain.showBubble(Math.random() < 0.5 ? '🏠' : '✨', 1500, now);
            if (typeof petLog === 'function') {
              petLog('lair', 'hoard_drop', { domType: cur.carried.domType || 'trophy', restX: Math.round(safeRestX), restY: Math.round(safeRestY), stacked: false });
            }
            cur.carried = null;
            this.finishWithOutcome([0, 0.15, 0.55, 0, 0.2], worldActions, now);
            this.cancel(brain);
          }
        }
      } else if (cur.name === 'seek_attention') {
        if (inputAvoidZone || !mouse || mouse.x <= -900) {
          this.cancel(brain);
          return;
        }
        const nearHead = Math.hypot(mouse.x - brain.head.x, mouse.y - brain.head.y) < 100 * brain.S;
        const gentleNear = nearHead && mouse.speed >= 1 && mouse.speed <= 15 && (now - mouse.last) < 600;
        if (brain.petGlow > 0.5 || brain.food.length > 0 || gentleNear) {
          brain.boredom = Math.max(0, brain.boredom - 0.3);
          brain.trust = Math.min(1, brain.trust + 0.04);
          brain.setMood('игривое', 70000);
          brain.showBubble('❤️', 1600, now, true);
          this.finishWithOutcome([0, 0.65, 0, 0, 0.25], worldActions, now);
          this.cancel(brain);
          return;
        }

        const elapsed = now - (cur.startedAt || now);
        const sideSign = brain.head.x >= mouse.x ? 1 : -1;
        const distOffset = elapsed >= 7000 ? 95 * brain.S : 120 * brain.S;
        let px = mouse.x + sideSign * distOffset;
        if (px < 45 * brain.S || px > brain.W - 45 * brain.S) {
          px = mouse.x - sideSign * distOffset;
        }
        px = Math.min(brain.W - 45 * brain.S, Math.max(45 * brain.S, px));
        const py = Math.min(brain.H - 45 * brain.S, Math.max(45 * brain.S, mouse.y));
        brain.setActiveTarget(px, py, 500);
        brain.setLookTarget(mouse, 500);
        brain.spot = { x: px, y: py };

        if (elapsed >= 3000 && elapsed < 7000) {
          brain.waveAttention = true;
          if (!cur.wavedBubble) {
            cur.wavedBubble = true;
            brain.showBubble('👋', 2000, now);
          }
        } else if (elapsed >= 7000) {
          const nonLivingGift = list.find((o) => !o.alive && !o.held);
          if (nonLivingGift) {
            brain.waveAttention = false;
            cur.name = 'gift';
            cur.targetObj = nonLivingGift;
            cur.until = now + 5000;
            return;
          }
          brain.waveAttention = true;
          if (!cur.hintShown) {
            cur.hintShown = true;
            brain.showBubble(Math.random() < 0.5 ? '🫧' : '🍕?', 2000, now);
          }
        }
      } else if (cur.name === 'rest') {
        const home = brain.lair || brain.chooseLair(sensorSnapshot, inputAvoidZone);
        brain.setActiveTarget(home.x, home.y, 600);
        brain.spot = { x: home.x, y: home.y };
      }
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = PetActivities;
  }
  if (typeof window !== 'undefined') {
    window.PetActivities = PetActivities;
  }
})();
