#!/usr/bin/env bash
# Install ocjump and its companion OpenCode plugin for the current user.
#
# Idempotent: re-running refreshes the bin shim and the plugin symlink. The
# plugin is a directory, not a file: OpenCode resolves a plugin's server and
# TUI parts from fixed file names at its root (``index.js`` / ``tui.js``), and a
# lone file can only be a server part.
set -euo pipefail

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="${HOME}/.local/bin"
PLUGIN_DIR="${HOME}/.config/opencode/plugins"
BIN_PATH="${BIN_DIR}/ocjump"
PLUGIN_PATH="${PLUGIN_DIR}/oc-state"
LEGACY_PLUGIN_PATH="${PLUGIN_DIR}/oc-state.js"

mkdir -p "${BIN_DIR}" "${PLUGIN_DIR}"

cat > "${BIN_PATH}" <<EOF
#!/usr/bin/env bash
export PYTHONPATH="${REPO}/src\${PYTHONPATH:+:\$PYTHONPATH}"
exec python3 -m ocjump "\$@"
EOF
chmod +x "${BIN_PATH}"

ln -sfn "${REPO}/plugin/oc-state" "${PLUGIN_PATH}"

# Older installs symlinked a single file; a leftover one would load the plugin
# twice (and a server part cannot publish the live state anyway).
if [[ -L "${LEGACY_PLUGIN_PATH}" ]]; then
  rm -f "${LEGACY_PLUGIN_PATH}"
fi

echo "Installed:"
echo "  - ${BIN_PATH} -> python -m ocjump (${REPO}/src)"
echo "  - ${PLUGIN_PATH} -> ${REPO}/plugin/oc-state"
echo
echo "Ensure ${BIN_DIR} is on your PATH, then add this to ~/.tmux.conf:"
echo
echo "    bind j display-popup -E -w 80% -h 75% 'ocjump'"
echo
echo "Restart OpenCode if the pane options stay empty (plugins reload when the"
echo "plugin directory changes), then reload tmux (prefix + r)."
