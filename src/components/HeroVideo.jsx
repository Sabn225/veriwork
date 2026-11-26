'use client';
import { useState } from 'react';
import Icon from './ui/Icon';
import Modal from './ui/Modal';
import { useLanguage } from '../lib/LanguageContext';
import { HERO_VIDEO } from '../lib/siteConfig';

// The hero video is configured in lib/siteConfig.js. While `src` is empty nothing is rendered at all (no placeholder, no dead button).
// Once a file is set, a "Watch the video" button appears under the hero search and plays it in a dialog.
// `src` / `poster` props override the config (used for testing).
export default function HeroVideo({ src = HERO_VIDEO.src, poster = HERO_VIDEO.poster, className = '' }) {
  const { t } = useLanguage();
  const [open, setOpen] = useState(false);
  if (!src) return null;
  return (
    <>
      <button type="button" className={`btn btn-secondary btn-pill lp-watch ${className}`.trim()} aria-haspopup="dialog" onClick={() => setOpen(true)}>
        <Icon name="play" filled />
        {t('video.watch')}
      </button>
      <Modal open={open} onClose={() => setOpen(false)} title={t('video.watch')} size="lg">
        <div className="lp-video">
          <video src={src} poster={poster || undefined} controls autoPlay playsInline preload="metadata" />
        </div>
      </Modal>
    </>
  );
}
