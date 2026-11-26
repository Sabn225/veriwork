# VeriWork redesign: landing page, app workspace and auth screens

A full visual and structural redesign in the direction you asked for: premium modern SaaS, clean minimalism and soft glass surfaces, a light theme and a purpose-built dark theme, English and Vietnamese throughout, layouts checked from 360 px to 1440 px. It is still JavaScript/JSX on the App Router with plain CSS: no TypeScript, no Tailwind, no new dependency, and the routing approach is unchanged.

## Installing

This zip has the same shape as the one you sent: `CHANGES.md` and `src/` (105 files: 66 new, 36 changed, 3 unchanged but included so nothing is missing). Unzip it into your project root so the files merge into `src/app`, `src/components` and `src/lib`.
**Merge, do not replace**: do not delete your existing `src/` first. If your project has no `src/` folder, move the contents of `src/` up one level; every import is relative, so nothing else changes.

- No new dependencies (Next 16.4.6 and React 19.3.1, as in your `package.json`). Nothing in `/public` is touched.
- The pages use two images from your `/public`: `/logo-icon.png` and `/cta-image.png`. If either file is missing, a drawn mark or a soft placeholder is shown instead of a broken image. (`/public` was not in the zip, so I tested with stand-in images.)
- The zip you sent did not contain `components/app/*`, although its CHANGES.md listed those files, so they are written fresh here. If you have your own copies, these replace them.

## Read this first: what is and is not connected

| Area | State |
|---|---|
| Landing page | Finished. Real content only: no invented testimonials, partner logos, user counts, certifications or statistics. |
| Auth screens (log in, sign up, forgot password, reset password) | **UI finished, backend not connected.** Every form calls one file, `lib/auth.js`. Until you implement it, each form shows an honest "not connected" message. Nothing signs anyone in, creates an account or sends an email, and no screen shows a success state that did not happen. |
| App pages (dashboard, projects, services, profile, trust, settings) | **UI finished, running on clearly labelled sample data held in memory.** Everything works inside the open tab (add, edit, save, apply, pause, ...) and resets on a full page reload; it survives navigating between pages. A "Sample data" strip sits under the top bar while `APP_PREVIEW = true` in `lib/siteConfig.js`. |
| Route protection | **Not done.** The workspace pages are open to anyone. Add a server-side session check in `app/(app)/layout.jsx` (there is a TODO). Nothing stored in the browser (localStorage) is authentication, and none of it should be treated as such. |
| Trust Score and verification | Illustrative. No score is calculated; "Request verification" only changes a label in the browser; the reference code is a sample and opens nothing; identity verification is shown as "not available yet". The pages say so. |
| Notifications | Sample items in the bell. Reading, "mark all as read" and clearing work locally; nothing is received from a server. |
| Hero video | No file was supplied, so the hero shows no video and no placeholder. See "Replacing the hero video". |

## Before you drop it in

**Routes.** The routes are `/`, `/dashboard`, `/projects`, `/services`, `/profile`, `/trust`, `/settings`, `/login`, `/signup`, `/forgot-password` and `/reset-password`. If your project already has a page at any of these paths, Next will refuse to build ("two parallel pages resolve to the same path"). Keep your logic: move the new markup into your page, or delete the new `page.jsx` and keep yours. The routes that hide the marketing navbar and footer are listed in `BARE_ROUTES` in `lib/siteConfig.js`; any other route keeps them.

**Translations.** `lib/dictionary.js` now merges nine small per-area dictionaries and has **615 keys per language** with exact en/vi parity. **147 of your original 360 keys no longer exist**, because the components that used them were replaced: the footer Company/Legal/Social copy, the community placeholder, the old hero button and video-placeholder copy, a few old nav/form/common keys, and the old dashboard, profile, projects, services, trust and settings copy (by prefix: `dash.` 17, `prof.` 25, `pj.` 13, `svc.` 16, `ts.` 15, `set.` 25, `footer.` 13, `nav.` 7, `community.` 4, and a handful of others). The home-page keys (`step*`, `value*`, `cred.*`) are kept. A `t('old.key')` in code that is not in this zip will show the key text (and log a warning in development). If you still need one, copy it from your old dictionary into `lib/dictionary.site.js`.

