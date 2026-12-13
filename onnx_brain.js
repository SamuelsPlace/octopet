// onnx_brain.js — Offscreen ONNX client with local heuristic fallback

class OnnxPetBrain {
  constructor() {
    this.lastAction = null;
    this.lastDecisionInfo = null;
  }

  async init() {
    // Session lives in Offscreen Document; no per-tab initialization needed
  }

  heuristicEvaluate(targets, brain, worldActions, reason = 'фолбэк') {
    let bestOverall = null;

    for (let i = 0; i < targets.length; i++) {
      const t = targets[i];
      const f = t.features || [];
      const isHot = f[13] > 0.5 || f[16] > 0.65;
      const isMedia = f[12] > 0.5;
      const isClickable = f[10] > 0.5;
      const isInput = f[14] > 0.5;
      const freshness = f[15] || 0;
      const scrollSpeed = f[17] || 0;

      let action = 'observe';
      let concept = t.archetype || 'mystery';
      let score = 0.2;

      if (isHot) {
        action = isMedia ? 'observe' : 'hide';
        score = 0.1;
      } else if (freshness > 0.5 || t.archetype === 'hot_crumb') {
        concept = 'hot_crumb';
        action = 'consume';
        score = 0.9 + brain.hunger;
      } else if (isMedia) {
        concept = 'screen';
        action = 'consume';
        score = 0.6 + (1 - brain.moisture);
      } else if (isClickable) {
        concept = t.archetype || 'nut';
        action = brain.boredom > 0.5 ? 'kick' : 'touch';
        score = 0.5 + brain.boredom * 0.5;
      } else if (isInput) {
        concept = 'burrow';
        action = 'hide';
        score = 0.3;
      } else if (scrollSpeed > 0.5) {
        action = 'prank';
        score = 0.6;
      }

      if (action === this.lastAction) score -= 0.15;
      score += worldActions?.getActionBias(action) ?? 0;

      t.concept = concept;
      t.confidence = 0.7;
      t.action = action;

      if (!bestOverall || score > bestOverall.score) {
        bestOverall = {
          score,
          target: t,
          action,
          concept,
          confidence: 0.7
        };
      }
    }

    if (bestOverall) {
      this.lastAction = bestOverall.action;
      this.lastDecisionInfo = {
        source: 'эвристика',
        reason,
        concept: bestOverall.concept,
        action: bestOverall.action,
        score: bestOverall.score
      };
    }
    return bestOverall;
  }

  async evaluateTargets(targets, brain, worldActions = null) {
    if (!targets || targets.length === 0) return null;

    const featuresList = targets.map((t) => t.features);
    const brainState = {
      hunger: brain.hunger,
      moisture: brain.moisture,
      boredom: brain.boredom,
      trust: brain.trust
    };
    const actionBiases = worldActions ? worldActions.actionBias : {};
    let fallbackReason = 'ошибка запроса';

    try {
      const response = await chrome.runtime.sendMessage({
        type: 'ONNX_EVALUATE',
        featuresList,
        brainState,
        actionBiases,
        lastAction: this.lastAction
      });

      if (response && response.ok && response.best && Array.isArray(response.perTarget)) {
        for (let i = 0; i < targets.length; i++) {
          const info = response.perTarget[i];
          if (info) {
            targets[i].concept = info.concept;
            targets[i].confidence = info.confidence;
            targets[i].action = info.action;
          }
        }
        const bestTarget = targets[response.best.index] || targets[0];
        this.lastAction = response.best.action;
        this.lastDecisionInfo = {
          source: 'ONNX',
          reason: '',
          concept: response.best.concept,
          action: response.best.action,
          score: response.best.score
        };
        return {
          score: response.best.score,
          target: bestTarget,
          action: response.best.action,
          concept: response.best.concept,
          confidence: response.best.confidence
        };
      }
      if (response && response.error) {
        fallbackReason = response.error;
      }
    } catch (err) {
      fallbackReason = (err && err.message) || 'ошибка соединения';
    }

    return this.heuristicEvaluate(targets, brain, worldActions, fallbackReason);
  }
}

window.OnnxPetBrain = OnnxPetBrain;
