/** A reply that leaves less than this share of the context window free filled it. */
const FULL_WINDOW_SHARE = 0.97;
/** History can only have been left out of a prompt that was estimated at this share of the window or more. */
const DROPPED_HISTORY_MIN_SHARE = 0.9;
/** The provider counted less than this share of the estimated prompt, so it did not read all of it. */
const DROPPED_HISTORY_REPORTED_SHARE = 0.75;

export type ContextLimitFlags = {
  /** The reply stopped at a token limit instead of where the model meant to end it. */
  truncated?: true;
  /**
   * The context window was full: it is what cut the reply off, or the provider left older messages
   * out of the prompt to make it fit.
   */
  context_full?: true;
};

/**
 * Works out whether a turn ran into the model's limits, so the chat can tell the user why a reply
 * stopped short or forgot earlier messages. Stored on the chat's metrics.
 *
 * A local server (LM Studio, Ollama, ...) with a full context window does not fail the request. It
 * stops the reply when the window runs out, and on the next message quietly drops older messages
 * from the prompt. The second case shows up only in the usage it reports: far fewer prompt tokens
 * than were sent.
 */
export function contextLimitFlags({
  hitTokenLimit,
  contextWindow,
  contextTokens,
  estimatedPromptTokens = 0,
  reportedPromptTokens = 0,
}: {
  /** The provider said the last completion stopped at a token limit (`finish_reason: "length"`) */
  hitTokenLimit: boolean;
  /** Context window of the model, when known */
  contextWindow: number | null;
  /** Prompt plus reply of the turn's last completion */
  contextTokens: number;
  /** Local token estimate of the first prompt that was sent, tool definitions included */
  estimatedPromptTokens?: number;
  /** Prompt tokens the provider reported for that prompt. 0 when it reported none. */
  reportedPromptTokens?: number;
}): ContextLimitFlags {
  const windowKnown = typeof contextWindow === 'number' && contextWindow > 0;
  const filledWindow = windowKnown && contextTokens >= contextWindow * FULL_WINDOW_SHARE;
  // Some servers end a reply that ran out of window with a normal finish reason.
  const truncated = hitTokenLimit || (windowKnown && contextTokens >= contextWindow);
  const droppedHistory =
    windowKnown &&
    reportedPromptTokens > 0 &&
    estimatedPromptTokens >= contextWindow * DROPPED_HISTORY_MIN_SHARE &&
    reportedPromptTokens < estimatedPromptTokens * DROPPED_HISTORY_REPORTED_SHARE;

  return {
    ...(truncated ? { truncated: true as const } : {}),
    ...((truncated && filledWindow) || droppedHistory ? { context_full: true as const } : {}),
  };
}