**`lib/LanguageContext.jsx` is rewritten**, API-compatible (`{ language, changeLanguage, t, LANGUAGES }`, same `veriwork-lang` key). New: `t('key', { name })` fills `{name}` placeholders; the choice is mirrored on `<html lang>`; it is built on `useSyncExternalStore`, so the first client render matches the server. (An earlier CHANGES.md said this file was unchanged. It is not.)

## Connecting your backend

1. **`lib/auth.js`** is the only file the auth screens and Settings → Security / Delete account call: `signIn`, `signUp`, `requestPasswordReset`, `resetPassword`, `changePassword`, `deleteAccount`, `signOut`. Replace each body with your API call (an example is in the file). Throw `withCode('INVALID_CREDENTIALS' | 'EMAIL_TAKEN' | 'INVALID_TOKEN')` to get a specific translated message; anything else shows a generic one. Log in and sign up go to `/dashboard` only after the call resolves. Compared with your file, `deleteAccount` is new and one comment changed; nothing else.
2. **Sample data to real data**: `lib/sampleApp.js` (profile, services, applications, activity, trust factors, notifications) and `lib/sampleProjects.js` (listings). `components/app/AppState.jsx` is the in-memory store; its reducer actions (`add`, `update`, `remove`, `toggleSaved`, `apply`, `withdraw`, `pref`, ...) are where API calls belong.
3. Set `APP_PREVIEW = false` in `lib/siteConfig.js` to remove the preview strip and the preview note on the auth screens.
4. Add the **session guard** in `app/(app)/layout.jsx`, and keep real authorization on the server.
5. Password-reset emails should link to `/reset-password?token=...`. Without a token the page offers "Request a new link" instead of a form.

## What changed, and how it is laid out

- **Design tokens** (`app/globals.css`): colours, radii, shadows, spacing steps, type sizes and the focus ring are CSS variables. The primary blue is now `#1765F5` (was `#3268F5`) on a light, airy palette, with a separately designed dark palette under `[data-theme="dark"]` (not an inversion). Inter is the only typeface, loaded with the same Google Fonts `<link>` your layout already used, now with the optical-size axis. `prefers-reduced-motion` is honoured in one place.
- **Shared UI kit** (`components/ui/`, styles in `app/ui.css`): Button, Badge, Alert, Avatar, Dropdown, Modal, Tabs, Toast, Skeleton, EmptyState, Progress, Switch, SearchBox, SafeImage, PasswordStrength, Logo, SkipLink and an inline Icon set (`iconData.js`, so no icon dependency). Pages compose these instead of repeating markup.
- **Landing** is a server page (`app/page.jsx`) built from section components in `components/landing/` (Hero, Categories, Why, Credential, Trust, Cta) plus `HowItWorks` and `ProjectExplorer`. The header (`Navbar` and `landing/NavDrawer`) has pill navigation with "Find Projects" and "Why VeriWork" dropdowns, search, language, theme, Log In and Sign Up. The hero search goes to `/projects?q=...`; category cards go to `/projects?category=...`. Every link on the page resolves to a route or an anchor that exists.
- **Workspace** (`components/app/`): `AppShell` (collapsible sidebar, mobile drawer, header with breadcrumbs, search, notifications, theme, language and user menu), `AppState` (in-memory store and provider), `navConfig.js` (one list that feeds the sidebar, drawer and breadcrumbs), and shared `Dialog`, `FormDialog`, `Tabs` and `Common` pieces.
- **Projects filters live in the URL** (`?q=&category=&sort=&tab=&project=`) through `components/app/useUrlParams.js`, so a filtered view or an open project can be linked and the back button behaves.
- **Auth** (`components/auth/`): `AuthShell` split layout, `AuthParts` (notes, success states), `useAuthForm` (validation, busy and failure state, focus moves to the first invalid field), `authErrors.js` (error code to translated message).
- **i18n**: `lib/dictionary.js` merges `dictionary.site|ui|auth|app|dashboard|projects|services|profile|trustscore|settings.js`, each with matching `_EN` and `_VI` objects. The merged dictionary is checked for parity and for missing or unused keys (see "What was tested").
- **Theme** (`lib/theme.js`): one store for Light / Dark / System, used by the header toggle and Settings → Appearance. The inline script in `layout.jsx` is unchanged and still sets the theme before first paint, so there is no flash.
- **Page titles**: pages are client components (they use `t()`), so they cannot export `metadata`; `lib/usePageTitle.js` sets a translated `document.title` and re-applies it if Next's own metadata update replaces it. The home page's server-sent title is the English one in `layout.jsx`; `components/landing/HomeTitle.jsx` translates it once the visitor's language is known.
- **Server vs client**: layouts and `app/page.jsx` are server components. Anything that reads language, theme, state or the URL, or handles events, is a `"use client"` component.
- **CSS**: tokens and primitives in `app/*.css`; each workspace page has its own co-located file (`dashboard.css`, `projects.css`, ...) with a prefix of its own (`dash-`, `pj-`, `svc-`, `prof-`, `ts-`, `set-`; the landing uses `lp-`), so styles do not leak between pages.

