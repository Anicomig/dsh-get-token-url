#!/usr/bin/env python3
"""Print the current DSH Web URL (with token), or its session cookie.

Usage:
    dsh_bridge.py [url|cookie]

Environment:
    DSH_HOME  DSH home directory (default: ~/.dsh)
    DSH_PORT  port the DSH web server listens on (default: 3080)

The plugin (`dsh-get-token-url`) answers this route with a freshly minted
URL. The cookie is NOT handed out by the plugin — it is minted by DSH when
that URL is visited, so `cookie` visits it and reads the Set-Cookie header
off the 303 response WITHOUT following the redirect: the redirect target
needs the cookie that was just issued, so following it would answer 401.
"""

import json
import os
import pathlib
import sys
import urllib.error
import urllib.request


def bridge_url() -> str:
    """Ask the plugin for the current authenticated URL."""
    home = pathlib.Path(os.environ.get("DSH_HOME", pathlib.Path.home() / ".dsh"))
    port = os.environ.get("DSH_PORT", "3080")
    secret = (home / "local-bridge.secret").read_text().strip()
    request = urllib.request.Request(
        f"http://127.0.0.1:{port}/local-bridge/auth",
        headers={"X-DSH-Bridge-Secret": secret},
    )
    with urllib.request.urlopen(request) as response:
        return json.load(response)["url"]


def session_cookie(url: str) -> str:
    """Exchange the token URL for the session cookie DSH issues."""
    # Do NOT follow the redirect: the 303 target needs the cookie that the
    # same response is issuing, so following it answers 401.
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *args):
            return None

    opener = urllib.request.build_opener(NoRedirect)
    try:
        response = opener.open(urllib.request.Request(url))
    except urllib.error.HTTPError as error:
        # A 303 is the expected answer; anything else is a real failure.
        if error.code not in (301, 302, 303, 307, 308):
            raise
        response = error
    for value in response.headers.get_all("Set-Cookie"):
        if value.startswith("dsh-auth-"):
            return value.split(";")[0]
    raise SystemExit("dsh_bridge: no cookie was issued")


def main() -> None:
    mode = sys.argv[1] if len(sys.argv) > 1 else "url"
    if mode == "url":
        print(bridge_url())
    elif mode == "cookie":
        print(session_cookie(bridge_url()))
    else:
        raise SystemExit("usage: dsh_bridge.py [url|cookie]")


if __name__ == "__main__":
    main()
