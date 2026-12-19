import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'astro/config';
import cloudflare from '@astrojs/cloudflare';
import react from '@astrojs/react';
import { remarkReviewCharts } from './src/lib/review/chartBlocks.ts';
import { remarkGlossaryLinks } from './src/lib/review/glossaryLinks.ts';

// The theme-init script is inlined into <head> via set:html (see Layout.astro)
// so it runs before first paint without a render-blocking network request.
// Strict CSP has no 'unsafe-inline' for scripts, so pin this exact inline body
// with its own SHA-256 hash, computed here from the same file that gets inlined.
// Keeping it derived means editing theme-init.js cannot desync the hash.
const themeInitSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/theme-init.js', import.meta.url)),
  'utf8',
);
const themeInitHash = `sha256-${createHash('sha256').update(themeInitSource).digest('base64')}`;

// Same approach for the sort preference script (persist/restore), inlined via
// set:html by the SortPrefRestore component. Derived from the same file that
// gets inlined, so editing it cannot desync the CSP hash.
const sortPrefSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/sort-pref-restore.js', import.meta.url)),
  'utf8',
);
const sortPrefHash = `sha256-${createHash('sha256').update(sortPrefSource).digest('base64')}`;

// Same approach for the vote dashboard's filter/sort script, inlined via set:html
// on /vote. Derived from the same file that is inlined so editing it cannot desync
// the CSP hash.
const voteFiltersSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/vote-filters.js', import.meta.url)),
  'utf8',
);
const voteFiltersHash = `sha256-${createHash('sha256').update(voteFiltersSource).digest('base64')}`;

// The voting-record filter + "show more" script, inlined via set:html on /vote.
// Derived from the inlined file so editing it cannot desync the CSP hash.
const voteRecordSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/vote-record.js', import.meta.url)),
  'utf8',
);
const voteRecordHash = `sha256-${createHash('sha256').update(voteRecordSource).digest('base64')}`;

// The app-icon badge sync script, inlined via set:html on every page in Layout.
// Derived from the same file that is inlined so editing it cannot desync the hash.
const badgeSyncSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/badge-sync.js', import.meta.url)),
  'utf8',
);
const badgeSyncHash = `sha256-${createHash('sha256').update(badgeSyncSource).digest('base64')}`;

// The legacy vote-anchor hop on DRep profiles (jumps #vote-<id> links to the
// votes tab). Derived from the inlined file so editing it cannot desync the hash.
const voteAnchorSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/profile-vote-anchor.js', import.meta.url)),
  'utf8',
);
const voteAnchorHash = `sha256-${createHash('sha256').update(voteAnchorSource).digest('base64')}`;

// The profile activity-tab enhancement (in-place panel swap instead of a full
// reload). Derived from the inlined file so editing it cannot desync the hash.
const activityTabsSource = readFileSync(
  fileURLToPath(new URL('./src/scripts/profile-activity-tabs.js', import.meta.url)),
  'utf8',
);
const activityTabsHash = `sha256-${createHash('sha256').update(activityTabsSource).digest('base64')}`;

