/** Loopback route that hands a local tool the current authenticated Web URL. */
import type { Context } from "@deepseek-ai/cordis";
import type { IncomingMessage, ServerResponse } from "node:http";

export declare const name: "dsh-get-token-url";
export declare const inject: ["webServer"];

/**
 * Absolute route path. Deliberately OUTSIDE `/api`.
 *
 * DSH authenticates the whole `/api` channel before dispatching to any route
 * on it, so a bridge mounted there is unreachable by the very unauthenticated
 * caller it serves — a chicken-and-egg problem. The plugin registers via
 * `ctx.webServer.register()` to sit beside `/api` instead.
 */
export declare const BRIDGE_PATH: "/local-bridge/auth";

/** Absolute path of the 0600 file holding the per-boot shared secret. */
declare function secretPath(): string;

/** Host headers accepted as loopback. */
declare const LOOPBACK: Set<string>;

declare function mintSecret(): string;
declare function persistSecret(value: string): void;
declare function isLoopback(request: IncomingMessage): boolean;
declare function send(
	response: ServerResponse,
	status: number,
	body: Record<string, unknown>,
): void;

/**
 * Mint the current process's authenticated Web URL.
 *
 * DSH 0.3.0 removed `ctx.connection.authenticatedUrl()`. The launch token now
 * belongs to `@deepseek-ai/dsh-host-authentication-token`, which publishes it
 * by contributing an entry to the `webserver/entry-url` event. Emitting that
 * event again asks every contributor for a fresh entry, exactly as the host's
 * own `dsh-client-remote-connection` plugin does.
 *
 * @param ctx - plugin scope owning the WebServer service.
 * @param base - origin (with port) the caller reached us on.
 * @returns the token-bearing URL for that origin.
 * @throws when no contributor published a token URL for this origin.
 */
declare function mintUrl(ctx: Context, base: string): string;

export declare function apply(ctx: Context): void;
