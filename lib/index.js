/**
 * dsh-get-token-url — hand a locally-running tool the current Web session URL.
 *
 * WHY THIS EXISTS
 *   DSH prints a startup URL carrying a one-shot token, and every later
 *   `/api` call authenticates with the HttpOnly cookie that URL exchanges
 *   for. An out-of-process CLI therefore needs that URL. Today the only way
 *   to get it is for a human to copy it off the terminal, which means the
 *   token ends up in shell history, CI logs, and chat transcripts.
 *
 *   This plugin runs INSIDE the DSH process, where `connection.authenticatedUrl()`
 *   can mint a fresh, valid URL on demand. It exposes that over a loopback
 *   route so local tooling can self-authenticate — no human in the loop, and
 *   nothing to copy around.
 *
 * WHY THE ROUTE IS NOT UNDER /api
 *   DSH authenticates the entire `/api` channel BEFORE dispatching to any
 *   route on it:
 *
 *     handler: async (req, res) => {
 *       const rejection = connection.requestRejection(req);
 *       if (rejection !== void 0) { res.writeHead(rejection); ...; return; }
 *       await bridge(req, res, fetchHandler, ...);
 *     }
 *
 *   A bridge registered at `/api/...` is therefore unreachable by exactly the
 *   unauthenticated caller that needs it — a chicken-and-egg problem. The first
 *   draft of this plugin made that mistake and returned 401 from its own route.
 *   Registering on `webserver` directly puts the route outside the
 *   authenticated channel, which is the entire point of the plugin.
 *
 * WHY THE ROUTE DECLARES `auth: "anonymous"`
 *   DSH 0.3.0 gave every WebServer route an admission policy. A route that
 *   declares no `auth` defaults to `"required"`, so the host demands a
 *   session credential before the handler runs — and the unauthenticated
 *   caller this plugin exists to serve can never supply one. Without the
 *   explicit declaration the route answers 401 and the plugin's own
 *   loopback + secret checks never even execute.
 *
 *   `"anonymous"` is the sanctioned way to say "this route does not use the
 *   host's credential channel". It is NOT a bypass: Connection still applies
 *   its source policy to anonymous routes, refusing a non-loopback `Host`,
 *   a mismatched `Origin`, and `sec-fetch-site: cross-site` with 403 BEFORE
 *   the handler runs. This plugin keeps its own defence on top of that.
 *
 *   Same pattern the host uses itself: `@deepseek-ai/dsh-host-authentication-token`
 *   registers `/connect` as `auth: "anonymous"`, and
 *   `@deepseek-ai/dsh-client-remote-connection` registers
 *   `/pairing/client.js` as `auth: "anonymous"`.
 *
 * WHERE THE TOKEN COMES FROM
 *   DSH 0.3.0 removed `ctx.connection.authenticatedUrl()`. The process launch
 *   token now lives in `@deepseek-ai/dsh-host-authentication-token`, which
 *   publishes it by contributing an entry to the `webserver/entry-url`
 *   event. That event is emitted once at startup for printing and browser
 *   handoff, but it can be emitted again on demand: the host's own
 *   `dsh-client-remote-connection` plugin asks for a fresh token URL by
 *   emitting `webserver/entry-url` and reading the entry back out
 *   (`dsh-client-remote-connection/src/index.ts`).
 *
 *   This plugin does the same thing, so the URL it hands out is always the
 *   token of the process that is serving right now.
 *
 * SECURITY MODEL — read this before changing anything
 *   The route hands out a credential, so it owns its own protection:
 *     1. Loopback only. The `Host` header must be a loopback literal, so a
 *        request arriving through a tunnel or a DNS rebinding is refused
 *        before any token is minted.
 *     2. Per-boot shared secret. A random 32-byte secret is minted at plugin
 *        start and written 0600 to $DSH_HOME/local-bridge.secret. The caller
 *        must echo it, which defeats any local process that did not start
 *        alongside DSH.
 *     3. Never logged or persisted. The secret file holds only the shared
 *        secret; the authenticated URL exists solely in the response body.
 *
 *   What this does NOT defend against: another process running as the same
 *   user that can read the secret file. Such a process could already attach
 *   to the DSH process. The threat model is "stray local tooling and
 *   accidental disclosure", not "malware already running as me".
 */
