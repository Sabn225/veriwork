'use client';
import Image from 'next/image';
import { useState } from 'react';
import Icon from './Icon';

// next/image with a graceful fallback: if the file is missing or fails to load, a soft-blue placeholder with an icon
// is shown instead of a broken-image glyph. Give it width/height (or fill) like next/image.
export default function SafeImage({ src, alt = '', fallbackIcon = 'image', fallbackClassName = '', ...rest }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <div className={`img-fallback ${fallbackClassName}`.trim()} role={alt ? 'img' : undefined} aria-label={alt || undefined}>
        <Icon name={fallbackIcon} />
      </div>
    );
  }
  return (
    <Image
      src={src}
      alt={alt}
      onError={() => setFailed(true)}
      // Images that already failed before React attached its handlers never fire onError; check once the node exists.
      ref={(node) => { if (node && node.complete && node.naturalWidth === 0) setFailed(true); }}
      {...rest}
    />
  );
}