export default defineConfig({
  site: 'https://dreptalk.com',
  output: 'server',
  adapter: cloudflare({
    // imageService 'compile' avoids requiring a Cloudflare Images binding at
    // runtime. The adapter 13 default changed to 'cloudflare-binding', which we
    // do not use; 'compile' keeps image handling self-contained in the build.
    imageService: 'compile',
    // Point Astro's built-in session store at our existing SESSIONS KV instead
    // of letting the adapter inject a separate default 'SESSION' binding. Our
    // own auth layer also uses SESSIONS; sharing the namespace is fine.
    sessionKVBindingName: 'SESSIONS',
  }),
  integrations: [react()],
  markdown: {
    // The content store caches rendered entries keyed on their source file, so a
    // change to these plugins alone never re-renders them. `npm run build` deletes
    // the store first, which also covers a build cache that restores node_modules.
    remarkPlugins: [remarkReviewCharts, remarkGlossaryLinks],
  },
  // The registration page moved from /drep (too close to /dreps and the on-chain
  // /drep/<hash>.json documents) to /register-drep. Redirect so old links hold.
  redirects: {
    '/drep': '/register-drep',
    // German aliases for the legal pages, which live under their English names.
    '/impressum': '/imprint',
    '/datenschutz': '/privacy',
  },
  vite: {
    // Both the server and the browser bundle keep the Evolution SDK and its
    // effect runtime in one chunk. Left to itself, the bundler split the SDK
    // across two chunks that import each other (the SDK's network presets
    // landed in the drepTx chunk, which in turn needs the SDK's effect helpers).
    // Whether that cycle breaks depends on which chunk loads first: /ga/new/
    // loaded the SDK chunk first and crashed with "dual is not a function", on
    // the server at startup and in the browser on hydration. One chunk has no
    // cycle to break. Every page using the SDK loaded both halves anyway, so the
    // browser downloads no more than before. The prerender and astro
    // environments do not bundle the SDK and stay untouched.
    plugins: [
      // Astro 7.4 points the dev dependency scanner at every src/**/*.ts file,
      // tests included. The devnet test helpers import @evolution-sdk/devnet,
      // whose dockerode/ssh2 tree ships native .node binaries the scanner
      // cannot load, so `astro dev` dies before serving. Test-only files never
      // run in the app, so leave them out of the scan.
      {
        name: 'skip-test-files-in-dep-scan',
        apply: 'serve',
        configEnvironment() {
          const src = fileURLToPath(new URL('./src/', import.meta.url));
          return {
            optimizeDeps: {
              entries: [
                `!${src}**/*.test.{ts,tsx}`,
                `!${src}**/__devnet__/**`,
                `!${src}**/__fixtures__/**`,
              ],
            },
          };
        },
      },
      {
        name: 'evolution-sdk-single-chunk',
        apply: 'build',
        // Per environment, not the global config: Astro builds all
        // environments from one Vite builder, so a global build option (or a
        // check on isSsrBuild) would reach every environment.
        configEnvironment(name) {
          if (name !== 'ssr' && name !== 'client') return;
          return {
            build: {
              rolldownOptions: {
                output: {
                  codeSplitting: {
                    groups: [{ name: 'evolution-sdk', test: /node_modules[\\/](@evolution-sdk|effect)[\\/]/ }],
                  },
                },
              },
            },
          };
        },
      },
      // Dev only: with nodejs_compat and our compatibility date, workerd serves
      // its native node:console module, whose createTask exists but throws
      // "not implemented". Once any dependency imports node:console, the global
      // console carries that method too. React's development build calls
      // console.createTask while it loads, so the next module reload after such
      // an import (a dependency re-optimize, for example) crashes the whole dev
      // worker, the rate limiter Durable Object included. Production runs
      // React's production build, which never calls it, so this plugin applies
      // to the dev server only and the deploy config stays untouched. The shim
      // loads node:console itself first, or a later import would bring the
      // throwing method back. Without createTask React takes its plain path.
      {
        name: 'dev-console-create-task',
        apply: 'serve',
        resolveId(id) {
          if (id === 'virtual:dev-console-create-task') return '\0virtual:dev-console-create-task';
        },
        load(id) {
          if (id !== '\0virtual:dev-console-create-task') return;
          return [
            "import 'node:console';",
            'try {',
            "  console.createTask?.('probe');",
            '} catch {',
            '  console.createTask = undefined;',
            '}',
          ].join('\n');
        },
        // Prepended on the entry's first line so its line numbers stay intact.
        transform(code, id) {
          if (!/[\\/]src[\\/]worker\.ts$/.test(id)) return;
          return { code: `import 'virtual:dev-console-create-task';${code}`, map: null };
        },
      },
    ],
    // Pin React to a single instance. Astro's React islands load the renderer's
    // React through Vite's optimized deps (the ?v= query), while a component's
    // own `import { useState } from 'react'` can resolve to a second,
    // non-optimized copy when Vite re-optimizes mid-session (e.g. after editing
    // source files during `npm run dev`). Two React copies means an island's
    // useState reads a null dispatcher and the island crashes on hydration
    // ("Cannot read properties of null (reading 'useState')"), so it silently
    // disappears. dedupe forces one copy; optimizeDeps.include keeps React
    // pre-bundled consistently so renderer and islands share it. The production
    // build is unaffected (Rollup already bundles a single React).
    resolve: { dedupe: ['react', 'react-dom'] },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-dom/client', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
    },
    // The SSR dep optimizer runs a separate pass (deps_ssr). If it discovers
    // react-dom/server only on the first SSR request, it re-optimizes mid-flight
    // and the in-flight chunk URLs 404 ("file does not exist ... in the optimize
    // deps directory"), plus React briefly splits into two copies (null
    // dispatcher). Pre-including the server-side React entrypoints bundles them at
    // startup so no mid-session re-optimize happens. Dev-only; the prod build is
    // unaffected.
    ssr: {
      optimizeDeps: {
        include: ['react', 'react-dom', 'react-dom/server', 'react/jsx-runtime', 'react/jsx-dev-runtime'],
      },
    },
  },
  security: {
    // Content Security Policy for SSR responses. With the Cloudflare adapter,
    // Astro emits the policy as a real Content-Security-Policy response header
    // (not a <meta>), auto-generating SHA-256 hashes for its bundled and inline
    // scripts, i.e. the React island hydration runtime. That keeps script-src
    // strict (no 'unsafe-inline') while the islands still hydrate.
    //
    // The remaining security headers are set in src/middleware.ts, because
    // public/_headers does not apply to Worker-rendered responses on Workers
    // Static Assets. The middleware also relaxes style-src to 'self'
    // 'unsafe-inline': Astro always hash-pins its inline <style> blocks, which
    // disables 'unsafe-inline' for styles and would block the app's pervasive
    // inline style="" attributes (style-src-attr is not an option, as Safari
    // does not support it). Only script-src needs to be strict.
    csp: {
      directives: [
        "default-src 'self'",
        "connect-src 'self' https://cloudflareinsights.com",
        "img-src 'self' data:",
        "font-src 'self'",
        "base-uri 'self'",
        "form-action 'self'",
        "frame-ancestors 'none'",
      ],
      scriptDirective: {
        // Override the default script-src sources: keep 'self' and also allow
        // the Cloudflare Web Analytics beacon origin. The per-build script
        // hashes are still appended automatically.
        //
        // 'unsafe-eval' is required for mobile wallet in-app browsers. Eternl on
        // iOS (and likely other mobile wallets) injects its CIP-30 provider via
        // eval/Function; a strict script-src without it blocks the injection, so
        // window.cardano never appears and login shows "no wallet detected" (only
        // on mobile, desktop extensions bypass page CSP via content scripts).
        // Confirmed on device: 'wasm-unsafe-eval' was not enough, full
        // 'unsafe-eval' is needed. This does NOT weaken inline-script protection:
        // the sha256 hashes below still gate inline <script>; 'unsafe-eval' only
        // permits eval/Function, never inline scripts.
        resources: ["'self'", 'https://static.cloudflareinsights.com', "'unsafe-eval'"],
        // Astro hashes its own bundled/inline scripts but not author is:inline
        // ones, so add the inlined script hashes explicitly.
        hashes: [themeInitHash, sortPrefHash, voteFiltersHash, voteRecordHash, badgeSyncHash, voteAnchorHash, activityTabsHash],
      },
    },
  },
});
