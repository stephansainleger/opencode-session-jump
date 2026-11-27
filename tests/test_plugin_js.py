"""Integration tests for the companion OpenCode plugin (plugin/oc-state/).

The pure event→state mapping is checked directly against ``state.js``, and the
TUI part's tmux-writing path is verified by running it with a stub plugin
context and a fake ``tmux`` shim that logs argv, so no real tmux server or
OpenCode instance is required.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import unittest
from pathlib import Path

PLUGIN_DIR = Path(__file__).resolve().parent.parent / "plugin" / "oc-state"
STATE = (PLUGIN_DIR / "state.js").as_uri()
SERVER = (PLUGIN_DIR / "index.js").as_uri()
TUI = (PLUGIN_DIR / "tui.js").as_uri()

MAPPING_PROBE = f"""
import {{ stateForEvent, stateForStatus }} from "{STATE}"
import server from "{SERVER}"
import tui from "{TUI}"
const got = {{
  created: stateForEvent({{ type: "session.created" }}),
  activity: stateForEvent({{ type: "session.text.delta" }}),
  permission: stateForEvent({{ type: "permission.asked" }}),
  permissionReplied: stateForEvent({{ type: "permission.replied" }}),
  question: stateForEvent({{ type: "form.created" }}),
  questionReplied: stateForEvent({{ type: "form.replied" }}),
  questionCancelled: stateForEvent({{ type: "form.cancelled" }}),
  idle: stateForEvent({{ type: "session.idle" }}),
  error: stateForEvent({{ type: "session.execution.failed" }}),
  ignored: stateForEvent({{ type: "session.renamed" }}),
  runningStatus: stateForStatus("running"),
  idleStatus: stateForStatus("idle"),
  unknownStatus: stateForStatus("paused"),
  serverKeys: Object.keys(server).sort(),
  serverId: server.id,
  serverSetup: typeof server.setup,
  tuiKeys: Object.keys(tui).sort(),
  tuiId: tui.id,
  tuiSetup: typeof tui.setup,
}}
console.log(JSON.stringify(got))
"""

NEXTSTATE_PROBE = f"""
import {{ nextState }} from "{STATE}"
const seq = (events) => {{
  let waiting = null
  const states = []
  for (const event of events) {{
    const decision = nextState(waiting, event)
    waiting = decision.waiting
    states.push(decision.state)
  }}
  return {{ states, waiting }}
}}
const out = {{
  permissionBlocked: seq([
    {{ type: "permission.asked" }},
    {{ type: "session.text.delta" }},
    {{ type: "session.step.started" }},
  ]),
  permissionCleared: seq([
    {{ type: "permission.asked" }},
    {{ type: "session.text.delta" }},
    {{ type: "permission.replied" }},
    {{ type: "session.text.delta" }},
  ]),
  questionBlocked: seq([
    {{ type: "form.created" }},
    {{ type: "session.text.delta" }},
  ]),
  questionCleared: seq([
    {{ type: "form.created" }},
    {{ type: "form.cancelled" }},
  ]),
  idleClearsWait: seq([
    {{ type: "permission.asked" }},
    {{ type: "session.idle" }},
  ]),
}}
console.log(JSON.stringify(out))
"""

# Every probe below drives the real default export with a stub TUI context.
# ``ctx.ui.router.current()`` is the session the pane displays and
# ``ctx.data.listen`` feeds OpenCode events; ``$TMUX_PANE`` is set by the test.
CONTEXT_PRELUDE = """
const statuses = { ses_a: "running", ses_b: "idle" }
let route = { type: "session", sessionID: "ses_a" }
const listeners = []
const ctx = {
  ui: { router: { current: () => route } },
  data: {
    listen: (handler) => {
      listeners.push(handler)
      return () => {}
    },
    session: { status: (id) => statuses[id] ?? null },
  },
}
const send = (type, sessionID) =>
  listeners.forEach((handler) => handler({ details: { type, data: { sessionID } } }))
const settle = () => new Promise((resolve) => setTimeout(resolve, 200))
"""


def _probe(body: str) -> str:
    """Return a node probe that imports the TUI part and runs ``body``."""
    return f'import plugin from "{TUI}"\n{CONTEXT_PRELUDE}\n{body}\n'


INITIAL_PROBE = _probe(
    """
const cleanup = plugin.setup(ctx)
await settle()
cleanup()
"""
)

FOREIGN_SESSION_PROBE = _probe(
    """
const cleanup = plugin.setup(ctx)
send("permission.asked", "ses_b")
await settle()
cleanup()
"""
)

WAITING_PROBE = _probe(
    """
const cleanup = plugin.setup(ctx)
send("permission.asked", "ses_a")
send("session.text.delta", "ses_a")
await settle()
cleanup()
"""
)

ROUTE_PROBE = _probe(
    """
const cleanup = plugin.setup(ctx)
route = { type: "session", sessionID: "ses_b" }
send("session.renamed", "ses_b")
await settle()
cleanup()
"""
)

HOME_PROBE = _probe(
    """
