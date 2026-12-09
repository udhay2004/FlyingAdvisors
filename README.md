# Flying Advisors

The flyingadvisors.com one-page site: a solid black header, full-bleed
photography with slow-scroll motion, the quote form, and every section of the
original design. Built with Vite, TypeScript, GSAP and Lenis; no framework.

The original design mockup is kept, unchanged, in `design-reference/`.

```
index.html               all page markup, section by section
src/main.css             all styles; tokens (colours, type, spacing) at the top
src/main.ts              smooth scroll (Lenis), hero intro, slow-scroll photos, reveals, menu
src/forms.ts             quote form (Fly/Buy/Sell), contact form, FAQ
src/config.ts            form endpoints, phone/WhatsApp number, motion settings
scripts/build-images.mjs generates responsive image variants (sharp)
scripts/build-logo.mjs   converts the logo for dark backgrounds
public/assets/           photos, fleet images, logo (sources + generated variants)
.github/workflows/       GitHub Pages deployment
design-reference/        original design mockup (not deployed)
```

## Page order

1. Hero: "The art of arriving differently." on the left, the "How may we
   serve you?" quote form on the right (stacked on tablets and phones)
2. Memberships bar
3. Photo section: "Tell us where you are. We will take it from there."
4. Photo section: operators ("We operate aircraft and want better utilisation.")
5. "A typical broker knows a few operators..." with the network map (no photo)
6. Services, fleet, empty legs, guarantee of care, sales, beyond the first
   flight, FAQ, contact, footer

## Run

```
npm install
npm run images   # build image variants
npm run dev      # http://localhost:5173
npm run build    # production build in dist/
```

Requires Node.js 20 or newer.

## Hosting on GitHub Pages

The repo deploys itself: `.github/workflows/deploy.yml` builds the site and
publishes it to GitHub Pages on every push to `main`.

1. Create an empty repository on GitHub (no README, no .gitignore).
2. Push this folder to it:

   ```
   git remote add origin https://github.com/<your-account>/<repo-name>.git
   git push -u origin main
   ```

3. On GitHub: **Settings → Pages → Build and deployment → Source: GitHub
   Actions**. Then open the **Actions** tab and re-run the workflow (or push
   any change).
4. The site goes live at `https://<your-account>.github.io/<repo-name>/`.
   The build uses relative paths, so it works at that address, at the root of
   a domain, or on a custom domain.

**Custom domain (flyingadvisors.com):** Settings → Pages → Custom domain,
then add the DNS records GitHub shows you at your domain registrar.


## Photos

Put 3840px-wide JPGs in `public/assets/photos/`, then run `npm run images`:

| File            | Used in                                  |
| --------------- | ---------------------------------------- |
| `hero.jpg`      | Hero                                     |
| `arrive.jpg`    | "Tell us where you are"                  |
| `operators.jpg` | Operator section                         |

Each photo's crop point is set with `--focus` in `main.css`
(`.photo--hero`, `.photo--arrive`...), with separate values for phones.

## Placeholders still in the copy

Empty-leg `[Date]`, `[Seats]` and `[Price]`. Search `index.html` for `[` to find them all.

## Inner pages (services, aircraft, about, contact, FAQ, legal)

All copy for these pages lives in `content/pages.mjs`. `npm run build` runs
`scripts/build-pages.mjs` after Vite, which writes each page as static HTML
into `dist/` and regenerates `dist/sitemap.xml`.

- To add a page, add an object to `content/pages.mjs`. It gets a sitemap entry
  automatically. Link to it from at least one other page.
- These pages exist only in the build, not under `npm run dev`. To check them,
  run `npm run build`, then `npx vite preview`.

## Config (`src/config.ts`)

- Forms: both forms (quote and contact) post to the site's own server,
  `server.mjs`, at `/api/enquiry`, which emails each lead straight to the
  inbox. Set one of these as Railway variables (never in the code; see
  `.env.example`):

  ```
  # A: the company mailbox over SMTP (Railway Pro plan only)
  SMTP_USER=concierge@flyingadvisors.com
  SMTP_PASS=<Zoho app password>
  # B: any Railway plan, a free Resend key (used instead of SMTP when set)
  RESEND_API_KEY=re_...
  # optional
  LEADS_TO=concierge@flyingadvisors.com
  ```

  If neither is set, the forms show "That did not go through" and the lead is
  written to the Railway logs instead.

  `server.mjs` also serves the site, with the same headers, caching, clean
  URLs and real 404s the old `Caddyfile` had (kept for reference, no longer
  used once `npm start` exists). Run it locally with `npm run build && npm start`.
- Bot protection: both forms can show a Cloudflare Turnstile "I am human"
  check (`src/captcha.ts`, loaded only when a form is near the screen). In
  Cloudflare → Turnstile → Add widget (hostname `flyingadvisors.com`, mode
  Managed), then add **both** Railway variables and redeploy:

  ```
  VITE_TURNSTILE_SITE_KEY=0x...   # public, read at build time
  TURNSTILE_SECRET_KEY=0x...      # server.mjs refuses leads without a valid token
  ```

  With neither set, the check is off and the forms work as before. Never set
  only the secret: every lead would be refused. The hidden `botcheck`
  honeypot and the per-IP rate limit stay on regardless.
- `SIMULATE_SUBMIT`: `true` fakes a successful send for testing without email.
- `LENIS_LERP`: scroll glide. `SLOW_SCROLL`: how far each photo lags behind
  the page (0.4 = moves at 60% of page speed).

## Logo

`public/assets/brand/logo-source.jpg` is the supplied logo (gold on black).
Run `node scripts/build-logo.mjs` to regenerate the transparent versions:
`fa-mark` (emblem, header), `fa-logo` (full lockup, footer) and the favicons.

If the logo changes again, give the output files **new names** (and update
`index.html`): Cloudflare caches images for hours, so reusing a file name can
keep showing the old logo.

## Fleet card images

Each fleet card takes a portrait image of the aircraft on a dark background
(about 900px wide is plenty). Save it as `public/assets/fleet/<name>.png`, `.webp` or
`.jpg` and run `npm run images`. Names: `turboprop`, `very-light-jet`, `light-jet`, `midsize-jet`,
`super-midsize-jet`, `heavy-jet`, `ultra-long-range`, `vip-airliner`. In
`index.html`, swap that card's `fleet-card__media--empty` div for a `<picture>`
copied from the Turboprop card, changing the file name.
