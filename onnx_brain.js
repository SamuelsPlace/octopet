// onnx_brain.js — Offscreen ONNX v3 client + unified 14-action candidate scoring & k-NN memory

(function (root) {
  const ACTIONS = [
    'touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank',
    'hoard', 'roll', 'chase', 'gift', 'seek_attention', 'rest'
  ];

  function getRules() {
    if (typeof PetWorldRules !== 'undefined') return PetWorldRules;
    if (typeof require === 'function') return require('./world_rules.js');
    return null;
  }

  class OnnxPetBrain {
    constructor() {
      this.ACTIONS = ACTIONS;
      this.lastAction = null;
      this.lastRestAt = -Infinity;
      this.lastTwoActions = [];
      this.recentActionTimes = []; // { action, ts }
      this.recentDomTypes = []; // last 4 chosen domTypes/entityTypes
      this.targetCooldowns = new WeakMap();
      this.topCandidates = [];
      this.lastDecisionInfo = null;
    }

    markTargetCooldown(key, now = performance.now()) {
      if (key && typeof key === 'object') {
        this.targetCooldowns.set(key, now + 8000);
      }
    }

    async init() {
      // Session lives in Offscreen Document (models/pet_brain_v3.onnx)
    }

    computePhaseMatch(cand, phase, vocab) {
      if (!phase || !phase.target) return 0;
      if (phase.kind === 'archetype') {
        return cand.domType === phase.target ? 1 : 0;
      }
      if (phase.kind === 'word') {
        const txt = cand.labelText || (cand.target && cand.target.labelText) || '';
        if (!txt) return 0;
        if (vocab && typeof vocab.hasStem === 'function') {
          return vocab.hasStem(txt, phase.target) ? 1 : 0;
        }
        return txt.toLowerCase().includes(phase.target.toLowerCase()) ? 1 : 0;
      }
      return 0;
    }

    enrichCandidatesFeatures(candidates, brain, vocab) {
      if (!Array.isArray(candidates)) return;
      const temp = brain && brain.temperament ? brain.temperament : null;
      const phase = brain ? brain.phase : null;
      for (const cand of candidates) {
        if (!cand || !Array.isArray(cand.features) || cand.features.length < 50) continue;
        const txt = cand.labelText || '';
        const wordVal = (cand.traits && cand.traits.isInput) || !vocab || !txt ? 0 : vocab.getTextValence(txt);
        const phaseMatch = (cand.traits && cand.traits.isInput) ? 0 : this.computePhaseMatch(cand, phase, vocab);
        cand.features[26] = wordVal;
        cand.features[27] = phaseMatch;
        if (brain && brain.threat && Number.isFinite(brain.threat.danger)) {
          cand.features[30] = Math.max(cand.features[30] || 0, brain.threat.danger);
        }
        if (temp) {
          cand.features[47] = temp.klepto ?? 0.5;
          cand.features[48] = temp.mischief ?? 0.5;
          cand.features[49] = temp.caution ?? 0.5;
        }
      }
    }

    getLegalActions(cand, brain, extra = {}, now = performance.now()) {
      const entityType = cand.entityType || 'dom';
      const domType = cand.domType || 'generic';
      const f = cand.features || [];
      const mouse = extra.mouse;
      const inputAvoidZone = extra.inputAvoidZone;
      const cursorValid = !!(
        mouse &&
        mouse.x > -900 &&
        (!inputAvoidZone || Math.hypot(mouse.x - inputAvoidZone.cx, mouse.y - inputAvoidZone.cy) > 220)
      );

      if (entityType === 'lair') {
        const lairDist = cand.center && brain && brain.head
          ? Math.hypot(cand.center.x - brain.head.x, cand.center.y - brain.head.y)
          : 999;
        const nowWall = typeof performance !== 'undefined' ? performance.now() : Date.now();
        const isTiredOrSleepy = Boolean(
          (brain && brain.mood && brain.mood.name === 'ленивое') ||
          (brain && brain.wary > 0.5) ||
          (brain && nowWall < (brain.pantUntil || 0))
        );
        const restCooldownOk = (now - this.lastRestAt) >= 25000;
        const alreadyInLair = Boolean(brain && brain.lair && lairDist < 80 && !isTiredOrSleepy);
        if (restCooldownOk && !alreadyInLair) {
          return ['rest', 'observe'];
        }
        return ['observe'];
      }

      if (entityType === 'cursor') {
        const out = [];
        const cooldownOk = !extra.attentionCooldownUntil || now >= extra.attentionCooldownUntil;
        if (cursorValid && !inputAvoidZone && cooldownOk) {
          out.push('seek_attention');
        }
        out.push('observe');
        return out;
      }

      if (entityType === 'trophy') {
        const tr = cand.trophy;
        const inLair = f[22] > 0.5;
        const out = [];
        if (tr && !tr.alive) out.push('roll');
        if (tr && tr.alive) out.push('chase');
        if (!inLair) out.push('hoard');
        if (cursorValid && !inputAvoidZone) out.push('gift');
        if (out.length === 0) out.push('observe');
        else out.push('observe');
        return out;
      }

      // DOM element legality mask
      if (domType === 'input' || (cand.traits && cand.traits.isInput)) {
        return ['observe', 'hide'];
      }

      const out = ['touch', 'observe', 'hide', 'kick'];
      const isVideo = domType === 'video' || cand.mediaType === 'video';
      if (!isVideo && (brain.hunger ?? 0.4) >= 0.3) {
        out.push('consume');
      }
      if (!isVideo && cand.el) {
        out.push('drag', 'stack');
      }
      const scrollSpeed = f[28] ?? 0;
      if (scrollSpeed > 0.45) {
        out.push('prank');
      }
      // Under high danger or mimicry, disallow risky open actions (kick/drag/stack)
      const highDanger = (brain && brain.threat && brain.threat.danger > 0.65) || (brain && brain.state === 'мимикрия');
      if (highDanger) {
        return out.filter((a) => a === 'observe' || a === 'hide' || a === 'touch');
      }
      return out;
    }

    scoreCandidate(cand, brain, memoryBuffer, rules, now) {
      const features24 = cand.features24;
      const { adjusted, noveltyBonus } = rules
        ? rules.adjustOutcomeWithMemory(features24, cand.action, cand.predicted, memoryBuffer)
        : { adjusted: cand.predicted, noveltyBonus: 0 };

      let score = rules
        ? rules.scoreOutcome(adjusted, noveltyBonus, brain, cand.action === this.lastAction)
        : (adjusted[0] + adjusted[1] + adjusted[2] - 1.5 * adjusted[3] + 0.25 * adjusted[4]);

      const cooledDown = cand.cooldownKey && (this.targetCooldowns.get(cand.cooldownKey) || 0) > now;
      if (cooledDown) score -= 0.75;

      if (this.lastTwoActions.length >= 2 && this.lastTwoActions[0] === cand.action && this.lastTwoActions[1] === cand.action) {
        score -= 0.6;
      }
      if (cand.action === 'rest' && cand.target && cand.target.center && brain && brain.head) {
        const lairDist = Math.hypot(cand.target.center.x - brain.head.x, cand.target.center.y - brain.head.y);
        const isTiredOrSleepy = Boolean(
          (brain.mood && brain.mood.name === 'ленивое') ||
          brain.wary > 0.5 ||
          now < (brain.pantUntil || 0)
        );
        if (lairDist < 80 && !isTiredOrSleepy) {
          score -= 0.6;
        }
      }
      const recentSame = this.recentActionTimes.filter((r) => r.action === cand.action).length;
      score -= Math.min(0.65, recentSame * 0.12);

      // Anti-looping on same archetype/domType across consecutive turns
      const streakKey = cand.domType && cand.domType !== 'generic' ? cand.domType : cand.entityType;
      if (streakKey && this.recentDomTypes.length > 0) {
        let streak = 0;
        for (let i = this.recentDomTypes.length - 1; i >= 0; i--) {
          if (this.recentDomTypes[i] === streakKey) streak++;
          else break;
        }
        if (streak >= 3) score -= 0.45;
        else if (streak === 2) score -= 0.25;
      }

      // Disappointment penalty over last 30 similar records with the same action
      if (rules && Array.isArray(memoryBuffer) && memoryBuffer.length > 0 && features24) {
        let matchCount = 0;
        let sumActualPain = 0;
        let sumPredPain = 0;
        let sumActualReward = 0;
        let sumPredReward = 0;
        for (let i = memoryBuffer.length - 1; i >= 0 && matchCount < 30; i--) {
          const rec = memoryBuffer[i];
          if (!rec || rec.action !== cand.action || !Array.isArray(rec.predicted) || !Array.isArray(rec.actual)) continue;
          const recFeat = rec.features24 || rec.features17 || rec.features16;
          if (!recFeat || rules.featureDistance(features24, recFeat) >= 0.22) continue;
          matchCount++;
          sumActualPain += rec.actual[3] || 0;
          sumPredPain += rec.predicted[3] || 0;
          sumActualReward += (rec.actual[0] || 0) + (rec.actual[1] || 0);
          sumPredReward += (rec.predicted[0] || 0) + (rec.predicted[1] || 0);
        }
        if (matchCount > 0) {
          const avgPainExcess = (sumActualPain - sumPredPain) / matchCount;
          const avgRewardDeficit = (sumPredReward - sumActualReward) / matchCount;
          if (avgPainExcess > 0.15 || avgRewardDeficit > 0.25) {
            score -= Math.min(0.35, Math.max(avgPainExcess, avgRewardDeficit) * 0.6);
          }
        }
      }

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

    selectBestFromOutcomes(rawCandidates, perCandidateOutcomes, brain, memoryBuffer, source, reason, extra = {}) {
      const rules = getRules();
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      this.recentActionTimes = this.recentActionTimes.filter((r) => now - r.ts < 180000);

      const scored = [];
      let detectedSiteMood = extra.siteMood || 'general';

      for (let i = 0; i < rawCandidates.length; i++) {
        const t = rawCandidates[i];
        const info = perCandidateOutcomes[i];
        if (!t || !info) continue;

        const features24 = (t.features || []).slice(0, 24);
        const legalActions = this.getLegalActions(t, brain, extra, now);
        let bestCandScore = -Infinity;
        let bestCandAction = legalActions[0] || 'observe';

        for (const actionName of legalActions) {
          const aIdx = ACTIONS.indexOf(actionName);
          if (aIdx < 0) continue;
          const predicted5 = (info.outcomes14 && info.outcomes14[aIdx]) || [0, 0.15, 0, 0.02, 0.2];
          const cand = {
            entityType: t.entityType || 'dom',
            domType: t.domType || 'generic',
            target: t,
            cooldownKey: t.el || t.trophy || null,
            action: actionName,
            concept: info.concept || t.archetype || 'mystery',
            confidence: info.confidence ?? 0.7,
            predicted: predicted5,
            features24
          };
          cand.score = this.scoreCandidate(cand, brain, memoryBuffer, rules, now);
          scored.push(cand);

          if (cand.score > bestCandScore) {
            bestCandScore = cand.score;
            bestCandAction = actionName;
          }
        }

        if (t.entityType === 'dom' || !t.entityType) {
          t.concept = info.concept;
          t.confidence = info.confidence;
          t.action = bestCandAction;
        }
      }

      scored.sort((a, b) => b.score - a.score);
      this.topCandidates = scored.slice(0, 3).map((c) => {
        const label = c.entityType === 'dom'
          ? `${c.domType !== 'generic' ? c.domType : c.concept}${c.target?.el ? ` (${(c.target.el.tagName || '').toLowerCase()})` : ''}`
          : `${c.entityType}${c.domType && c.domType !== c.entityType ? ':' + c.domType : ''}`;
        return {
          concept: label,
          action: c.action,
          score: c.score
        };
      });

      const chosen = this.sampleSoftmax(scored);
      if (!chosen) return null;

      this.lastAction = chosen.action;
      if (chosen.action === 'rest') {
        this.lastRestAt = now;
      }
      this.lastTwoActions.push(chosen.action);
      if (this.lastTwoActions.length > 2) this.lastTwoActions.shift();
      this.recentActionTimes.push({ action: chosen.action, ts: now });

      const streakKey = chosen.domType && chosen.domType !== 'generic' ? chosen.domType : chosen.entityType;
      if (streakKey) {
        this.recentDomTypes.push(streakKey);
        if (this.recentDomTypes.length > 4) this.recentDomTypes.shift();
      }
      this.markTargetCooldown(chosen.cooldownKey, now);

      const tag = chosen.target && chosen.target.el ? (chosen.target.el.tagName || '').toLowerCase() : '';
      const displayConcept = chosen.entityType === 'dom'
        ? (tag ? `${chosen.concept} (${tag})` : chosen.concept)
        : chosen.entityType;

      this.lastDecisionInfo = {
        source,
        reason,
        siteMood: detectedSiteMood,
        mood: brain?.mood?.name || 'спокойное',
        phase: brain?.phase?.label || null,
        entityType: chosen.entityType,
        domType: chosen.domType,
        concept: displayConcept,
        action: chosen.action,
        score: chosen.score,
        top3: this.topCandidates
      };

      if (typeof petLog === 'function') {
        petLog('onnx', 'decision', {
          source,
          reason: reason || null,
          siteMood: detectedSiteMood,
          mood: this.lastDecisionInfo.mood,
          phase: this.lastDecisionInfo.phase,
          action: chosen.action,
          target: chosen.entityType === 'dom' ? `${chosen.domType}${tag ? '(' + tag + ')' : ''}` : chosen.entityType,
          score: Number((chosen.score || 0).toFixed(3)),
          top3: this.topCandidates.map((c) => `${c.concept} -> ${c.action}: ${Number(c.score || 0).toFixed(2)}`)
        }, { throttleMs: 600 });
      }

      return {
        kind: chosen.entityType,
        entityType: chosen.entityType,
        domType: chosen.domType,
        score: chosen.score,
        target: chosen.target,
        action: chosen.action,
        concept: chosen.concept,
        confidence: chosen.confidence,
        predicted: chosen.predicted,
        features24: chosen.features24
      };
    }

    heuristicOutcomesForCandidate(t) {
      const f = t.features || [];
      const entityType = t.entityType || 'dom';
      const domType = t.domType || 'generic';
      const isPlaying = f[19] > 0.5;
      const isInput = domType === 'input' || (t.traits && t.traits.isInput);

      // Baseline [nourish, play, build, pain, curiosity] for 14 actions when ONNX is offline
      return ACTIONS.map((act) => {
        if (entityType === 'lair') {
          if (act === 'rest') return [0.0, 0.05, 0.1, 0.0, 0.08];
          return [0.0, 0.05, 0.0, 0.0, 0.1];
        }
        if (entityType === 'cursor') {
          if (act === 'seek_attention') return [0.0, 0.35, 0.0, 0.04, 0.25];
          return [0.0, 0.12, 0.0, 0.01, 0.2];
        }
        if (entityType === 'trophy') {
          if (act === 'roll' || act === 'chase') return [0.0, 0.42, 0.0, 0.02, 0.25];
          if (act === 'gift') return [0.0, 0.32, 0.0, 0.04, 0.22];
          if (act === 'hoard') return [0.0, 0.12, 0.38, 0.02, 0.2];
          return [0.0, 0.1, 0.0, 0.01, 0.2];
        }

        if (act === 'touch') return [0.0, domType === 'button' ? 0.36 : 0.26, 0.0, isPlaying ? 0.25 : 0.05, 0.3];
        if (act === 'consume') return [domType === 'icon' || domType === 'image' ? 0.4 : 0.25, 0.0, 0.0, isPlaying ? 0.35 : 0.08, 0.22];
        if (act === 'kick') return [0.0, domType === 'button' || domType === 'icon' ? 0.36 : 0.22, 0.0, isPlaying ? 0.2 : 0.07, 0.22];
        if (act === 'drag') return [0.0, 0.0, isInput || isPlaying ? 0.0 : 0.35, 0.06, 0.24];
        if (act === 'stack') return [0.0, 0.0, isInput || isPlaying ? 0.0 : 0.32, 0.06, 0.2];
        if (act === 'observe') return [0.0, 0.18, 0.0, 0.01, domType === 'video' || domType === 'heading' ? 0.36 : 0.26];
        if (act === 'hide') return [0.0, 0.0, domType === 'modal' ? 0.22 : 0.1, 0.0, 0.05];
        if (act === 'prank') return [0.0, 0.28, 0.0, 0.05, 0.2];
        return [0.0, 0.1, 0.0, 0.02, 0.15];
      });
    }

    heuristicEvaluateCandidates(candidates, brain, worldActions = null, reason = 'фолбэк', extra = {}) {
      const safe = Array.isArray(candidates) ? candidates : [];
      this.enrichCandidatesFeatures(safe, brain, extra.vocab || (worldActions && worldActions.vocab));
      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];
      const perCandidateOutcomes = safe.map((t) => ({
        concept: t.archetype || t.domType || 'mystery',
        confidence: 0.72,
        outcomes14: this.heuristicOutcomesForCandidate(t)
      }));
      return this.selectBestFromOutcomes(
        safe,
        perCandidateOutcomes,
        brain,
        memoryBuffer,
        'эвристика',
        reason,
        extra
      );
    }

    async evaluateCandidates(candidates, brain, worldActions = null, extra = {}) {
      const safe = Array.isArray(candidates) ? candidates : [];
      this.enrichCandidatesFeatures(safe, brain, extra.vocab || (worldActions && worldActions.vocab));
      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];

      if (safe.length === 0) {
        return this.selectBestFromOutcomes([], [], brain, memoryBuffer, 'ONNX v3', 'нет кандидатов', extra);
      }

      const featuresList = safe.map((t) => t.features);
      let fallbackReason = 'ошибка запроса';

      try {
        if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.sendMessage) {
          const response = await chrome.runtime.sendMessage({
            type: 'ONNX_EVALUATE',
            featuresList
          });

          if (response && response.ok && Array.isArray(response.perCandidate)) {
            return this.selectBestFromOutcomes(
              safe,
              response.perCandidate,
              brain,
              memoryBuffer,
              'ONNX v3',
              '',
              extra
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

      return this.heuristicEvaluateCandidates(safe, brain, worldActions, fallbackReason, extra);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = OnnxPetBrain;
  }
  root.OnnxPetBrain = OnnxPetBrain;
})(typeof globalThis !== 'undefined' ? globalThis : window);
