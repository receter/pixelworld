import crypto from "node:crypto";
import type http from "node:http";

import * as oidc from "openid-client";

const ISSUER = new URL("https://accounts.google.com");
const START_PATH = "/auth/google";
const CALLBACK_PATH = "/auth/google/callback";
/** Holds what we need to check Google's answer, while the player is at Google. */
const FLOW_COOKIE = "pixelworld_google_flow";
/** Proves to the WebSocket that this browser just signed in with Google. */
const TICKET_COOKIE = "pixelworld_google_ticket";
const FLOW_TTL_MS = 10 * 60_000;
// Long enough to think about a username.
const TICKET_TTL_MS = 30 * 60_000;
const MAX_WRONG_CODES = 5;

/** What the client is told about the result, in the URL's hash. */
type Outcome =
  | "google"
  | "google-connect"
  | "google-cancelled"
  | "google-failed"
  | "google-off";

interface Flow {
  state: string;
  nonce: string;
  verifier: string;
  world: string;
  /** Whether to add Google to the player who is logged in, instead of logging in. */
  connect: boolean;
}

interface Ticket {
  googleId: string;
  expiresAt: number;
  wrongCodes: number;
}

/**
 * Sign-in with Google (OpenID Connect, authorization code flow). We only ask
 * for the stable account id, not for the name or email address.
 *
 * The result reaches the game as a ticket in an HttpOnly cookie that the browser
 * sends along when it opens the WebSocket, so no secrets end up in URLs.
 */
export class GoogleAuth {
  private readonly publicUrl: string;
  private readonly clientId: string;
  private readonly clientSecret: string;
  private readonly tickets = new Map<string, Ticket>();
  private config?: oidc.Configuration;

  constructor(options: {
    publicUrl: string;
    clientId: string;
    clientSecret: string;
  }) {
    this.publicUrl = options.publicUrl;
    this.clientId = options.clientId;
    this.clientSecret = options.clientSecret;
  }

  get enabled(): boolean {
    return Boolean(this.publicUrl && this.clientId && this.clientSecret);
  }

  /** Returns false when the request isn't about signing in with Google. */
  handleRequest(req: http.IncomingMessage, res: http.ServerResponse): boolean {
    const [path, query] = (req.url ?? "/").split("?", 2);
    if (path !== START_PATH && path !== CALLBACK_PATH) return false;
    const params = new URLSearchParams(query);
    if (req.method !== "GET") {
      res.writeHead(405, { allow: "GET" }).end();
    } else if (!this.enabled) {
      redirect(res, gameUrl(params.get("world") ?? "", "google-off"));
    } else if (path === START_PATH) {
      void this.start(params, res);
    } else {
      void this.finish(params, req, res);
    }
    return true;
  }

  /** The ticket of the browser that opened this WebSocket, if it has one. */
  ticketFrom(req: http.IncomingMessage): string | undefined {
    return readCookie(req, TICKET_COOKIE);
  }

  /** The Google account behind a ticket that is still valid. */
  googleIdFor(ticket: string | undefined): string | undefined {
    const found = ticket ? this.tickets.get(ticket) : undefined;
    return found && found.expiresAt > Date.now() ? found.googleId : undefined;
  }

  /** Limits guessing: after a few wrong invite codes the ticket is gone. */
  countWrongCode(ticket: string) {
    const found = this.tickets.get(ticket);
    if (found && ++found.wrongCodes >= MAX_WRONG_CODES) {
      this.tickets.delete(ticket);
    }
  }

  useUp(ticket: string) {
    this.tickets.delete(ticket);
  }

  private async start(params: URLSearchParams, res: http.ServerResponse) {
    const flow: Flow = {
      state: oidc.randomState(),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      world: (params.get("world") ?? "").slice(0, 100),
      connect: params.get("connect") === "1",
    };
    try {
      const url = oidc.buildAuthorizationUrl(await this.discover(), {
        redirect_uri: this.publicUrl + CALLBACK_PATH,
        scope: "openid",
        state: flow.state,
        nonce: flow.nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(flow.verifier),
        code_challenge_method: "S256",
        prompt: "select_account",
      });
      const value = Buffer.from(JSON.stringify(flow)).toString("base64url");
      redirect(res, url.href, [
        // Lax, because the browser comes back to us from Google's site.
        this.cookie(FLOW_COOKIE, value, CALLBACK_PATH, FLOW_TTL_MS, "Lax"),
      ]);
    } catch (error) {
      logFailure(error);
      redirect(res, gameUrl(flow.world, "google-failed"));
    }
  }

