import { useEffect, useMemo, useState } from 'react';

export interface PageNavItem {
  id: string;
  label: string;
}

interface PageNavProps {
  items: PageNavItem[];
  /** Accessible name for the navigation landmark. */
  label: string;
  /** Small heading shown above the desktop rail. */
  heading: string;
}

/**
 * Sticky "on this page" rail for long pages.
 *
 * Renders a vertical list on large screens (placed in a sticky grid column by
 * the page) and a horizontally scrollable chip row on smaller screens. The
 * active item is tracked with an IntersectionObserver, so it stays in sync as
 * the reader scrolls without any scroll listeners.
 */
export default function PageNav({ items, label, heading }: PageNavProps) {
  const [active, setActive] = useState(items[0]?.id ?? '');

  // Stable dependency so the observer is not torn down on every render.
  const key = useMemo(() => items.map((item) => item.id).join('|'), [items]);

  useEffect(() => {
    const ids = key ? key.split('|') : [];
    const sections = ids
      .map((id) => document.getElementById(id))
      .filter((el): el is HTMLElement => Boolean(el));
    if (!sections.length) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const visible = entries
          .filter((entry) => entry.isIntersecting)
          .sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top);
        if (visible[0]) setActive(visible[0].target.id);
      },
      // Ignore the sticky header at the top and the last third of the viewport.
      { rootMargin: '-104px 0px -60% 0px', threshold: 0 },
    );

    sections.forEach((section) => observer.observe(section));
    return () => observer.disconnect();
  }, [key]);

  const link = (item: PageNavItem, compact: boolean) => {
    const isActive = item.id === active;
    if (compact) {
      return (
        <a
          key={item.id}
          href={`#${item.id}`}
          aria-current={isActive ? 'true' : undefined}
          className={`shrink-0 whitespace-nowrap rounded-full border px-3.5 py-1.5 font-body text-[13px] transition-colors ${
            isActive
              ? 'border-amber bg-amber text-charcoal'
              : 'border-deep-brown/15 bg-cream/70 text-deep-brown/75'
          }`}
        >
          {item.label}
        </a>
      );
    }
    return (
      <li key={item.id}>
        <a
          href={`#${item.id}`}
          aria-current={isActive ? 'true' : undefined}
          className={`group flex items-start gap-2.5 border-l-2 py-1.5 pl-3.5 font-body text-[13px] leading-snug transition-colors ${
            isActive
              ? 'border-amber text-deep-brown'
              : 'border-deep-brown/12 text-deep-brown/60 hover:border-deep-brown/30 hover:text-deep-brown/90'
          }`}
        >
          <span className={isActive ? 'font-medium' : undefined}>{item.label}</span>
        </a>
      </li>
    );
  };

  return (
    <>
      {/* Mobile: chip row under the hero. */}
      <nav aria-label={label} className="lg:hidden">
        <div className="flex items-center gap-2 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          {items.map((item) => link(item, true))}
        </div>
      </nav>

      {/* Desktop: sticky rail. */}
      <nav aria-label={label} className="hidden lg:block">
        <p className="mb-3 pl-3.5 font-body text-[11px] font-semibold uppercase tracking-[0.18em] text-deep-brown/45">
          {heading}
        </p>
        <ul className="space-y-0.5">{items.map((item) => link(item, false))}</ul>
      </nav>
    </>
  );
}
