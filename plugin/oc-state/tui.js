/**
 * TUI part of the ``oc-state`` plugin: publish the live session state of the
 * pane's OpenCode TUI as tmux pane options.
 *
 * This part must run inside the TUI process. OpenCode 2 runs every session in
 * a shared server, so a server part inherits the environment of whatever pane
 * that daemon was started in and would write every session onto a single
 * foreign pane. The TUI, by contrast, owns ``$TMUX_PANE`` and knows which
 * session it displays through ``ui.router.current()``.
 *
 * The plugin writes ``@oc_session_id`` / ``@oc_state`` / ``@oc_state_at`` for
 * the displayed session only, and clears them when the TUI leaves the session
 * view. ``@oc_state_at`` is epoch milliseconds, matching the store timestamps
 * ``ocjump`` already manipulates.
 */

import { spawn } from "node:child_process"

import {
  STATE_ERROR,
  STATE_WORKING,
  nextState,
  stateForStatus,
} from "./state.js"

const STATE_OPTION = "@oc_state"
const SESSION_OPTION = "@oc_session_id"
const STATE_AT_OPTION = "@oc_state_at"

// OpenCode's API has no route-change event: poll the current route so a TUI
// that switches sessions republishes within a second. Reads are cheap and the
// options are only written when the (session, state) pair actually changes.
const ROUTE_POLL_MS = 1000

const ERROR_EVENT = "session.execution.failed"

const TMUX_PANE = process.env.TMUX_PANE

/**
 * Run one ``tmux set-option`` without blocking the TUI.
 *
 * @param {string[]} argv - Arguments that follow the ``tmux`` executable.
 */
const tmux = (argv) => {
  try {
    const child = spawn("tmux", argv, { stdio: "ignore" })
    child.on("error", () => {})
  } catch {
    // tmux unavailable: state publication is best-effort only.
  }
}

/**
 * Write one pane option, ignoring failures outside tmux.
 *
 * @param {string} name - Pane option name, such as ``@oc_state``.
 * @param {string|number|null|undefined} value - Value to publish; empty values
 *   are skipped so a missing session id never clears an existing option.
 */
const setOption = (name, value) => {
  if (!TMUX_PANE || value === undefined || value === null || value === "") return
  tmux(["set-option", "-p", "-t", TMUX_PANE, name, String(value)])
}

/**
 * Remove one pane option, so a stale value can never outlive its session.
 *
 * @param {string} name - Pane option name, such as ``@oc_state``.
 */
const unsetOption = (name) => {
  if (!TMUX_PANE) return
  tmux(["set-option", "-p", "-u", "-t", TMUX_PANE, name])
}

/**
 * Extract the session id from an OpenCode 2 event payload.
 *
 * @param {object} event - Raw event whose payload lives under ``data``; session
 *   prompts carry it on the form object instead.
 * @returns {string|null} The session id, or null when the event carries none.
 */
const sessionIdOf = (event) =>
  event?.data?.sessionID || event?.data?.form?.sessionID || null

/**
 * OpenCode 2 TUI plugin entry point.
 *
 * Publishes the state of the session this TUI displays: the initial value comes
 * from the session status, then the event stream refines it (waiting prompts,
 * errors). Events belonging to other sessions are ignored, so several TUIs
 * attached to the same server never fight over one pane.
 *
 * @param {object} ctx - TUI plugin context; ``ctx.ui.router`` and
 *   ``ctx.data`` are used.
 * @returns {(() => void)|undefined} Cleanup for the timer and subscription.
 */
export const OcStateTuiPlugin = (ctx) => {
  if (!TMUX_PANE) return undefined

  let sessionID = null
  let waiting = null
  let failed = false
  let publishedSession = null
  let publishedState = null

  /** Return the session the TUI is currently showing, if any. */
  const displayed = () => {
    try {
      const route = ctx?.ui?.router?.current?.()
      return route?.type === "session" ? route.sessionID : null
    } catch {
      return null
    }
  }

  /** Return the state implied by the session status, or ``""`` if unknown. */
  const baseline = () => {
    try {
      return stateForStatus(ctx?.data?.session?.status?.(sessionID))
    } catch {
      return ""
    }
  }

  /**
   * Publish a (session, state) pair, writing only real changes.
   *
   * @param {string|null} shown - Session displayed by this pane, or null.
   * @param {string} state - State to publish; ``""`` clears the state options.
   */
  const publish = (shown, state) => {
    if (!shown) {
      if (publishedSession === null) return
      unsetOption(SESSION_OPTION)
      unsetOption(STATE_OPTION)
      unsetOption(STATE_AT_OPTION)
      publishedSession = null
      publishedState = null
      return
    }
    if (shown === publishedSession && state === publishedState) return
    setOption(SESSION_OPTION, shown)
    if (state) {
      setOption(STATE_OPTION, state)
      setOption(STATE_AT_OPTION, Date.now())
    } else {
      unsetOption(STATE_OPTION)
      unsetOption(STATE_AT_OPTION)
    }
    publishedSession = shown
    publishedState = state
  }

  /**
   * Reconcile the pane options with the displayed session and one event.
   *
   * @param {object} [event] - OpenCode event that triggered the refresh.
   */
  const sync = (event) => {
    const shown = displayed()
    if (shown !== sessionID) {
      sessionID = shown
      waiting = null
      failed = false
    }
    if (!sessionID) {
      publish(null, "")
      return
    }
    if (event && sessionIdOf(event) === sessionID) {
      const decision = nextState(waiting, event)
      waiting = decision.waiting
      if (event.type === ERROR_EVENT) failed = true
      else if (decision.state === STATE_WORKING) failed = false
      const state =
        (failed ? STATE_ERROR : decision.state) ?? waiting ?? baseline()
      publish(sessionID, state)
      return
    }
    publish(sessionID, failed ? STATE_ERROR : (waiting ?? baseline()))
  }

  sync()
  const unsubscribe = ctx?.data?.listen?.(({ details }) => sync(details)) ?? (() => {})
  const timer = setInterval(() => sync(), ROUTE_POLL_MS)

  return () => {
    clearInterval(timer)
    unsubscribe()
  }
}

// OpenCode 2 TUI plugin definition: the loader reads only this default record
// and requires an `id` plus a `setup` function.
const plugin = {
  id: "oc-state.tui",
  setup: OcStateTuiPlugin,
}

export default plugin
