#!/bin/bash
# Idle auto-pause for a live /retro run. Usage: retro-idle.sh arm|touch|sub-start|sub-stop|notice
#   arm        Stop hook: start a countdown (RETRO_IDLE_SECONDS, default 300) that pauses the retro if nothing happens.
#   touch      UserPromptSubmit: cancel the countdown.
#   sub-start / sub-stop   SubagentStart / SubagentStop: keep a running-subagent count.
#   notice     UserPromptSubmit: tell Claude the retro was auto-paused, until it is resumed.
#   claim      PostToolUse (Bash): a Bash command naming the retro's folder makes this session the owner.
# Only the owner session counts: <retro>/.idle-owner holds its session_id, outside .idle/ so notice's cleanup keeps it.
# The latest claim wins; with no owner recorded every session counts. `stated` 2026-12-03
# State lives in <retro>/.idle/ (token, pid, subs, auto-paused) and goes when the pause notice clears.
MODE="$1"
PROJ="${CLAUDE_PROJECT_DIR:-$PWD}"
SESS="${JOBHUNT_SESSIONS_ROOT:-$PROJ/my-sessions}"
IDLE="${RETRO_IDLE_SECONDS:-300}"
IN=""; [ "$MODE" = fire ] || IN=$(cat)   # the hook's stdin JSON
# jget <key>: a top-level or tool_input field of the stdin JSON; empty on any parse error.
jget() { printf %s "$IN" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s),k=process.argv[1];const v=j[k]??j.tool_input?.[k];console.log(typeof v==="string"?v:"")}catch{}})' "$1" 2>/dev/null; }
SID=""; TP=""; [ "$MODE" = fire ] || { SID=$(jget session_id); TP=$(jget transcript_path); }
# mine <retro>: true when no owner is recorded, or this session owns it, or its transcript names the retro
# (a forked or resumed session gets a new session_id and must take the retro over, or its events are dropped).
mine() {
  [ ! -s "$1/.idle-owner" ] || [ "$(cat "$1/.idle-owner")" = "$SID" ] && return 0
  [ -n "$SID" ] && [ -f "$TP" ] && grep -q "$(basename "$1")" "$TP" && echo "$SID" >"$1/.idle-owner"
}
# claim_for <text>: this session owns every open or paused retro whose folder name is in <text>.
claim_for() {
  [ -n "$SID" ] || return 0
  for R in "$SESS"/*-retro; do
    [ -f "$R/notes.md" ] || continue
    grep -qE '^phase:[[:space:]]*closed[[:space:]]*$' "$R/notes.md" && continue
    case "$1" in *"--session my-sessions/$(basename "$R")"*) echo "$SID" >"$R/.idle-owner";; esac
  done
}

live_retro() { (cd "$PROJ" && node -e 'import("./process/constants.ts").then(c=>console.log(c.liveRuns([c.RETRO_SUFFIX]).at(-1)??""))' 2>/dev/null); }
cancel() { # $1 = .idle dir
  [ -f "$1/pid" ] || return 0
  local p; p=$(cat "$1/pid"); pkill -P "$p" 2>/dev/null; kill "$p" 2>/dev/null; rm -f "$1/pid"
}
subs() { cat "$1/subs" 2>/dev/null || echo 0; }

case "$MODE" in
arm)
  R=$(live_retro); [ -n "$R" ] || exit 0
  mine "$R" || exit 0
  D="$R/.idle"; mkdir -p "$D"
  [ "$(subs "$D")" -gt 0 ] && exit 0
  cancel "$D"
  [ -n "$TP" ] && dirname "$TP" >"$D/tdir"
  TOKEN="$$-$(date +%s)"; echo "$TOKEN" >"$D/token"
  nohup bash -c 'sleep "$1"; exec "$2" fire "$3" "$4"' _ "$IDLE" "$0" "$R" "$TOKEN" >/dev/null 2>&1 &
  echo $! >"$D/pid"
  ;;
fire)
  R="$2"; TOKEN="$3"; D="$R/.idle"
  [ "$(cat "$D/token" 2>/dev/null)" = "$TOKEN" ] || exit 0
  # Transcripts (including subagent ones) written in the last IDLE seconds mean the session is busy: wait again.
  T=$(cat "$D/tdir" 2>/dev/null); REF=$(mktemp)
  while :; do
    [ "$(cat "$D/token" 2>/dev/null)" = "$TOKEN" ] || { rm -f "$REF"; exit 0; }
    # REF's time is set IDLE seconds back with node, because BSD and GNU date (macOS, Git Bash on Windows) differ.
    node -e 'const t=Date.now()/1000-Number(process.argv[2]);require("fs").utimesSync(process.argv[1],t,t)' "$REF" "$IDLE"
    [ "$(subs "$D")" -gt 0 ] && { rm -f "$REF"; exit 0; }
    [ -z "$T" ] || [ -z "$(find "$T" -name '*.jsonl' -newer "$REF" -print -quit 2>/dev/null)" ] && break
    sleep "$IDLE"
  done
  rm -f "$REF"
  [ "$(live_retro)" = "$R" ] || exit 0
  E=(node "$PROJ/process/engine.ts" --session "$R" outreach)
  "${E[@]}" log "auto-paused after $((IDLE / 60)) minutes idle" >/dev/null 2>&1
  "${E[@]}" pause >/dev/null 2>&1 && basename "$R" >"$D/auto-paused"
  rm -f "$D/pid"
  ;;
claim)
  claim_for "$(jget command)"
  ;;
touch)
  P=$(jget prompt)
  if [[ "$P" =~ ^[[:space:]]*/retro ]] && [ -n "$SID" ]; then
    for R in "$SESS"/*-retro; do
      [ -f "$R/notes.md" ] && ! grep -qE '^phase:[[:space:]]*closed[[:space:]]*$' "$R/notes.md" && echo "$SID" >"$R/.idle-owner"
    done
  fi
  for D in "$SESS"/*-retro/.idle; do
    [ -d "$D" ] || continue
    mine "${D%/.idle}" || continue
    echo "touch-$$-$(date +%s)" >"$D/token"; cancel "$D"
  done
  ;;
sub-start|sub-stop)
  R=$(live_retro); [ -n "$R" ] || exit 0
  mine "$R" || exit 0
  D="$R/.idle"; mkdir -p "$D"
  N=$(subs "$D"); [ "$MODE" = sub-start ] && N=$((N + 1)) || N=$((N - 1))
  [ "$N" -lt 0 ] && N=0
  echo "$N" >"$D/subs"
  echo "sub-$$-$(date +%s)" >"$D/token"; cancel "$D"
  ;;
notice)
  for D in "$SESS"/*-retro/.idle; do
    [ -f "$D/auto-paused" ] || continue
    mine "${D%/.idle}" || continue
    NAME=$(cat "$D/auto-paused"); R="$SESS/$NAME"
    if grep -qE '^phase:[[:space:]]*paused[[:space:]]*$' "$R/notes.md" 2>/dev/null; then
      MSG="The retro $NAME was paused after $((IDLE / 60)) minutes idle. Resume it with \`node process/engine.ts --session my-sessions/$NAME outreach resume\`."
      node -e 'console.log(JSON.stringify({hookSpecificOutput:{hookEventName:"UserPromptSubmit",additionalContext:"The hook auto-paused a retro run. Your first line in this reply must say: "+process.argv[1]}}))' "$MSG"
    else
      rm -rf "$D"
    fi
  done
  ;;
esac
exit 0
