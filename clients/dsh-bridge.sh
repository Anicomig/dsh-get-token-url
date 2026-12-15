#!/bin/sh
# dsh-bridge — print the current DSH Web URL (with token), or its session cookie.
#
# Usage:
#   dsh-bridge.sh [url|cookie]
#
# Environment:
#   DSH_HOME  DSH home directory (default: ~/.dsh)
#   DSH_PORT  port the DSH web server listens on (default: 3080)
#
# The plugin (`dsh-get-token-url`) answers this route with a freshly minted
# URL. The cookie is NOT handed out by the plugin — it is minted by DSH when
# that URL is visited, so `cookie` visits it and reads the Set-Cookie header
# off the 303 response WITHOUT following the redirect: the redirect target
# needs the cookie that was just issued, so following it would answer 401.

set -eu

mode="${1:-url}"
home="${DSH_HOME:-$HOME/.dsh}"
port="${DSH_PORT:-3080}"
secret="$(cat "$home/local-bridge.secret")"

url="$(curl -fsS \
  -H "X-DSH-Bridge-Secret: $secret" \
  "http://127.0.0.1:$port/local-bridge/auth" |
  sed -n 's/.*"url":"\([^"]*\)".*/\1/p')"

[ -n "$url" ] || { echo "dsh-bridge: the bridge returned no URL" >&2; exit 1; }

case "$mode" in
  url)
    printf '%s\n' "$url"
    ;;
  cookie)
    # -D - dumps the response headers; we stop at the 303 on purpose.
    cookie="$(curl -fsS -o /dev/null -D - "$url" |
      sed -n 's/^[Ss]et-[Cc]ookie: \(dsh-auth-[^;]*\).*/\1/p')"
    [ -n "$cookie" ] || { echo "dsh-bridge: no cookie was issued" >&2; exit 1; }
    printf '%s\n' "$cookie"
    ;;
  *)
    echo "usage: dsh-bridge.sh [url|cookie]" >&2
    exit 2
    ;;
esac
