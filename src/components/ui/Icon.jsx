import { ICONS } from './iconData';

// One outline icon set for the whole product (Lucide paths, see iconData.js). No emoji, no mixed styles.
//   <Icon name="shield-check" />            decorative (aria-hidden)
//   <Icon name="bell" title="Notifications" />   meaningful on its own
//   <Icon name="bookmark" filled />         solid fill, for "saved" states
// Size defaults to 1.125rem via .icon in ui.css; pass `size` (px) to override.
export const ICON_NAMES = Object.keys(ICONS);

// Icons that point along the reading direction are mirrored on right-to-left pages (app/i18n.css).
const DIRECTIONAL = new Set(['arrow-left', 'arrow-right', 'chevron-left', 'chevron-right', 'log-in', 'logout', 'send', 'panel-left', 'panel-left-close', 'panel-left-open']);

export default function Icon({ name, size, strokeWidth = 1.75, filled = false, className = '', title, ...rest }) {
  const shapes = ICONS[name];
  if (!shapes) {
    if (process.env.NODE_ENV !== 'production') console.warn(`[Icon] unknown icon "${name}"`);
    return null;
  }
  const classes = ['icon', filled && 'icon-fill', className].filter(Boolean).join(' ');
  const dims = size ? { width: size, height: size } : {};
  return (
    <svg
      className={classes}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      focusable="false"
      data-flip={DIRECTIONAL.has(name) ? '' : undefined}
      aria-hidden={title ? undefined : 'true'}
      role={title ? 'img' : undefined}
      {...dims}
      {...rest}
    >
      {title ? <title>{title}</title> : null}
      {shapes.map(([Tag, attrs], i) => <Tag key={i} {...attrs} />)}
    </svg>
  );
}
