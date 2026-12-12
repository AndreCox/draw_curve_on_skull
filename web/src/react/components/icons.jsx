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
 * Anatomical cranium — brand mark, distilled from a Yale medical
 * illustration (anterior view). Silhouette: near-circular vault (43% of
 * height) → temple pinch → zygomatic flare → converging maxilla →
 * rounded chin, width:height ≈ 0.87. Orbits are near-square rounded
 * rects tilted outward-down with a ~one-orbit-wide nasal gap; pear
 * nasal aperture; curved dental-arch band; all cavities are evenodd
 * cutouts so the tile reads through as dark sockets (the reference's
 * light-bone / dark-cavity value structure).
 */
export const SkullMark = (p) => (
  <Icon {...p}>
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      fill="currentColor"
      stroke="none"
      d="M12 2.6 C7.6 2.6 4 6.2 4 10.2 C4 11.6 4.8 12.4 5.6 12.9 C4.6 13.3 4.3 14.0 4.5 14.9 C5.3 15.6 6.3 16.2 6.7 17.0 L6.7 18.9 C6.7 20.1 7.6 21 8.8 21 L15.2 21 C16.4 21 17.3 20.1 17.3 18.9 L17.3 17.0 C17.7 16.2 18.7 15.6 19.5 14.9 C19.7 14.0 19.4 13.3 18.4 12.9 C19.2 12.4 20 11.6 20 10.2 C20 6.2 16.4 2.6 12 2.6 Z
         M7.8 10.85 L9.0 10.65 Q10.5 10.45 10.5 11.95 L10.5 12.55 Q10.5 14.05 9.0 13.85 L7.8 14.05 Q6.3 14.25 6.3 12.75 L6.3 12.15 Q6.3 10.65 7.8 10.85 Z
         M16.2 10.85 L15.0 10.65 Q13.5 10.45 13.5 11.95 L13.5 12.55 Q13.5 14.05 15.0 13.85 L16.2 14.05 Q17.7 14.25 17.7 12.75 L17.7 12.15 Q17.7 10.65 16.2 10.85 Z
         M12 12.45 C12.8 13.45 13.4 14.45 13.4 15.6 C13.4 16.5 12.75 16.95 12 16.95 C11.25 16.95 10.6 16.5 10.6 15.6 C10.6 14.45 11.2 13.45 12 12.45 Z
         M7.4 17.95 Q12 18.85 16.6 17.95 L16.6 18.8 Q12 19.7 7.4 18.8 Z"
    />
  </Icon>
);