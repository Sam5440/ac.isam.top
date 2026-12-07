#!/usr/bin/env bash
# Codeforces Gym「全部 ICPC/CCPC」定向抓取长跑监督脚本。
#
# 每轮执行一次 --mode problems（只跑题面阶段，不碰最容易触发 Cloudflare 质询的
# /gyms/page/N 列表页），轮间休息 30s；每轮结束后用 --mode status 读取命中集合的
# 剩余工作量，满足任一条件即退出：
#   - matchedGymsPending == 0（命中场次已无待办）
#   - 连续两轮 progress（matchedProblemsDone + matchedProblemsTotal）没有增长
#   - 达到最大轮数（默认 80，约 66 小时；可随时 SIGTERM / 删 PID 停止）
#
# 日志：
#   .cache/icpc-gyms/loop.log        总日志（每轮起止、每轮/累计完成量、退出原因）
#   .cache/icpc-gyms/round-N.log     第 N 轮的 node 输出
#   .cache/icpc-gyms/status.json     最近一次 status 快照
#   .cache/icpc-gyms/loop.pid        监督脚本 PID
#
# 用法（前台/后台均可）：
#   bash scripts/run-icpc-gyms-loop.sh
#   ICPC_GYM_FAST=1 nohup bash scripts/run-icpc-gyms-loop.sh >/dev/null 2>&1 &
#
# 可用环境变量覆盖：ICPC_GYM_PATTERN / ICPC_GYM_SINCE / ICPC_GYM_MINUTES /
#                   ICPC_GYM_MAX_ROUNDS / ICPC_GYM_SLEEP / ICPC_GYM_OUT /
#                   ICPC_GYM_FAST（1=题面走 APIRequestContext 快速路径，默认 1）
set -uo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/.."

PATTERN="${ICPC_GYM_PATTERN:-icpc|ccpc}"
SINCE="${ICPC_GYM_SINCE:-2006-01-01}"
MINUTES="${ICPC_GYM_MINUTES:-50}"
MAX_ROUNDS="${ICPC_GYM_MAX_ROUNDS:-80}"
SLEEP_SECS="${ICPC_GYM_SLEEP:-30}"
OUT="${ICPC_GYM_OUT:-.cache/icpc-gyms}"
FAST="${ICPC_GYM_FAST:-1}"

# bash 3.2（macOS 自带）在 set -u 下对空数组展开会报 unbound variable，
# 这里用一个可展开为空的普通变量传 flag（固定单词，无空格注入风险）。
FAST_ARG=""
if [ "$FAST" = "1" ]; then
  FAST_ARG="--fast-problems"
fi

mkdir -p "$OUT"
LOG="$OUT/loop.log"
echo $$ >"$OUT/loop.pid"

NODE_PID=""

log() {
  printf '[%s] %s\n' "$(date -u '+%Y-%m-%dT%H:%M:%SZ')" "$*" | tee -a "$LOG"
}

stop_child() {
  if [ -n "$NODE_PID" ] && kill -0 "$NODE_PID" 2>/dev/null; then
    log "forwarding SIGTERM to node pid=$NODE_PID (等当前题面抓完再退出)"
    kill -TERM "$NODE_PID" 2>/dev/null || true
    wait "$NODE_PID" 2>/dev/null || true
  fi
  NODE_PID=""
}

on_signal() {
  log "received signal; stopping loop"
  stop_child
  rm -f "$OUT/loop.pid"
  exit 0
}
trap on_signal TERM INT HUP

# 读取 status：输出 "<matchedGymsPending> <progress> <done> <total> <completeGyms>"。
# progress 取 done+total（两者单调不减），能同时反映「发现新题」与「抓到题面」。
read_status() {
  local file="$OUT/status.json"
  node scripts/fetch-cf-gyms.mjs --mode status --title-match "$PATTERN" --since "$SINCE" >"$file" 2>/dev/null
  node -e '
    const fs = require("fs");
    let j = {};
    try { j = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch {}
    const pending = Number.isFinite(j.matchedGymsPending) ? j.matchedGymsPending : -1;
    const done = j.matchedProblemsDone ?? 0;
    const total = j.matchedProblemsTotal ?? 0;
    const completeGyms = j.matchedGymsComplete ?? 0;
    process.stdout.write([pending, done + total, done, total, completeGyms].join(" "));
  ' "$file"
}

log "loop start pid=$$ pattern=$PATTERN since=$SINCE minutes=$MINUTES maxRounds=$MAX_ROUNDS fast=$FAST"

PREV_PROGRESS=""
PREV_DONE=""
PREV_TOTAL=""
PREV_COMPLETE=""
STALE=0
EXIT_REASON="达到最大轮数 $MAX_ROUNDS"

for ((round = 1; round <= MAX_ROUNDS; round++)); do
  round_log="$OUT/round-$round.log"
  log "round $round/$MAX_ROUNDS start (log $round_log)"
  node scripts/fetch-cf-gyms.mjs --mode problems \
    --title-match "$PATTERN" --since "$SINCE" --no-sweep --minutes "$MINUTES" \
    $FAST_ARG >"$round_log" 2>&1 &
  NODE_PID=$!
  wait "$NODE_PID"
  rc=$?
  NODE_PID=""
  log "round $round done rc=$rc"

  read -r pending progress done total completeGyms <<<"$(read_status)"
  if [ -z "$PREV_DONE" ]; then
    delta_done=$done
    delta_total=$total
    delta_complete=$completeGyms
  else
    delta_done=$((done - PREV_DONE))
    delta_total=$((total - PREV_TOTAL))
    delta_complete=$((completeGyms - PREV_COMPLETE))
  fi
  log "round $round status matchedGymsPending=$pending progress=$progress"
  log "round $round stats completedGyms=$delta_complete (total=$completeGyms) addedProblems=$delta_total addedDone=$delta_done cumulative=$done/$total"
  PREV_DONE=$done
  PREV_TOTAL=$total
  PREV_COMPLETE=$completeGyms

  if [ "$pending" = "0" ]; then
    EXIT_REASON="matchedGymsPending=0，命中场次已无待办"
    break
  fi
  if [ -n "$PREV_PROGRESS" ] && [ "$progress" = "$PREV_PROGRESS" ]; then
    STALE=$((STALE + 1))
  else
    STALE=0
  fi
  PREV_PROGRESS="$progress"
  if [ "$STALE" -ge 2 ]; then
    EXIT_REASON="连续两轮无新增（progress 连续 3 次相同：$progress）"
    break
  fi

  if [ "$round" -lt "$MAX_ROUNDS" ]; then
    log "sleep ${SLEEP_SECS}s before next round"
    sleep "$SLEEP_SECS" &
    wait $!
  fi
done

log "loop exit: $EXIT_REASON"
rm -f "$OUT/loop.pid"
