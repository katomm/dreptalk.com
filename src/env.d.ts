/// <reference path="../.astro/types.d.ts" />
/// <reference types="@cloudflare/workers-types" />

declare namespace App {
  interface Locals {
    /**
     * Authenticated user from the session cookie, or null if unauthenticated.
     * drepId is the user's own drep_id cached on the session (null = no drep_id;
     * undefined = legacy session predating the field, resolve via getSelfDrepId).
     */
    user: {
      id: string;
      roles: string[];
      drepId?: string | null;
      /**
       * Start of the session's absolute lifetime (Unix seconds), handed on to
       * a device this session approves for pairing.
       */
      lifetimeStart?: number;
    } | null;
    /**
     * Request-scoped memo of the signed-in header data (identity + unread
     * count); set and read via loadSessionHeader, never directly.
     */
    sessionHeader?: Promise<[import('./lib/forum/author.js').AuthorDescriptor, number]>;
    /** Request-scoped memo of the account menu's DRep groups link, read via myGroupsLink. */
    myGroups?: Promise<{ href: string; label: string } | null>;
  }
}

// Cloudflare runtime bindings exposed via `import { env } from 'cloudflare:workers'`.
// Adapter 13 / Astro 6 removed `Astro.locals.runtime.env`; `env` is typed against
// the global `Cloudflare.Env` interface, which we augment here.
//
// Every key the app reads is declared explicitly and there is deliberately no
// index signature, so a typo'd or undeclared binding fails the typecheck
// instead of compiling as `unknown`. Members stay optional on purpose: local
// dev and tests run with partial bindings, and the code null-checks each one
// at its point of use (serving a 503 rather than crashing). The workers-test
// env is typed separately (ProvidedEnv in src/lib/test-setup.workers.ts),
// where the bindings the tests provide are required rather than optional.
declare namespace Cloudflare {
  interface Env {
    DB?: D1Database;
    SESSIONS?: KVNamespace;
    RATE_LIMITER?: DurableObjectNamespace<import('./lib/rateLimiterDO.js').RateLimiter>;
    AVATARS?: R2Bucket;
    IMAGES?: import('./lib/dreps/avatarStore.js').ImagesLike;
    /** Static assets binding; the OG image routes read font files through it. */
    ASSETS?: Fetcher;
    /** gov-sync only (mainnet): service binding to the app worker, which serves
     *  the newest Governance Review edition for the review-announce phase. */
    SITE?: Fetcher;
    CARDANO_NETWORK?: string;
    /** Optional Koios secret for higher rate limits (app proxy + gov-sync). */
    KOIOS_API_KEY?: string;
    /** Local end-to-end tests only: a loopback Koios fixture server, honored on preprod only. */
    KOIOS_BASE_URL?: string;
    /**
     * Tessera serving backend for CIP-179 surveys, per network.
     * Non-empty = the surveys feature is on: gov-sync mirrors the linked
     * surveys and the app renders /c/surveys/ from D1. Empty or unset = off,
     * the sync phase is gated out and the category does not exist (unlisted,
     * /c/surveys/ a 404). Only gov-sync ever calls the URL; the app reads
     * presence alone, through surveysEnabled().
     */
    TESSERA_BACKEND_URL?: string;
    /**
     * Public origin of the Tessera browser app for this network, the survey
     * card's deep-link target ("open in Tessera"). Display-only: nothing is
     * fetched from it. The link is omitted when unset.
     */
    TESSERA_APP_URL?: string;
    /** Moderator allowlist: comma-separated `<stake_addr>:<role>` pairs. */
    MODERATORS?: string;
    VAPID_PUBLIC_KEY?: string;
    /** Secret on the app worker (test pushes) and gov-sync (dispatcher). */
    VAPID_PRIVATE_KEY?: string;
    /** Secret on the app worker (webhook route: replies, test sends) and gov-sync (dispatcher). */
    TELEGRAM_BOT_TOKEN?: string;
    /** Verifies inbound webhook requests actually come from Telegram. */
    TELEGRAM_WEBHOOK_SECRET?: string;
    /** Bot username used to build the t.me deep link, e.g. "DRepTalkBot". */
    TELEGRAM_BOT_USERNAME?: string;
    /** Chat id of the public group the bot moderates; unset disables the guard. */
    TELEGRAM_GROUP_CHAT_ID?: string;
    /** Secret JSON with the guard thresholds and patterns, see telegramGroupGuard.ts. */
    TELEGRAM_GROUP_GUARD?: string;
    /** Imprint/legal page contact data, set as vars so the repo stays address-free. */
    LEGAL_OPERATOR_NAME?: string;
    LEGAL_OPERATOR_ADDRESS?: string;
    LEGAL_RESPONSIBLE_PERSON?: string;
    LEGAL_CONTACT_EMAIL?: string;
    LEGAL_PHONE?: string;
    LEGAL_VAT_ID?: string;
    /** send_email binding for the contact form, which delivers to LEGAL_CONTACT_EMAIL. */
    EMAIL?: SendEmail;
    /** Sender address of the contact form, an address on the Email Sending subdomain. */
    CONTACT_FROM_EMAIL?: string;
    /** Public Turnstile site key of the contact form widget. Without it (or the secret) the form is unavailable. */
    TURNSTILE_SITE_KEY?: string;
    /** Secret: Turnstile secret key for siteverify, also the HMAC key of the contact form fill-time token. */
    TURNSTILE_SECRET_KEY?: string;
    /** Local dev only: '1' switches voting-power-origins to a fixture payload, bypassing Koios (astro dev SSR fetch hangs, see the DEV stub comment there). */
    PROVENANCE_STUB?: string;
    /**
     * Auth token for Pinata, used by the app worker to pin InfoAction metadata
     * and by the cron worker to collect unreferenced pins. The SAME token on
     * both, like KOIOS_API_KEY: Pinata's Files permission is one
     * None/Read/Write selector and uploading already requires Write, so no
     * token exists that can pin without also being able to delete. A second key
     * would have identical rights and buy only separate revocation. Split it if
     * Pinata ever ships a create-only tier.
     */
    PINATA_JWT?: string;
    /**
     * Pinata group the InfoAction anchors are uploaded into. The account is
     * shared with another project, so this group is what later proves a file is
     * ours to delete. Unset means uploads carry no group and can never be
     * garbage collected, which is the safe direction to fail.
     */
    PINATA_GOV_GROUP_ID?: string;
    /**
     * gov-sync only, secret: origin of the dedicated Pinata IPFS gateway
     * (https://<name>.mypinata.cloud) the anchor fetch tries before the public
     * gateways, which rate limit Cloudflare's shared egress. Needs
     * PINATA_GATEWAY_KEY as well, either one alone is ignored. Never sent to the
     * browser, logged, stored or linked: reader links keep the public gateway.
     */
    PINATA_GATEWAY_URL?: string;
    /** gov-sync only, secret: access token for PINATA_GATEWAY_URL, sent as x-pinata-gateway-token to that host only. */
    PINATA_GATEWAY_KEY?: string;
    /**
     * Secret: fine-grained GitHub token without permissions, read only on public
     * repositories. Lifts the release fetches out of the shared per-IP limit for
     * anonymous calls. Unset falls back to anonymous calls.
     */
    GITHUB_TOKEN?: string;
  }
}

// Astro's virtual module holding the scripts integrations run before an island
// hydrates (under astro dev, React's Fast Refresh setup). SearchTrigger.astro
// loads it ahead of the lazily imported palette.
declare module 'astro:scripts/before-hydration.js' {}
