import { effectiveQualityLevel } from './costEngine.js';
import type { LineResult, TaskType } from './types.js';

/**
 * One-sentence recommendation reasons for the results page (Day 3).
 *
 * Deterministic template text built only from the LineResult the engine
 * already computed plus the line's task type. No LLM is involved, so the
 * same numbers always produce the same sentence and the wording can be
 * unit-tested (see recommendationText.test.ts).
 */

/** Visitor-facing label for each task type (matches the workload form). */
export const TASK_LABELS: Record<TaskType, string> = {
  chat: 'Chat',
  'classification-extraction': 'Classification / extraction',
  summarisation: 'Summarisation',
  'code-generation': 'Code generation',
  'rag-qa': 'RAG / Q&A',
  agentic: 'Agentic / multi-step',
};

/** Format a percentage: whole numbers at 10%+, one decimal below that. */
function formatPct(pct: number): string {
  if (!Number.isFinite(pct) || pct <= 0) return '0';
  if (pct >= 10) return String(Math.round(pct));
  const oneDecimal = Math.round(pct * 10) / 10;
  return Number.isInteger(oneDecimal) ? String(oneDecimal) : oneDecimal.toFixed(1);
}

/**
 * Build the one-sentence reason shown under a line's headline numbers.
 *
 * Branches, in order:
 * - unpriceable line (unknown model): ask the visitor to fix the line;
 * - zero-volume line: ask for volume/token sizes;
 * - already on the cheapest qualifying model: say so honestly, and credit
 *   the other levers if they still save money;
 * - cheaper qualifying model exists: name it, the quality tier it meets,
 *   the task type, and how much lower its token cost is;
 * - qualifying model costs more (e.g. "must stay frontier" from a cheap
 *   model): say the move is for the quality bar, not for price.
 */
export function buildRecommendationReason(result: LineResult, taskType: TaskType): string {
  const taskLabel = TASK_LABELS[taskType];

  if (result.error || !result.currentModel) {
    return 'This line could not be priced — check the model selection and try again.';
  }

  const currentName = result.currentModel.displayName;

  if (result.currentCost <= 0) {
    return 'Add request volume and token sizes to see a recommendation for this line.';
  }

  const downgrade = result.downgradeModel;
  if (!downgrade) {
    return `No qualifying alternative was found for ${currentName} on ${taskLabel} work at the quality level requested.`;
  }

  if (downgrade.modelId === result.currentModel.modelId) {
    if (result.monthlySaving > 0) {
      const savingPct = formatPct((result.monthlySaving / result.currentCost) * 100);
      return `Staying on ${currentName} is already the cheapest qualifying choice for ${taskLabel} work, and caching, batch pricing, routing and committed capacity still save ${savingPct}% of this line's cost.`;
    }
    return `Staying on ${currentName} is already the cheapest qualifying choice for ${taskLabel} work, with no further modelled saving on this line.`;
  }

  const qualityTier = effectiveQualityLevel(downgrade, taskType);

  if (result.savings.downgrade > 0) {
    const lowerPct = formatPct((result.savings.downgrade / result.currentCost) * 100);
    return `Switching from ${currentName} to ${downgrade.displayName} meets the ${qualityTier}-tier quality bar for ${taskLabel} work at ${lowerPct}% lower token cost.`;
  }

  return `Moving from ${currentName} to ${downgrade.displayName} meets the ${qualityTier}-tier quality bar for ${taskLabel} work that this line asks for, even though it costs more before the other savings levers.`;
}
