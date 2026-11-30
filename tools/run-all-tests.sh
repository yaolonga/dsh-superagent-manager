#!/usr/bin/env bash
# Runs every verification script in order and reports a summary.
set -uo pipefail
P=/mnt/h/projects/AI/dsh-profile-manager
PY=python3
fail=0

run() {
  local label="$1"; shift
  echo "── $label ─────────────────────────────"
  if "$@" >/tmp/test-out.txt 2>&1; then
    tail -3 /tmp/test-out.txt | sed 's/^/  /'
  else
    echo "  FAILED:"
    tail -8 /tmp/test-out.txt | sed 's/^/  /'
    fail=$((fail + 1))
  fi
  echo
}

run "语法检查"            bash "$P/tools/dev-check.sh"
run "冒烟（页面/资源/检查）" "$PY" "$P/tests/smoke-test.py"
run "插件库与 provider"    "$PY" "$P/tests/library-test.py"
run "上传压缩包"          "$PY" "$P/tests/upload-test.py"
run "provider 远端加载"    "$PY" "$P/tests/provider-key-test.py"
run "核心插件保护"        "$PY" "$P/tests/verify-core-plugin.py"
run "自动重启"            "$PY" "$P/tests/verify-autorestart.py"
run "主 session 一致性"    "$PY" "$P/tests/verify-master-session.py"
run "机器人身份 API"      "$PY" "$P/tests/verify-identity.py"
run "GitHub 设备码登录"    "$PY" "$P/tests/verify-device-flow.py"
run "飞书浏览器授权"      "$PY" "$P/tests/verify-feishu-browser.py"
run "飞书群列表与下拉"    "$PY" "$P/tests/verify-feishu-chats.py"
run "飞书来源必选群"      "$PY" "$P/tests/verify-feishu-required.py"
run "profile 生命周期"    "$PY" "$P/tests/lifecycle-test.py"
run "上传 UI（自定义选择器）" "$PY" "$P/tests/verify-upload-ui.py"
run "操作按钮接线"        "$PY" "$P/tests/verify-action-wiring.py"
run "删除会停止服务"      "$PY" "$P/tests/verify-delete-stops.py"
run "创建进度实时反馈"    "$PY" "$P/tests/verify-create-progress.py"
run "自动刷新不打断输入"  "$PY" "$P/tests/verify-auto-refresh.py"
run "删除不影响其他 profile" "$PY" "$P/tests/verify-delete-isolation.py"
run "无关 provider 不重启"  "$PY" "$P/tests/verify-restart-scope.py"
run "模糊测试/写路径"      "$PY" "$P/tests/write-path-test.py"

echo "═══════════════════════════════════════"
if [ "$fail" = 0 ]; then echo "全部套件通过"; else echo "有 $fail 个套件失败"; fi
exit "$fail"
