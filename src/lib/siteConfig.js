// Single place to add the hero video.
// 1. Put the files in /public (for example /public/media/hero.mp4).
// 2. Set the paths below. While `src` is empty the hero shows no video at all (no placeholder, no dead button);
//    once it is set, a "Watch the video" button appears under the hero search and plays the file in a dialog.
export const HERO_VIDEO = {
  src: '',     // e.g. '/media/hero.mp4'
  poster: '',  // e.g. '/media/hero-poster.jpg' (shown before play; strongly recommended)
};

// The app workspace (dashboard, profile, projects, services, trust, settings, and the money screens) runs on sample data held in memory.
// While this is true, a slim "preview" notice is shown under the top bar. Set it to false once the pages read real data.
export const APP_PREVIEW = true;

// Routes that use the app shell or the auth layout instead of the marketing navbar and footer.
export const BARE_ROUTES = ['/dashboard', '/profile', '/projects', '/services', '/trust', '/settings', '/employer', '/earnings', '/admin', '/founder', '/login', '/signup', '/verify-email', '/onboarding', '/forgot-password', '/reset-password'];
