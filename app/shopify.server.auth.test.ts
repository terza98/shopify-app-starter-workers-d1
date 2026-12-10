import { beforeAll, describe, expect, it } from "vitest";

// Shopify session tokens from checkout and customer-account extensions are
// signed with the app secret and carry the same `aud` as the tokens the
// Shopify admin issues. Only the claims tell them apart: an admin token has
// `dest` = the shop's https origin and `iss` = that origin + "/admin".
//
// Up to @shopify/shopify-app-react-router 1.x, `authenticate.admin` never read
// `iss` (Shopify's notice of 2026-12-07), so any correctly signed token whose
// `dest` was a shop URL authenticated as that shop's admin. 4.0.6 rejects it.
//
// This runs the REAL library through `shopify.server.ts`; only D1 is a stub.
// It fails if a downgrade or a lockfile regression brings the hole back.

const API_KEY = "test-api-key";
const API_SECRET = "test-api-secret";
const SHOP = "victim-shop.myshopify.com";
const APP_URL = "https://app.example";

function b64url(input: string | ArrayBuffer): string {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : new Uint8Array(input);
  let bin = "";
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** A correctly signed, unexpired token for this app with the given claims. */
async function signToken(claims: Record<string, unknown>): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payload = b64url(
    JSON.stringify({
      aud: API_KEY,
      sub: "42",
      exp: now + 60,
      nbf: now - 5,
      iat: now - 5,
      jti: "00000000-0000-4000-8000-000000000000",
      ...claims,
    }),
  );
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(API_SECRET),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(signature)}`;
}

/**
 * Just enough of D1 for the session storage in shopify.server.ts: one
 * `sessions` table keyed by id. The installed shop's offline token is an hour
 * from expiry, so authenticating never needs to call Shopify.
 */
function sessionsD1() {
  const rows = new Map<string, Record<string, unknown>>([
    [
      `offline_${SHOP}`,
      {
        id: `offline_${SHOP}`,
        shop: SHOP,
        state: "",
        isOnline: 0,
        scope: "read_products",
        accessToken: "shpat_token_of_the_victim_shop",
        expires: Date.now() + 50 * 60 * 1000,
        refreshToken: "refresh-token",
        refreshTokenExpires: Date.now() + 80 * 24 * 60 * 60 * 1000,
      },
    ],
  ]);
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const statement = {
        bind(...bound: unknown[]) {
          args = bound;
          return statement;
        },
        async first() {
          if (!/FROM sessions WHERE id = \?/.test(sql)) throw new Error(`unexpected: ${sql}`);
          return rows.get(String(args[0])) ?? null;
        },
        async all() {
          return { results: [...rows.values()].filter((r) => r.shop === args[0]) };
        },
        async run() {
          return { success: true };
        },
      };
      return statement;
    },
  };
}

let authenticate: typeof import("./shopify.server").authenticate;

beforeAll(async () => {
  const g = globalThis as Record<string, unknown>;
  g.shopifyAppInstance = undefined;
  g.shopifyEnv = {
    SHOPIFY_API_KEY: API_KEY,
    SHOPIFY_API_SECRET: API_SECRET,
    SHOPIFY_APP_URL: APP_URL,
    SCOPES: "read_products",
  };
  g.shopifyDb = sessionsD1();
  ({ authenticate } = await import("./shopify.server"));
});

function bearer(path: string, token: string): Request {
  return new Request(`${APP_URL}${path}`, {
    headers: { authorization: `Bearer ${token}` },
  });
}

async function outcome(run: () => Promise<string>): Promise<string> {
  try {
    return await run();
  } catch (thrown) {
    if (thrown instanceof Response) return `Response ${thrown.status}`;
    return `threw ${thrown instanceof Error ? thrown.constructor.name : typeof thrown}`;
  }
}

const admin = (token: string) =>
  outcome(async () => {
    const { session } = await authenticate.admin(bearer("/app", token));
    return `authenticated as ${session.shop}`;
  });

const ADMIN_CLAIMS = { iss: `https://${SHOP}/admin`, dest: `https://${SHOP}` };

// Correctly signed, but not issued by the shop's admin.
const NOT_ADMIN: Array<[string, Record<string, unknown>]> = [
  [
    "whose issuer is the shop's checkout, not its admin",
    { iss: `https://${SHOP}/checkouts`, dest: `https://${SHOP}` },
  ],
  [
    "whose issuer is another Shopify surface",
    { iss: "https://shopify.com/authentication/1", dest: `https://${SHOP}` },
  ],
  ["with no issuer at all", { dest: `https://${SHOP}` }],
  [
    "issued by a different shop's admin",
    { iss: "https://attacker-shop.myshopify.com/admin", dest: `https://${SHOP}` },
  ],
  [
    "whose destination is not a bare shop origin",
    { iss: `https://${SHOP}/admin`, dest: `https://${SHOP}/checkouts/abc` },
  ],
  [
    "whose destination has no scheme",
    { iss: `${SHOP}/checkouts`, dest: SHOP },
  ],
];

describe("authenticate.admin session-token claims", () => {
  it("accepts a token issued by the shop's admin", async () => {
    expect(await admin(await signToken(ADMIN_CLAIMS))).toBe(`authenticated as ${SHOP}`);
  });

  it.each(NOT_ADMIN)("rejects a correctly signed token %s", async (_label, claims) => {
    expect(await admin(await signToken(claims))).toBe("Response 401");
  });

  it("rejects a token signed with another secret", async () => {
    const token = await signToken(ADMIN_CLAIMS);
    const forged = `${token.slice(0, token.lastIndexOf("."))}.${b64url("not-the-signature")}`;
    expect(await admin(forged)).toBe("Response 401");
  });
});
