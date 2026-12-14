// onnx_brain.js — Offscreen ONNX client + shared k-NN memory & heuristic evaluator

(function (root) {
  const ACTIONS = ['touch', 'consume', 'kick', 'drag', 'stack', 'observe', 'hide', 'prank'];

  function getRules() {
    if (typeof PetWorldRules !== 'undefined') return PetWorldRules;
    if (typeof require === 'function') return require('./world_rules.js');
    return null;
  }

  class OnnxPetBrain {
    constructor() {
      this.lastAction = null;
      this.lastDecisionInfo = null;
    }

    async init() {
      // Session lives in Offscreen Document
    }

    selectBestFromOutcomes(targets, perTargetOutcomes, brain, memoryBuffer, source, reason) {
      const rules = getRules();
      let bestOverall = null;

      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        const info = perTargetOutcomes[i];
        if (!info) continue;

        const features17 = (t.features || []).slice(0, 17);
        let bestTargetScore = -Infinity;
        let bestTargetAction = 'observe';
        let bestPredicted = [0, 0, 0, 0, 0];

        for (let a = 0; a < ACTIONS.length; a++) {
          const actionName = ACTIONS[a];
          if (actionName === 'consume' && (brain.hunger ?? 0.4) < 0.3) continue;
          const predicted5 = info.outcomes8[a] || [0, 0, 0, 0, 0];
          const { adjusted, noveltyBonus } = rules
            ? rules.adjustOutcomeWithMemory(features17, actionName, predicted5, memoryBuffer)
            : { adjusted: predicted5, noveltyBonus: 0 };

          const score = rules
            ? rules.scoreOutcome(adjusted, noveltyBonus, brain, actionName === this.lastAction)
            : (adjusted[0] + adjusted[1] + adjusted[2] - 1.5 * adjusted[3] + 0.25 * adjusted[4]);

          if (score > bestTargetScore) {
            bestTargetScore = score;
            bestTargetAction = actionName;
            bestPredicted = predicted5;
          }
        }

        t.concept = info.concept;
        t.confidence = info.confidence;
        t.action = bestTargetAction;

        if (!bestOverall || bestTargetScore > bestOverall.score) {
          bestOverall = {
            score: bestTargetScore,
            target: t,
            action: bestTargetAction,
            concept: info.concept,
            confidence: info.confidence,
            predicted: bestPredicted
          };
        }
      }

      if (bestOverall) {
        this.lastAction = bestOverall.action;
        this.lastDecisionInfo = {
          source,
          reason,
          concept: bestOverall.concept,
          action: bestOverall.action,
          score: bestOverall.score
        };
      }
      return bestOverall;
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

    heuristicEvaluate(targets, brain, worldActions = null, reason = 'фолбэк') {
      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];
      const perTargetOutcomes = targets.map((t) => ({
        concept: t.archetype || 'mystery',
        confidence: 0.7,
        outcomes8: this.heuristicOutcomesForTarget(t)
      }));
      return this.selectBestFromOutcomes(targets, perTargetOutcomes, brain, memoryBuffer, 'эвристика', reason);
    }

    async evaluateTargets(targets, brain, worldActions = null) {
      if (!targets || targets.length === 0) return null;

      const memoryBuffer = worldActions ? worldActions.experienceBuffer : [];
      const featuresList = targets.map((t) => t.features);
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
            return this.selectBestFromOutcomes(targets, response.perTarget, brain, memoryBuffer, 'ONNX', '');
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

      return this.heuristicEvaluate(targets, brain, worldActions, fallbackReason);
    }
  }

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = OnnxPetBrain;
  }
  root.OnnxPetBrain = OnnxPetBrain;
})(typeof globalThis !== 'undefined' ? globalThis : window);
