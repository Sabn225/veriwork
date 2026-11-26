'use client';
import { useMemo } from 'react';
import { encodeQr, qrSvgPath } from '../../lib/finance/qr';

// A QR code drawn as one SVG path (no image service, nothing leaves the page). Always dark on white, also in dark mode: scanners need the contrast.
export default function QrCode({ text, label, size = 208, className = '' }) {
  const shape = useMemo(() => {
    try { return qrSvgPath(encodeQr(text, { level: 'M' }), { border: 3 }); } catch { return null; }
  }, [text]);
  if (!shape) return null;
  return (
    <svg className={`qr ${className}`.trim()} role="img" aria-label={label} viewBox={shape.viewBox} width={size} height={size} shapeRendering="crispEdges">
      <rect width={shape.side} height={shape.side} fill="#ffffff" />
      <path d={shape.d} fill="#0b1220" />
    </svg>
  );
}
