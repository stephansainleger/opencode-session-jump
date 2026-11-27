/**
 * Server part of the ``oc-state`` plugin.
 *
 * It intentionally publishes nothing: OpenCode 2 runs sessions in a shared
 * server, whose environment belongs to whatever pane that daemon was started
 * in, so a server part cannot know which TUI displays which session. The live
 * state is written by the TUI part (``tui.js``), which runs inside the pane it
 * describes.
 *
 * The part still has to exist: the loader discovers plugins through their
 * server entry point, and the TUI only loads the ``tui`` part of the plugins
 * its server loads. Removing this file would silently disable the plugin.
 */

const plugin = {
  id: "oc-state",
  setup() {},
}

export default plugin
