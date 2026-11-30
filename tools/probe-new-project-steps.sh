#!/usr/bin/env bash
# The step headers new-project prints — these become the progress steps in the UI.
grep -nE 'echo "== ' "$HOME/.dsh-super-agent-manager/bin/new-project" | sed 's/^/  /'