import { randomBytes } from "node:crypto";
import { writeFileSync, unlinkSync, mkdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { homedir } from "node:os";

export const name = "dsh-get-token-url";
export const inject = ["webServer"];

/**
 * Path holding the per-boot shared secret. 0600, rewritten every boot.
 *
 * Resolved on each call rather than once at module load: a module-level const
 * would freeze whatever `DSH_HOME` happened to be when the file was first
 * imported, so a later re-activation under a different home would write the
 * secret somewhere the client is not looking.
 */
function secretPath() {
	return join(
		process.env.DSH_HOME || join(homedir(), ".dsh"),
		"local-bridge.secret",
	);
}

/** Absolute route path. Deliberately outside `/api` — see the header comment. */
export const BRIDGE_PATH = "/local-bridge/auth";

/** Host headers accepted as loopback. */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

let secret = "";

function mintSecret() {
	return randomBytes(32).toString("base64url");
}

/** Write the shared secret with owner-only permissions. */
function persistSecret(value) {
	const target = secretPath();
	// The home directory may not exist yet on a first run against a fresh
	// DSH_HOME, and writeFileSync does not create parents. Without this the
	// plugin dies with ENOENT before it ever registers its route.
	try {
		mkdirSync(dirname(target), { recursive: true });
	} catch {}
	// Passing `mode` only applies on creation, so remove any stale file first
	// to guarantee the secret is never briefly world-readable.
	try {
		unlinkSync(target);
	} catch {}
	writeFileSync(target, value, { mode: 0o600 });
}

/**
 * Is this request actually from loopback?
 *
 * Because the route sits outside DSH's authenticated channel, it owns this
 * check rather than inheriting one.
 */
function isLoopback(req) {
	const raw = String(req.headers?.host ?? "");
	const bare = raw.startsWith("[")
		? raw.slice(0, raw.indexOf("]") + 1)
		: raw.split(":")[0];
	return LOOPBACK.has(bare);
}

function send(res, status, body) {
	res.writeHead(status, {
		"content-type": "application/json",
		"cache-control": "no-store",
	});
	res.end(JSON.stringify(body));
}

/**
 * Mint the current process's authenticated Web URL.
 *
 * DSH 0.3.0 removed `ctx.connection.authenticatedUrl()`. The launch token now
 * belongs to `@deepseek-ai/dsh-host-authentication-token`, which publishes it by
 * contributing an entry to the `webserver/entry-url` event. Emitting that event
 * again asks every contributor for a fresh entry, and the host's own
 * `dsh-client-remote-connection` plugin reads the token URL back out of it
 * exactly this way.
 *
 * @param ctx - plugin scope owning the WebServer service.
 * @param base - origin (with port) the caller reached us on.
 * @returns the token-bearing URL for that origin.
 * @throws when no contributor published a token URL for this origin.
 */
function mintUrl(ctx, base) {
	const entries = [];
	// `emit` runs every listener and then aggregates their failures into one
	// thrown error, so a contributor that blows up must not be able to take the
	// whole bridge down.
	try {
		ctx.emit(ctx.webServer, "webserver/entry-url", base, entries);
	} catch (error) {
		throw new Error(
			`entry-url contributors failed: ${error instanceof Error ? error.message : String(error)}`,
		);
	}

	const root = new URL(base);
	const entry = entries.find((candidate) => {
		const url = new URL(candidate.url);
		return (
			url.origin === root.origin &&
			url.pathname === root.pathname &&
			url.searchParams.getAll("token").length === 1 &&
			Boolean(url.searchParams.get("token"))
		);
	});
	if (entry === undefined) {
		throw new Error("no token URL was published for this origin");
	}
	return entry.url;
}

export function apply(ctx) {
	secret = mintSecret();
	persistSecret(secret);
	// `ctx.effect` takes a body that RETURNS a disposer, not the cleanup
	// itself. Passing `() => unlinkSync(...)` would unlink during startup and
	// register nothing, so the secret file would outlive the process.
	ctx.effect(() => () => unlinkSync(secretPath()), "dsh-get-token-url: cleanup");

	// The route must be owned by an effect, not registered bare.
	//
	// `register()` returns a disposer that removes the route from the shared
	// table, and it THROWS on a duplicate path. Dropping the disposer means
	// the stale route survives an unload, so the next `apply()` — on any
	// HMR reload or config change — dies with "duplicate exact route".
	// cordis swallows that into a dead fiber, leaving no route and no secret
	// file: a silent, permanent bridge outage. Every other DSH plugin wraps
	// its registration in `ctx.effect` for exactly this reason.
	ctx.effect(() => ctx.webServer.register({
		kind: "exact",
		path: BRIDGE_PATH,
		// DSH 0.3.0 defaults a route without an explicit policy to "required",
		// which answers 401 before this handler runs and makes the bridge
		// unreachable for the unauthenticated caller it serves. "anonymous"
		// only waives the credential check — the host still applies its source
		// policy (loopback Host, same-origin Origin, no cross-site marker)
		// before the handler is reached.
		auth: "anonymous",
		handler: async (req, res) => {
			if (!isLoopback(req)) {
				send(res, 403, { ok: false, error: "loopback-only" });
				return;
			}

			const presented =
				req.headers["x-dsh-bridge-secret"] ??
				new URL(req.url ?? "/", "http://127.0.0.1").searchParams.get("secret") ??
				"";
			if (!presented || presented !== secret) {
				send(res, 403, { ok: false, error: "bad-secret" });
				return;
			}

			const base = `http://${req.headers.host ?? "127.0.0.1:3080"}`;
			let url;
			try {
				url = mintUrl(ctx, base);
			} catch (error) {
				send(res, 500, {
					ok: false,
					error: String(error?.message ?? error),
				});
				return;
			}

			send(res, 200, { ok: true, url, origin: base, secretPath: secretPath() });
		},
	}), "dsh-get-token-url: route");
}
