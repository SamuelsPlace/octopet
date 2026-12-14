// onnx_brain.js — Offscreen ONNX client + unified 13-action candidate scoring & k-NN memory

(function (root) {
  const ACTIONS = ['touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank'];
  const NEUTRAL_ACTIVITY_OUTCOME = [0, 0.2, 0, 0.02, 0.3];
  const REST_FEATURES17 = new Array(17).fill(0);

  function getRules() {
    if (typeof PetWorldRules !== 'undefined') return PetWorldRules;
    if (typeof require === 'function') return require('./world_rules.js');
    return null;
  }

  class OnnxPetBrain {
    constructor() {
      this.lastAction = null;
      this.lastTwoActions = [];
      this.recentActionTimes = []; // { action, ts }
      this.targetCooldowns = new WeakMap();
      this.topCandidates = [];
      this.lastDecisionInfo = null;
    }

    markTargetCooldown(el, now = performance.now()) {
      if (el && typeof el === 'object') {
        this.targetCooldowns.set(el, now + 8000);
      }
    }

    async init() {
      // Session lives in Offscreen Document
    }

    buildTrophyFeatures17(o) {
      if (Array.isArray(o.features17) && o.features17.length >= 17) {
        return o.features17.slice(0, 17);
      }
      return [
        0.04, 0.04, 0.02, 0.5, o.archetype === 'bubble' ? 0.9 : 0.4,
        0.3, 0.5, 0.5, 0.5, 0.2,
        1, 0, 0, 0, 0, 0, 0
      ];
    }

    scoreCandidate(cand, brain, memoryBuffer, rules, now) {
      const { adjusted, noveltyBonus } = rules
        ? rules.adjustOutcomeWithMemory(cand.features17, cand.action, cand.predicted, memoryBuffer)
        : { adjusted: cand.predicted, noveltyBonus: 0 };

      let score = rules
        ? rules.scoreOutcome(adjusted, noveltyBonus, brain, cand.action === this.lastAction)
        : (adjusted[0] + adjusted[1] + adjusted[2] - 1.5 * adjusted[3] + 0.25 * adjusted[4]);

      const cooledDown = cand.cooldownKey && (this.targetCooldowns.get(cand.cooldownKey) || 0) > now;
      if (cooledDown) score -= 0.75;

      if (this.lastTwoActions.length >= 2 && this.lastTwoActions[0] === cand.action && this.lastTwoActions[1] === cand.action) {
        score -= 0.6;
      }
      const recentSame = this.recentActionTimes.filter((r) => r.action === cand.action).length;
      score -= Math.min(0.35, recentSame * 0.03);
      return score;
    }

    sampleSoftmax(candidates) {
      if (!candidates || candidates.length === 0) return null;
      const maxScore = candidates[0].score;
      let sum = 0;
      const weights = new Array(candidates.length);
      for (let i = 0; i < candidates.length; i++) {
        const w = Math.exp(Math.max(-20, Math.min(20, (candidates[i].score - maxScore) * 4)));
        weights[i] = w;
        sum += w;
      }
      let r = Math.random() * sum;
      for (let i = 0; i < candidates.length; i++) {
        r -= weights[i];
        if (r <= 0) return candidates[i];
      }
      return candidates[0];
    }

    selectBestFromOutcomes(targets, perTargetOutcomes, brain, memoryBuffer, source, reason, extra = {}) {
      const rules = getRules();
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.recentActionTimes = this.recentActionTimes.filter((r) => now - r.ts < 600000);

      const candidates = [];

      // 1. DOM targets with 8 ONNX actions
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const info = perTargetOutcomes[i];
        if (!info) continue;

        const features17 = (t.features || []).slice(0, 17);
        const fFull = t.features || [];
        let bestDomScore = -Infinity;
        let bestDomAction = 'observe';

        for (let a = 0; a < ACTIONS.length; a++) {
          const actionName = ACTIONS[a];
          if (actionName === 'consume' && (brain.hunger ?? 0.4) < 0.3) continue;
          if (t.mediaType === 'video' && (actionName === 'drag' || actionName === 'stack' || actionName === 'consume')) continue;
          if ((actionName === 'drag' || actionName === 'stack') && (fFull[14] > 0.5 || !t.el)) continue;
          if (actionName === 'prank' && !(fFull[17] > 0.45)) continue;

          const predicted5 = info.outcomes8[a] || [0, 0, 0, 0, 0];
          const cand = {
            kind: 'dom',
            target: t,
            cooldownKey: t.el,
            action: actionName,
            concept: info.concept,
            confidence: info.confidence,
            predicted: predicted5,
            features17
          };
          cand.score = this.scoreCandidate(cand, brain, memoryBuffer, rules, now);
          candidates.push(cand);

          if (cand.score > bestDomScore) {
            bestDomScore = cand.score;
            bestDomAction = actionName;
          }
        }

        t.concept = info.concept;
        t.confidence = info.confidence;
        t.action = bestDomAction;
      }

      // 2. Trophy targets with roll, chase, gift, look
      const trophies = Array.isArray(extra.trophies) ? extra.trophies : [];
      const mouse = extra.mouse;
      const inputAvoidZone = extra.inputAvoidZone;
      const cursorValid = mouse && mouse.x > -900 &&
        (!inputAvoidZone || Math.hypot(mouse.x - inputAvoidZone.cx, mouse.y - inputAvoidZone.cy) > 220);

      for (const o of trophies) {
        if (!o || o.held) continue;
        const f17 = this.buildTrophyFeatures17(o);
        const trophyTarget = {
          el: null,
          trophy: o,
          center: { x: o.x, y: o.y },
          rect: { left: o.x - o.w / 2, top: o.y - o.h / 2, width: o.w, height: o.h },
          archetype: o.archetype || 'nut',
          features: f17
        };

        const trophyActions = [];
        if (!o.alive) trophyActions.push('roll');
        if (o.alive) trophyActions.push('chase');
        if (cursorValid && !inputAvoidZone) trophyActions.push('gift');
        trophyActions.push('look');

        for (const actionName of trophyActions) {
          const cand = {
            kind: 'trophy',
            target: trophyTarget,
            cooldownKey: o,
            action: actionName,
            concept: o.archetype || 'nut',
            confidence: 1,
            predicted: NEUTRAL_ACTIVITY_OUTCOME,
            features17: f17
          };
          cand.score = this.scoreCandidate(cand, brain, memoryBuffer, rules, now);
          candidates.push(cand);
        }
      }

      // 3. 'rest' without target
      const restCand = {
        kind: 'rest',
        target: null,
        cooldownKey: null,
        action: 'rest',
        concept: 'rest',
        confidence: 1,
        predicted: NEUTRAL_ACTIVITY_OUTCOME,
        features17: REST_FEATURES17
      };
      restCand.score = this.scoreCandidate(restCand, brain, memoryBuffer, rules, now);
      candidates.push(restCand);

      candidates.sort((a, b) => b.score - a.score);
      this.topCandidates = candidates.slice(0, 3).map((c) => {
        const tag = c.target && c.target.el ? (c.target.el.tagName || '').toLowerCase() : '';
        return {
          concept: tag ? `${c.concept} (${tag})` : c.concept,
          action: c.action,
          score: c.score
        };
      });

      const chosen = this.sampleSoftmax(candidates);
      if (!chosen) return null;

      this.lastAction = chosen.action;
      this.lastTwoActions.push(chosen.action);
      if (this.lastTwoActions.length > 2) this.lastTwoActions.shift();
      this.recentActionTimes.push({ action: chosen.action, ts: now });
      this.markTargetCooldown(chosen.cooldownKey, now);

      const tag = chosen.target && chosen.target.el ? (chosen.target.el.tagName || '').toLowerCase() : '';
      this.lastDecisionInfo = {
        source,
        reason,
        concept: tag ? `${chosen.concept} (${tag})` : chosen.concept,
        action: chosen.action,
        score: chosen.score,
        top3: this.topCandidates
      };

      return {
        kind: chosen.kind,
        score: chosen.score,
        target: chosen.target,
        action: chosen.action,
        concept: chosen.concept,
        confidence: chosen.confidence,
        predicted: chosen.predicted,
        features17: chosen.features17
      };
    }

    heuristicOutcomesForTarget(t) {
      const f = t.features || [];
      const isMedia = f[12] > 0.5;
      const isInput = f[14] > 0.5;

      // Neutral baseline [nourish, play, build, pain, curiosity] so memory & learning drive behavior
      return ACTIONS.map((act) => {
        if (act === 'touch') return [0.0, 0.3, 0.0, 0.05, 0.3];
        if (act === 'consume') return [isMedia ? 0.35 : 0.25, 0.0, 0.0, 0.08, 0.25];
        if (act === 'kick') return [0.0, 0.3, 0.0, 0.08, 0.25];
        if (act === 'drag') return [0.0, 0.0, isInput ? 0.0 : 0.3, 0.08, 0.25];
        if (act === 'stack') return [0.0, 0.0, isInput ? 0.0 : 0.28, 0.08, 0.2];
        if (act === 'observe') return [0.0, 0.2, 0.0, 0.02, 0.3];
        if (act === 'hide') return [0.0, 0.0, 0.1, 0.0, 0.05];
        if (act === 'prank') return [0.0, 0.25, 0.0, 0.05, 0.2];
        return [0, 0, 0, 0, 0];
      });
    }

    heuristicEvaluate(targets, brain, worldActions = null, reason = 'фолбэк', extra = {}) {
      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];
      const trophies = worldActions ? worldActions.trophies : [];
      const perTargetOutcomes = targets.map((t) => ({
        concept: t.archetype || 'mystery',
        confidence: 0.7,
        outcomes8: this.heuristicOutcomesForTarget(t)
      }));
      return this.selectBestFromOutcomes(
        targets,
        perTargetOutcomes,
        brain,
        memoryBuffer,
        'эвристика',
        reason,
        { ...extra, trophies }
      );
    }

    async evaluateTargets(targets, brain, worldActions = null, extra = {}) {
      const safeTargets = Array.isArray(targets) ? targets : [];
      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];
      const trophies = worldActions ? worldActions.trophies : [];

      if (safeTargets.length === 0) {
        return this.selectBestFromOutcomes(
          [],
          [],
          brain,
          memoryBuffer,
          'ONNX',
          '',
          { ...extra, trophies }
        );
      }

      const featuresList = safeTargets.map((t) => t.features);
      const brainState = {
        hunger: brain.hunger,
        moisture: brain.moisture,
        boredom: brain.boredom,
        trust: brain.trust,
        wary: brain.wary || 0
      };
      let fallbackReason = 'ошибка запроса';

      try {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          const response = await chrome.runtime.sendMessage({
            type: 'ONNX_EVALUATE',
            featuresList,
            brainState,
            lastAction: this.lastAction
          });

          if (response && response.ok && Array.isArray(response.perTarget)) {
            return this.selectBestFromOutcomes(
              safeTargets,
              response.perTarget,
              brain,
              memoryBuffer,
              'ONNX',
              '',
              { ...extra, trophies }
            );
          }
          if (response && response.error) {
            fallbackReason = response.error;
          }
        } else {
          fallbackReason = 'no chrome runtime';
        }
      } catch (err) {
        fallbackReason = (err && err.message) || 'ошибка соединения';
      }

      return this.heuristicEvaluate(safeTargets, brain, worldActions, fallbackReason, extra);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = OnnxPetBrain;
  }
  root.OnnxPetBrain = OnnxPetBrain;
})(typeof globalThis !== 'undefined' ? globalThis : window);