const cleanup = plugin.setup(ctx)
route = { type: "home" }
send("session.renamed", "ses_a")
await settle()
cleanup()
"""
)


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class PluginMappingTest(unittest.TestCase):
    """The mapping must translate OpenCode events to the documented states."""

    def _run(self, probe: str) -> dict:
        """Run a probe without a tmux shim and return its JSON output."""
        proc = subprocess.run(
            ["node", "--input-type=module", "-e", probe],
            capture_output=True,
            text=True,
        )
        self.assertEqual(proc.returncode, 0, proc.stderr)
        return json.loads(proc.stdout)

    def test_event_to_state_mapping(self) -> None:
        """Each event type maps to its documented state, others to null."""
        got = self._run(MAPPING_PROBE)
        self.assertEqual(got["created"], "working")
        self.assertEqual(got["activity"], "working")
        self.assertEqual(got["permission"], "waiting-permission")
        self.assertEqual(got["permissionReplied"], "working")
        self.assertEqual(got["question"], "waiting-question")
        self.assertEqual(got["questionReplied"], "working")
        self.assertEqual(got["questionCancelled"], "working")
        self.assertEqual(got["idle"], "done")
        self.assertEqual(got["error"], "error")
        self.assertIsNone(got["ignored"])

    def test_status_mapping(self) -> None:
        """A session status yields the baseline state, unknown ones are empty."""
        got = self._run(MAPPING_PROBE)
        self.assertEqual(got["runningStatus"], "working")
        self.assertEqual(got["idleStatus"], "done")
        self.assertEqual(got["unknownStatus"], "")

    def test_wait_lock_survives_activity_churn(self) -> None:
        """A pending permission/question is not overwritten by activity events."""
        got = self._run(NEXTSTATE_PROBE)

        blocked = got["permissionBlocked"]
        self.assertEqual(blocked["states"], ["waiting-permission", None, None])
        self.assertEqual(blocked["waiting"], "waiting-permission")

        cleared = got["permissionCleared"]
        self.assertEqual(
            cleared["states"], ["waiting-permission", None, "working", "working"]
        )
        self.assertIsNone(cleared["waiting"])

        self.assertEqual(got["questionBlocked"]["states"], ["waiting-question", None])
        self.assertEqual(got["questionBlocked"]["waiting"], "waiting-question")
        self.assertEqual(got["questionCleared"]["states"], ["waiting-question", "working"])
        self.assertIsNone(got["questionCleared"]["waiting"])

        idle = got["idleClearsWait"]
        self.assertEqual(idle["states"], ["waiting-permission", "done"])
        self.assertIsNone(idle["waiting"])

    def test_default_exports_are_plugin_definitions(self) -> None:
        """Both parts export ``{ id, setup }``; the server part is a no-op."""
        got = self._run(MAPPING_PROBE)
        self.assertEqual(got["serverKeys"], ["id", "setup"])
        self.assertEqual(got["serverSetup"], "function")
        self.assertEqual(got["serverId"], "oc-state")
        self.assertEqual(got["tuiKeys"], ["id", "setup"])
        self.assertEqual(got["tuiSetup"], "function")
        self.assertEqual(got["tuiId"], "oc-state.tui")


@unittest.skipUnless(shutil.which("node"), "node is not installed")
class PluginWriteTest(unittest.TestCase):
    """The TUI part must publish the state of the pane's displayed session."""

    def _run_with_fake_tmux(self, probe: str) -> list[str]:
        """Run ``probe`` with a fake tmux shim and return the logged argv lines."""
        with tempfile.TemporaryDirectory() as tmp:
            tmp_path = Path(tmp)
            log = tmp_path / "tmux.log"
            fake = tmp_path / "tmux"
            fake.write_text(f'#!/usr/bin/env bash\necho "$@" >> "{log}"\n')
            fake.chmod(0o755)
            env = dict(os.environ, PATH=f"{tmp_path}:{os.environ['PATH']}", TMUX_PANE="%99")
            proc = subprocess.run(
                ["node", "--input-type=module", "-e", probe],
                capture_output=True,
                text=True,
                env=env,
            )
            self.assertEqual(proc.returncode, 0, proc.stderr)
            return log.read_text().splitlines()

    def test_publishes_the_displayed_session_on_this_pane(self) -> None:
        """Setup binds the displayed session and its status-derived state."""
        lines = self._run_with_fake_tmux(INITIAL_PROBE)
        self.assertIn("set-option -p -t %99 @oc_session_id ses_a", lines)
        self.assertIn("set-option -p -t %99 @oc_state working", lines)
        self.assertTrue(any("@oc_state_at" in line for line in lines), lines)

    def test_ignores_events_from_other_sessions(self) -> None:
        """A permission prompt in another session must not touch this pane."""
        lines = self._run_with_fake_tmux(FOREIGN_SESSION_PROBE)
        self.assertFalse(any("ses_b" in line for line in lines), lines)
        self.assertFalse(any("waiting-permission" in line for line in lines), lines)

    def test_writes_waiting_state_for_this_session(self) -> None:
        """A prompt in the displayed session wins over the activity that follows."""
        lines = self._run_with_fake_tmux(WAITING_PROBE)
        waiting_index = next(
            index for index, line in enumerate(lines) if "waiting-permission" in line
        )
        self.assertFalse(
            any("@oc_state working" in line for line in lines[waiting_index:]),
            f"the pending wait was clobbered by working: {lines}",
        )

    def test_follows_a_route_change(self) -> None:
        """Switching the displayed session republishes the new binding."""
        lines = self._run_with_fake_tmux(ROUTE_PROBE)
        self.assertIn("set-option -p -t %99 @oc_session_id ses_b", lines)
        self.assertIn("set-option -p -t %99 @oc_state done", lines)

    def test_clears_the_options_when_leaving_the_session_view(self) -> None:
        """A TUI back on the home view must stop claiming a session."""
        lines = self._run_with_fake_tmux(HOME_PROBE)
        self.assertIn("set-option -p -u -t %99 @oc_session_id", lines)
        self.assertIn("set-option -p -u -t %99 @oc_state", lines)
