/**
 * Minimal stroke icon set (24×24 viewBox, currentColor) — replaces emoji in
 * the chrome so icons render crisply and consistently across platforms.
 */
const BASE = {
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.8,
  strokeLinecap: "round",
  strokeLinejoin: "round",
};

function Icon({ size = 16, className = "", children }) {
  return (
    <svg {...BASE} width={size} height={size} className={className} aria-hidden="true">
      {children}
    </svg>
  );
}

export const PencilIcon = (p) => (
  <Icon {...p}>
    <path d="M12 20h9" />
    <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
  </Icon>
);

export const MoveIcon = (p) => (
  <Icon {...p}>
    <polyline points="5 9 2 12 5 15" />
    <polyline points="9 5 12 2 15 5" />
    <polyline points="15 19 12 22 9 19" />
    <polyline points="19 9 22 12 19 15" />
    <line x1="2" y1="12" x2="22" y2="12" />
    <line x1="12" y1="2" x2="12" y2="22" />
  </Icon>
);

export const TrashIcon = (p) => (
  <Icon {...p}>
    <path d="M3 6h18" />
    <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
    <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    <line x1="10" y1="11" x2="10" y2="17" />
    <line x1="14" y1="11" x2="14" y2="17" />
  </Icon>
);

export const UndoIcon = (p) => (
  <Icon {...p}>
    <path d="M9 14 4 9l5-5" />
    <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
  </Icon>
);

export const RedoIcon = (p) => (
  <Icon {...p}>
    <path d="m15 14 5-5-5-5" />
    <path d="M20 9H9.5a5.5 5.5 0 0 0 0 11H13" />
  </Icon>
);

export const ClearXIcon = (p) => (
  <Icon {...p}>
    <path d="M18 6 6 18" />
    <path d="m6 6 12 12" />
  </Icon>
);

export const CurveIcon = (p) => (
  <Icon {...p}>
    <path d="M3 16c3.5 0 4.5-8 9-8s5.5 8 9 8" />
    <circle cx="3" cy="16" r="1.4" fill="currentColor" stroke="none" />
    <circle cx="21" cy="16" r="1.4" fill="currentColor" stroke="none" />
  </Icon>
);

export const SaveIcon = (p) => (
  <Icon {...p}>
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="7 10 12 15 17 10" />
    <line x1="12" y1="15" x2="12" y2="3" />
  </Icon>
);

export const FrameIcon = (p) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="3" />
    <path d="M3 7V5a2 2 0 0 1 2-2h2" />
    <path d="M17 3h2a2 2 0 0 1 2 2v2" />
    <path d="M21 17v2a2 2 0 0 1-2 2h-2" />
    <path d="M7 21H5a2 2 0 0 1-2-2v-2" />
  </Icon>
);

export const GridIcon = (p) => (
  <Icon {...p}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <path d="M3 9h18" />
    <path d="M3 15h18" />
    <path d="M9 3v18" />
    <path d="M15 3v18" />
  </Icon>
);

export const FolderIcon = (p) => (
  <Icon {...p}>
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />
  </Icon>
);

export const ListIcon = (p) => (
  <Icon {...p}>
    <path d="M8 6h13" />
    <path d="M8 12h13" />
    <path d="M8 18h13" />
    <path d="M3 6h.01" />
    <path d="M3 12h.01" />
    <path d="M3 18h.01" />
  </Icon>
);

export const InfoIcon = (p) => (
  <Icon {...p}>
    <circle cx="12" cy="12" r="9" />
    <path d="M12 16v-4" />
    <path d="M12 8h.01" />
  </Icon>
);

/**
 * Anatomical cranium — brand mark. Front view with tilted orbital rims
 * (circles read as cartoon), a pear-shaped nasal aperture and a teeth
 * line; stroke language matches the rest of the icon set.
 */
export const SkullMark = (p) => (
  <Icon {...p}>
    {/* Cranium + jaw outline: wide dome tapering to the maxilla */}
    <path d="M12 2.9C7.1 2.9 3.3 6.5 3.3 11c0 2.6 1 4.6 2.7 5.9v1.7c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2v-1.7c1.7-1.3 2.7-3.3 2.7-5.9 0-4.5-3.8-8.1-8.7-8.1Z" />
    {/* Orbits — tilted ellipses, not circles */}
    <ellipse cx="8.9" cy="10.6" rx="2" ry="1.55" transform="rotate(-14 8.9 10.6)" fill="currentColor" stroke="none" />
    <ellipse cx="15.1" cy="10.6" rx="2" ry="1.55" transform="rotate(14 15.1 10.6)" fill="currentColor" stroke="none" />
    {/* Nasal aperture */}
    <path d="M12 13.2 13.2 16.2c-.7.45-1.7.45-2.4 0Z" fill="currentColor" stroke="none" />
    {/* Teeth line */}
    <path d="M9.4 18.4h5.2M11 18.4v1.7M13 18.4v1.7" strokeWidth="1.4" />
  </Icon>
);