  private async finish(
    params: URLSearchParams,
    req: http.IncomingMessage,
    res: http.ServerResponse,
  ) {
    const flow = parseFlow(readCookie(req, FLOW_COOKIE));
    const forgetFlow = this.cookie(FLOW_COOKIE, "", CALLBACK_PATH, 0, "Lax");
    if (params.get("error") === "access_denied") {
      redirect(res, gameUrl(flow?.world ?? "", "google-cancelled"), [
        forgetFlow,
      ]);
      return;
    }
    try {
      if (!flow) throw new Error("The sign-in took too long or never started");
      const answer = new URL(this.publicUrl + CALLBACK_PATH);
      answer.search = params.toString();
      const tokens = await oidc.authorizationCodeGrant(
        await this.discover(),
        answer,
        {
          expectedState: flow.state,
          expectedNonce: flow.nonce,
          pkceCodeVerifier: flow.verifier,
          idTokenExpected: true,
        },
      );
      const googleId = tokens.claims()?.sub;
      if (!googleId) throw new Error("Google sent no account id");

      const ticket = this.createTicket(googleId);
      redirect(
        res,
        gameUrl(flow.world, flow.connect ? "google-connect" : "google"),
        [
          forgetFlow,
          this.cookie(TICKET_COOKIE, ticket, "/ws", TICKET_TTL_MS, "Strict"),
        ],
      );
    } catch (error) {
      logFailure(error);
      redirect(res, gameUrl(flow?.world ?? "", "google-failed"), [forgetFlow]);
    }
  }

  private createTicket(googleId: string): string {
    const now = Date.now();
    for (const [key, { expiresAt }] of this.tickets) {
      if (expiresAt <= now) this.tickets.delete(key);
    }
    const ticket = crypto.randomBytes(24).toString("base64url");
    this.tickets.set(ticket, {
      googleId,
      expiresAt: now + TICKET_TTL_MS,
      wrongCodes: 0,
    });
    return ticket;
  }

  /** Loads Google's endpoints once; a failed attempt is tried again next time. */
  private async discover(): Promise<oidc.Configuration> {
    this.config ??= await oidc.discovery(
      ISSUER,
      this.clientId,
      this.clientSecret,
    );
    return this.config;
  }

  private cookie(
    name: string,
    value: string,
    path: string,
    maxAgeMs: number,
    sameSite: "Lax" | "Strict",
  ): string {
    const secure = this.publicUrl.startsWith("https:") ? "; Secure" : "";
    return `${name}=${value}; Path=${path}; Max-Age=${maxAgeMs / 1000}; HttpOnly; SameSite=${sameSite}${secure}`;
  }
}

function gameUrl(world: string, outcome: Outcome): string {
  const query = world ? `?${new URLSearchParams({ world })}` : "";
  return `/${query}#${outcome}`;
}

function redirect(
  res: http.ServerResponse,
  location: string,
  cookies: string[] = [],
) {
  res
    .writeHead(302, {
      location,
      "cache-control": "no-store",
      "set-cookie": cookies,
    })
    .end();
}

function readCookie(
  req: http.IncomingMessage,
  name: string,
): string | undefined {
  for (const part of (req.headers.cookie ?? "").split(";")) {
    const [key, value] = part.trim().split("=", 2);
    if (key === name) return value || undefined;
  }
  return undefined;
}

function parseFlow(value: string | undefined): Flow | undefined {
  if (!value) return undefined;
  try {
    const flow = JSON.parse(
      Buffer.from(value, "base64url").toString(),
    ) as Partial<Flow> | null;
    const valid =
      typeof flow?.state === "string" &&
      typeof flow.nonce === "string" &&
      typeof flow.verifier === "string" &&
      typeof flow.world === "string";
    return valid ? (flow as Flow) : undefined;
  } catch {
    return undefined;
  }
}

function logFailure(error: unknown) {
  // Only the message: the error object can hold tokens.
  console.error(
    "[google] sign-in failed:",
    error instanceof Error ? error.message : "unknown error",
  );
}
