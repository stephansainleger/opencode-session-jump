/**
 * Live-state vocabulary shared by the picker and its companion plugin.
 *
 * The live state of a session is published by the TUI part of the plugin
 * (``tui.js``) into the tmux pane options ``@oc_state`` / ``@oc_state_at``.
 * This module is the single owner of the raw values the plugin writes and of
 * the translation from the OpenCode 2 event stream, so both sides stay in
 * lockstep. It deliberately has no side effects and no imports, so the mapping
 * can be unit-tested with plain ``node``.
 */

export const STATE_WORKING = "working"
export const STATE_WAITING_PERMISSION = "waiting-permission"
export const STATE_WAITING_QUESTION = "waiting-question"
export const STATE_DONE = "done"
export const STATE_ERROR = "error"

/**
 * The state a session shows while it runs or rests, derived from its status.
 *
 * ``ctx.data.session.status()`` is the authority when no prompt is pending:
 * it already accounts for work started elsewhere, so a freshly attached TUI
 * shows the right glyph without waiting for an event.
 */
export const STATE_BY_STATUS = {
  running: STATE_WORKING,
  idle: STATE_DONE,
}

/**
 * Map a session status to its baseline state.
 *
 * @param {string|null|undefined} status - ``"running"``, ``"idle"`` or an
 *   unknown value from a newer OpenCode.
 * @returns {string} A ``STATE_*`` value, or ``""`` when the status is unknown.
 */
export const stateForStatus = (status) => STATE_BY_STATUS[status] ?? ""

// Events that mean "the session is blocked on the user".  While one is active,
// activity churn (which would map to ``working``) must not overwrite it:
// OpenCode emits step/text events right after ``permission.asked`` or
// ``form.created``, and those would otherwise flip the pane back to working.
const WAITING_STATES = {
  "permission.asked": STATE_WAITING_PERMISSION,
  "form.created": STATE_WAITING_QUESTION,
}

// Events that mean "the user answered / dismissed the prompt": the turn resumes.
// OpenCode 2 reports prompts through the form stream; permission replies keep
// their own event.
const CLEARING_EVENTS = new Set([
  "permission.replied",
  "form.replied",
  "form.cancelled",
])

// Terminal events win over any pending wait and clear it.  OpenCode 2 replaces
// the V1 ``session.error`` with ``session.execution.failed``.
const TERMINAL_STATES = {
  "session.idle": STATE_DONE,
  "session.execution.failed": STATE_ERROR,
}

// OpenCode 2 no longer emits ``message.*`` events.  Session activity is
// reported through execution, step, text, reasoning, tool, shell, compaction,
// inbox and retry events; any of them means the session is working.
const WORKING_EVENTS = new Set([
  "session.created",
  "session.execution.started",
  "session.execution.succeeded",
  "session.step.started",
  "session.step.streamed",
  "session.step.ended",
  "session.step.failed",
  "session.text.started",
  "session.text.delta",
  "session.text.ended",
  "session.reasoning.started",
  "session.reasoning.delta",
  "session.reasoning.ended",
  "session.tool.called",
  "session.tool.input.started",
  "session.tool.input.delta",
  "session.tool.input.ended",
  "session.tool.progress",
  "session.tool.success",
  "session.tool.failed",
  "session.shell.started",
  "session.shell.ended",
  "session.compaction.started",
  "session.compaction.delta",
  "session.compaction.ended",
  "session.compaction.failed",
  "session.inbox.delivered",
  "session.retry.scheduled",
  "permission.replied",
  "form.replied",
  "form.cancelled",
])

/**
 * Map a single OpenCode 2 event to the live state it implies.
 *
 * @param {{type?: string}} event - Raw OpenCode event object.
 * @returns {string|null} One of the ``STATE_*`` values, or null when the event
 *   carries no state transition.
 */
export const stateForEvent = (event) => {
  const type = event?.type
  if (Object.hasOwn(WAITING_STATES, type)) return WAITING_STATES[type]
  if (Object.hasOwn(TERMINAL_STATES, type)) return TERMINAL_STATES[type]
  if (WORKING_EVENTS.has(type)) return STATE_WORKING
  return null
}

/**
 * Compute the next state from the current wait lock and an event.
 *
 * @param {string|null} waiting - The active wait (a ``STATE_*`` value) or null.
 * @param {{type?: string}} event - Raw OpenCode event object.
 * @returns {{waiting: string|null, state: string|null}} The new wait lock and
 *   the state to publish (``null`` means "leave the pane unchanged").
 */
export const nextState = (waiting, event) => {
  const type = event?.type
  if (Object.hasOwn(WAITING_STATES, type)) {
    return { waiting: WAITING_STATES[type], state: WAITING_STATES[type] }
  }
  if (CLEARING_EVENTS.has(type)) {
    return { waiting: null, state: STATE_WORKING }
  }
  if (Object.hasOwn(TERMINAL_STATES, type)) {
    return { waiting: null, state: TERMINAL_STATES[type] }
  }
  if (waiting) {
    // Blocked on the user: ignore activity churn until it is answered.
    return { waiting, state: null }
  }
  return { waiting: null, state: stateForEvent(event) }
}
