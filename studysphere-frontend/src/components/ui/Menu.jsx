import { useEffect, useRef, useState } from 'react';

/** Small dropdown menu. `items`: [{label, icon, onClick, danger, hidden}] */
export default function Menu({ trigger, items, align = 'end', label = 'More actions' }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef(null);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !rootRef.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    rootRef.current?.querySelector('[role="menuitem"]')?.focus();
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const onMenuKey = (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const els = [...rootRef.current.querySelectorAll('[role="menuitem"]')];
    const i = els.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % els.length : (i - 1 + els.length) % els.length;
    els[next]?.focus();
  };

  return (
    <div className="menu" ref={rootRef}>
      {trigger({ open, toggle: () => setOpen((o) => !o), 'aria-haspopup': 'menu', 'aria-expanded': open, 'aria-label': label })}
      {open && (
        <div className={`menu__list menu__list--${align}`} role="menu" onKeyDown={onMenuKey}>
          {items
            .filter((it) => !it.hidden)
            .map((it) => (
              <button
                key={it.label}
                role="menuitem"
                className={`menu__item ${it.danger ? 'menu__item--danger' : ''}`}
                onClick={() => {
                  setOpen(false);
                  it.onClick();
                }}
              >
                {it.icon && <it.icon size={16} aria-hidden />}
                {it.label}
              </button>
            ))}
        </div>
      )}
    </div>
  );
}
