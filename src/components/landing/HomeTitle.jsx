'use client';
import { usePageTitle } from '../../lib/usePageTitle';

// The home page is a server component, so its <title> comes from `metadata` in app/layout.jsx and is English.
// This renders nothing and only sets the translated title (see lib/usePageTitle.js) once the visitor's language is known.
export default function HomeTitle() {
  usePageTitle('site.homeTitle');
  return null;
}
