import Providers from '../components/Providers';
import SiteChrome from '../components/SiteChrome';
import { LANGUAGES, fontHref } from '../lib/languages';
import './globals.css';
import './ui.css';
import './layout.css';
import './i18n.css';

// language code → [text direction, extra font stylesheet] for the script below
const LANG_SETUP = Object.fromEntries(LANGUAGES.map((l) => [l.code, [l.dir || 'ltr', l.font ? fontHref(l.font) : '']]));

// Runs before first paint: saved theme, else the OS preference. Also restores the saved language, its text direction and,
// for non-Latin scripts, starts loading that script's font. (lib/theme.js and lib/LanguageContext.jsx take over once React has loaded.)
const themeScript = `(function(){try{var d=document.documentElement,t=localStorage.getItem('veriwork-theme');if(t!=='light'&&t!=='dark'){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}d.setAttribute('data-theme',t);var l=localStorage.getItem('veriwork-lang'),s=${JSON.stringify(LANG_SETUP)};if(l&&Object.prototype.hasOwnProperty.call(s,l)){d.setAttribute('lang',l);d.setAttribute('dir',s[l][0]);if(s[l][1]){var k=document.createElement('link');k.rel='stylesheet';k.href=s[l][1];k.setAttribute('data-script-font',l);document.head.appendChild(k)}}}catch(e){}})();`;

// Pages are client components, so their own titles are set by lib/usePageTitle.js. This is the title the server sends for the home page
// (English, for crawlers and before JavaScript runs) and the fallback; components/landing/HomeTitle.jsx translates it afterwards.
export const metadata = {
  title: 'Wellchance – Verified Experience. Real Value.',
  description: 'Wellchance gives students verifiable proof of real work experience to walk into any interview with confidence.',
};

export const viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f8faff' },
    { media: '(prefers-color-scheme: dark)', color: '#060d1f' },
  ],
};

export default function RootLayout({ children }) {
  return (
    // data-scroll-behavior: lets Next.js turn off the CSS smooth scrolling for the instant of a route change (otherwise it warns).
    <html lang="en" dir="ltr" data-scroll-behavior="smooth" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        {/* The site font. Change it here and in --font (app/globals.css). */}
        {/* eslint-disable-next-line @next/next/no-page-custom-font */}
        <link href="https://fonts.googleapis.com/css2?family=Source+Sans+3:ital,wght@0,400..700;1,400..700&display=swap" rel="stylesheet" />
      </head>
      <body>
        <Providers>
          <SiteChrome>{children}</SiteChrome>
        </Providers>
      </body>
    </html>
  );
}
