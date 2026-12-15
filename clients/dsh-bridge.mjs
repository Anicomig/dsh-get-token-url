#!/usr/bin/env node
// Print the current DSH Web URL (with token), or its session cookie.
//
// Usage:
//   node dsh-bridge.mjs [url|cookie]
//
// Environment:
//   DSH_HOME  DSH home directory (default: ~/.dsh)
//   DSH_PORT  port the DSH web server listens on (default: 3080)
//
// The plugin (`dsh-get-token-url`) answers this route with a freshly minted
// URL. The cookie is NOT handed out by the plugin — it is minted by DSH when
// that URL is visited, so `cookie` visits it and reads the Set-Cookie header
// off the 303 response WITHOUT following the redirect: the redirect target
// needs the cookie that was just issued, so following it would answer 401.

import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const mode = process.argv[2] ?? "url";
if (mode !== "url" && mode !== "cookie") {
  console.error("usage: dsh-bridge.mjs [url|cookie]");
  process.exit(2);
}

const home = process.env.DSH_HOME ?? join(homedir(), ".dsh");
const port = process.env.DSH_PORT ?? "3080";
const secret = readFileSync(join(home, "local-bridge.secret"), "utf8").trim();

const bridge = await fetch(`http://127.0.0.1:${port}/local-bridge/auth`, {
  headers: { "X-DSH-Bridge-Secret": secret },
});
if (!bridge.ok) {
  console.error(`dsh-bridge: the bridge answered ${bridge.status}`);
  process.exit(1);
}
const url = (await bridge.json()).url;

if (mode === "url") {
  console.log(url);
} else {
  // redirect: "manual" keeps fetch from following the 303 — the redirect
  // target needs the cookie this very response is issuing.
  const response = await fetch(url, { redirect: "manual" });
  const cookie = response.headers.get("set-cookie");
  if (!cookie?.startsWith("dsh-auth-")) {
    console.error("dsh-bridge: no cookie was issued");
    process.exit(1);
  }
  console.log(cookie.split(";")[0]);
}
