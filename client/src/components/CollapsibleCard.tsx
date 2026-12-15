import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

interface Props {
  id?: string;
  title: string;
  subtitle?: string;
  /** Extra content on the right side of the header (pills, buttons). */
  actions?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  /** Collapsed by default so the Settings page opens as a compact list. */
  defaultOpen?: boolean;
}

/**
 * A Settings card whose header toggles the body. Collapsed by default; the
 * chevron rotates when open. The header is a button for keyboard and screen
 * reader users.
 */
export function CollapsibleCard({ id, title, subtitle, actions, children, footer, defaultOpen = false }: Props) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className={open ? "wcpss-card is-open" : "wcpss-card"} id={id}>
      <div className="wcpss-card__head collapsible-head">
        <button
          type="button"
          className="collapsible-toggle"
          aria-expanded={open}
          aria-controls={id ? `${id}-body` : undefined}
          onClick={() => setOpen((v) => !v)}
        >
          <span className="collapsible-toggle__text">
            <span className="wcpss-card__title">{title}</span>
            {subtitle && <span className="wcpss-card__sub">{subtitle}</span>}
          </span>
          <ChevronDown size={18} aria-hidden="true" className="collapsible-chevron" />
        </button>
        {actions && <div className="wcpss-row">{actions}</div>}
      </div>
      {open && (
        <div id={id ? `${id}-body` : undefined}>
          <div className="wcpss-card__body wcpss-stack">{children}</div>
          {footer && <div className="wcpss-card__foot">{footer}</div>}
        </div>
      )}
    </div>
  );
}
