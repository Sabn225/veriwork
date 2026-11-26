'use client';
import { usePathname } from 'next/navigation';
import Navbar from './Navbar';
import Footer from './Footer';
import SkipLink from './ui/SkipLink';
import { BARE_ROUTES } from '../lib/siteConfig';

// The marketing navbar and footer appear on public pages only. The app workspace and the auth screens bring their own layout.
// Any other route (including ones that already exist in your project) keeps the marketing chrome.
// <main id="main"> is provided here, so public pages must not render their own <main>.
export default function SiteChrome({ children }) {
  const pathname = usePathname() || '/';
  const bare = BARE_ROUTES.some((r) => pathname === r || pathname.startsWith(`${r}/`));
  if (bare) return children;
  return (
    <>
      <SkipLink />
      <Navbar />
      <main id="main" tabIndex={-1}>{children}</main>
      <Footer />
    </>
  );
}
