#!/bin/zsh
# 菜单栏应用无法启动时的本机备用入口。
set -eu
cd "${0:A:h}"
url='http://127.0.0.1:17658/'
check_steam_desk() {
  [[ "$(/usr/bin/curl -q --noproxy '*' --fail --silent --max-time 1 "${url}health" || true)" == '{"service":"steam-desk"}' ]]
}
if check_steam_desk; then
  /usr/bin/open "$url"
  exit 0
fi
if [[ ! -x /opt/homebrew/bin/node || ! -r server.mjs ]]; then
  printf '%s\n' '找不到 Node.js 或 server.mjs，请检查完整的游戏采购台文件夹。'
  exit 1
fi
/opt/homebrew/bin/node server.mjs &
server_pid=$!
trap 'kill -TERM "$server_pid" 2>/dev/null || true' EXIT
for n in {1..40}; do
  /bin/sleep 0.15
  if ! kill -0 "$server_pid" 2>/dev/null; then break; fi
  if check_steam_desk; then
    printf '%s\n' '采购台已运行，使用期间请保留此窗口，按 Control+C 停止。'
    /usr/bin/open "$url"
    wait "$server_pid"
    exit 0
  fi
done
printf '%s\n' '启动未成功，请检查端口 17658 是否已被其他程序占用。'
exit 1