## Files

**New (66)**

| File(s) | Purpose |
|---|---|
| `app/(app)/{dashboard,projects,services,profile,trust,settings}/*.css` | One co-located stylesheet per workspace page |
| `components/Providers.jsx` | Language and toast providers, in one place (the workspace adds its own `AppState` in `(app)/layout.jsx`) |
| `app/not-found.jsx`, `components/NotFoundView.jsx` | A branded, translated 404 page inside the normal site layout (replaces Next's plain default) |
| `components/ui/*` (19 files) | The UI kit listed above |
| `components/landing/{Hero,HeroCard,Categories,Why,Credential,Trust,Cta,NavDrawer,HomeTitle}.jsx`, `data.js`, `navData.js` | Landing sections, mobile drawer, the translated home-page tab title, and the single list of header/footer destinations |
| `components/app/{AppShell,AppSidebar,AppHeader,AppBreadcrumbs,NotificationCenter,UserMenu,AppState,Common,Dialog,FormDialog,Tabs}.jsx` | Workspace shell, in-memory state, dialogs |
| `components/app/{navConfig,projectUtils,useUrlParams}.js` | Navigation list, project helpers, URL-backed state |
| `components/auth/{AuthParts.jsx,useAuthForm.js}` | Shared auth pieces and form hook |
| `lib/dictionary.{site,ui,auth,dashboard,projects,services,profile,trustscore,settings}.js` | en/vi copy, one file per area |
| `lib/theme.js`, `lib/text.js` | Light / Dark / System theme store; accent-insensitive search text (`fold`: "nguyen" finds "Nguyễn") and date formatting |

**Changed (36)**

| File(s) | Change |
|---|---|
| `app/globals.css`, `app/ui.css` | New token set (light + dark), base styles, UI-kit styles |
| `app/layout.css`, `app/landing.css` | Marketing header/footer, 404 page, and landing sections |
| `app/app.css`, `app/auth.css` | Workspace shell and shared workspace patterns; auth split layout |
| `app/layout.jsx` | Wraps children in `Providers` and `SiteChrome`; `viewport` theme colours; Inter optical-size link; `data-scroll-behavior="smooth"`; page titles now come from pages. The pre-paint script is unchanged |
| `app/page.jsx` | Composes the landing sections (and `HomeTitle`) |
| `app/(app)/{dashboard,projects,services,profile,trust,settings}/page.jsx` | The six workspace pages, rebuilt |
| `app/(auth)/{login,signup,forgot-password,reset-password}/page.jsx` | The four auth screens, rebuilt |
| `components/Navbar.jsx`, `Footer.jsx`, `SiteChrome.jsx` | New header with dropdowns, scrollspy and skip link; footer of real links only; chrome hidden on `BARE_ROUTES` |
| `components/HowItWorks.jsx`, `ProjectExplorer.jsx`, `HeroVideo.jsx` | Redesigned; the video appears only when `HERO_VIDEO.src` is set |
| `components/ThemeToggle.jsx` | Now a thin button over `lib/theme.js`; same storage key; still follows changes made in Settings |
| `components/LangSwitch.jsx` | Rebuilt on the shared `Dropdown` (arrow keys, Escape returns focus); same language store and key |
| `components/Field.jsx` | Same props and accessibility wiring, plus `icon`, `end`, `strength` (password meter), `size`, `className`; the password show/hide button is now an icon inside the field |
| `components/auth/AuthShell.jsx`, `authErrors.js` | Split layout; error-code mapping |
| `lib/LanguageContext.jsx` | Rewritten, same API (see above) |
| `lib/auth.js` | `deleteAccount` added; comment updated |
| `lib/dictionary.js`, `lib/dictionary.app.js` | Merge point for the per-area dictionaries; shell/app copy |
| `lib/sampleApp.js` | Sample data reworked for the new pages; adds `NOTIFICATIONS` for the bell |
| `lib/siteConfig.js` | Comment only: the hero shows nothing until `src` is set |
| `lib/usePageTitle.js` | Re-applies the title after Next's metadata update |

**Unchanged but included:** `app/(app)/layout.jsx`, `app/(auth)/layout.jsx`, `lib/sampleProjects.js`.

## Preserved

- Theme system: pre-paint script, `veriwork-theme` key, OS preference fallback.
- Language system: `veriwork-lang` key, `useLanguage()` API.
- The route structure and route groups `(app)` and `(auth)`; the `lib/auth.js` contract.
- The tilted, gently floating credential card in the hero, and `prefers-reduced-motion` handling (all animation and transition effectively stops for people who ask for reduced motion).

## Removed (say so if you want any restored)

- Footer **Company / Legal columns and social links**. Their targets were bare anchors (`#about`, `#privacy`, `#linkedin`, ...) that went nowhere. Add them in `components/landing/navData.js` once real pages exist.
- The **community placeholder** section and the "coming soon" video placeholder. The hero now shows nothing in that spot until a video is configured.
- The float animation on the CTA image. The image is now static; motion is limited to the hero card and small hover/press transitions.
- The 147 translation keys whose components were replaced (see "Before you drop it in").

## Replacing the hero video

Put the file in `/public/media/` and set `HERO_VIDEO = { src: '/media/hero.mp4', poster: '/media/hero-poster.jpg' }` in `lib/siteConfig.js`. A "Watch the video" button then appears under the hero search and plays it in a dialog.

## Behaviour worth knowing

- **Verified vs self-declared** is a label plus a shape (check / dashed ring / half ring), never colour alone. Entries you add start as self-declared. "Request verification" moves an entry to "In review"; nothing in this preview reviews it. Verified and in-review entries cannot be edited.
- **Profile photo** is a local preview only (not uploaded).
- **Forgot password** shows the same neutral message whether or not an account exists, and only after the request call resolves.
- **Settings → Appearance** has Light / Dark / System. System follows the OS live and removes the saved choice.
- **Sidebar** collapse state is remembered (`veriwork-sidebar`); the mobile drawer closes on navigation and Escape.
- **Links typed into portfolio items** are only rendered as links when they are `http(s)`.
- **Everything the browser stores** is a per-device convenience (theme, language, sidebar). None of it is a session.

## What was tested

Everything below was run against the final code. Browser runs used Chromium through Playwright with axe-core 4.10.2 (WCAG 2.0, 2.1 and 2.2 A/AA rules plus best practices), against the production build (`next start`) unless stated.

**Static checks**

- `eslint .` is clean, also with the unused-variable rule switched on. `next build` succeeds (all 11 routes plus the 404 page are prerendered).
- Translations: 615 keys in each language, no drift between en and vi, every `t('...')` call resolves. A second, stricter check also follows keys listed in data arrays and built as `` `${id}.title` ``, and confirms that no key that was removed from your original dictionary is still referenced.

**Layout and accessibility matrix: 320 of 320 clean.** 20 page states (home, the 404 page, the four auth screens with and without a reset token, dashboard, projects in its default, saved, applications and open-dialog states, services, profile, trust, and all five settings tabs) at 1440, 1024, 768 and 360 px, in light and dark, in English and Vietnamese. Each state was checked for axe violations, horizontal overflow (including content clipped by `overflow: hidden`), tap targets under 24 px, unnamed controls, missing or broken images, empty headings, heading and landmark counts, console and network errors, and visible raw translation keys.

**Open states: 180 of 180 clean.** The same checks with things open, at 1440 and 360 px, in both themes and languages: add-experience and add-service dialogs showing their error summary, the project dialog, account menu, notification panel, language menus, Find Projects dropdown, mobile menu and workspace drawers, collapsed sidebar, the password form (errors, strength meter, mismatch, "not connected"), the delete-account dialog, and the error and "not connected" states of log in, sign up, forgot password and reset password. This pass found one real problem (three text buttons in the notification panel were 21 px tall); it is fixed.

**Interaction suites: 235 of 235 pass**, run against the production build and again against `next dev` (the only mode that reports hydration mismatches, missing-translation warnings and invalid DOM nesting). They cover: add, edit and remove profile entries, request verification, skills, photo preview; save, apply and withdraw with the URL kept in sync; services create, edit and pause; settings tabs, theme, language, reset, password form and delete account; all four auth forms (validation, focus on the first error, "not connected" handling); dialog focus trap, Escape and focus return; keyboard use of tabs and dropdowns; mobile drawers; skip link; account menu; notification panel; the nav's current-section highlight; every internal link on the home page resolves and the page has no external links.

**Also run**

- Dev-mode console check of every route in English/light at 1440 px and Vietnamese/dark at 360 px: 40 of 40 visits logged nothing, and the dev server logged no missing-translation warning.
- Auth success paths (successful log in and sign up, taken email, wrong password, neutral forgot-password message, expired reset token): 10 of 10 pass against a **temporary test stub** that replaced `lib/auth.js` for the run. The shipped file was restored byte for byte. This shows the screens handle a real response; it is not a backend.
- No flash: with dark and Vietnamese saved, `<html>` already has the dark theme, the language and the dark background at `DOMContentLoaded`, before React runs.

**Not tested:** your real `/public` folder and any pages already in your project; any real backend or real sign-in; Safari and Firefox (Chromium only); real phones and tablets (emulated viewports only); screen readers (axe and keyboard checks only, no NVDA or VoiceOver run); the hero video (no file was supplied); performance scores. The Vietnamese copy was written for this redesign and should be read by a native speaker before launch.

## Known limitations

- The saved language is applied right after hydration, so a Vietnamese visitor can see English for a moment on first load. Reading the language from a cookie on the server would remove that.
- Fonts come from a Google Fonts `<link>` (as in your original layout). `next/font` is the better long-term choice, but the build sandbox here cannot reach Google, so I could not verify it.
- Sorting projects by budget compares the numbers as they are, so hourly and fixed-price amounts are mixed.
- In production Chrome may log a "preloaded but not used" note for the landing stylesheet on workspace pages; it comes from Next's link prefetching and is harmless.
