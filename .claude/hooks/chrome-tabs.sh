#!/bin/bash
# Chrome tab ownership. Usage: chrome-tabs.sh pre   (PreToolUse on mcp__claude-in-chrome__.*)
#                              chrome-tabs.sh post  (PostToolUse on mcp__claude-in-chrome__.*)
#                              chrome-tabs.sh stop  (SubagentStop)
MODE="$1"
export HOOK_INPUT="$(cat)"
export PROJ="${CLAUDE_PROJECT_DIR:-$PWD}"
export MODE
exec node "$PROJ/.claude/hooks/chrome-tabs.ts"
