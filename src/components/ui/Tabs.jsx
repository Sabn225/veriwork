'use client';
import { useRef } from 'react';
import Icon from './Icon';

export const tabId = (prefix, id) => `${prefix}-tab-${id}`;
export const panelId = (prefix, id) => `${prefix}-panel-${id}`;

// Accessible tabs (roving tabindex, arrow keys, Home/End). The page renders the active panel itself:
//   <Tabs idPrefix="pj" label="…" tabs={[{ id, label, icon?, count? }]} value={tab} onChange={setTab} variant="pill" />
//   <div role="tabpanel" id={panelId('pj', tab)} aria-labelledby={tabId('pj', tab)} tabIndex={0}>…</div>
// vertical: side list on wide screens (becomes a scrolling row on narrow ones).   variant: "underline" (default) | "pill".
export default function Tabs({ idPrefix, label, tabs, value, onChange, vertical = false, variant = 'underline', className = '' }) {
  const refs = useRef({});

  const onKeyDown = (e) => {
    const index = tabs.findIndex((tab) => tab.id === value);
    let next = -1;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') next = (index + 1) % tabs.length;
    else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') next = (index - 1 + tabs.length) % tabs.length;
    else if (e.key === 'Home') next = 0;
    else if (e.key === 'End') next = tabs.length - 1;
    if (next < 0) return;
    e.preventDefault();
    const target = tabs[next];
    onChange(target.id);
    const node = refs.current[target.id];
    if (node) node.focus();
  };

  const classes = ['tabs', vertical && 'tabs-vertical', variant === 'pill' && 'tabs-pill', className].filter(Boolean).join(' ');

  return (
    <div role="tablist" aria-label={label} aria-orientation={vertical ? 'vertical' : 'horizontal'} className={classes} onKeyDown={onKeyDown}>
      {tabs.map((tab) => {
        const selected = tab.id === value;
        return (
          <button
            key={tab.id}
            ref={(node) => { refs.current[tab.id] = node; }}
            type="button"
            role="tab"
            id={tabId(idPrefix, tab.id)}
            className="tab"
            aria-selected={selected}
            aria-controls={selected ? panelId(idPrefix, tab.id) : undefined}
            tabIndex={selected ? 0 : -1}
            onClick={() => onChange(tab.id)}
          >
            {tab.icon ? <Icon name={tab.icon} /> : null}
            <span>{tab.label}</span>
            {tab.count != null ? <span className="tab-count">{tab.count}</span> : null}
          </button>
        );
      })}
    </div>
  );
}
