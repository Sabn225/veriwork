'use client';
import Image from 'next/image';
import Link from 'next/link';
import { useState } from 'react';
import Icon from './Icon';

// Brand lockup: /public/logo-icon.png + the wordmark. If the file is missing, a drawn mark takes its place so the header never shows a broken image.
//   <Logo />  ·  <Logo href={null} />  ·  <Logo showText={false} />
export default function Logo({ href = '/', label = 'Wellchance', showText = true, size = 34, className = '', onClick }) {
  const [failed, setFailed] = useState(false);
  const mark = failed ? (
    <span className="logo-fallback" aria-hidden="true"><Icon name="shield-check" /></span>
  ) : (
    <Image
      src="/logo-icon.png"
      alt=""
      width={size}
      height={size}
      loading="eager"
      className="logo-mark"
      style={{ height: size, width: 'auto' }}
      onError={() => setFailed(true)}
    />
  );
  const inner = (
    <>
      {mark}
      {showText ? <span>{label}</span> : null}
    </>
  );
  if (!href) return <span className={`logo ${className}`.trim()}>{inner}</span>;
  return (
    <Link href={href} className={`logo ${className}`.trim()} aria-label={showText ? undefined : label} onClick={onClick}>
      {inner}
    </Link>
  );
}
