// Line icons (24x24, drawn with the current text colour). An entry can be one path or several.
const paths = {
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  check: 'M5 13l4 4L19 7',
  clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  alert: 'M12 8v5M12 16.5v.5M12 3a9 9 0 100 18 9 9 0 000-18z',
  shield: ['M12 2.5 4 5.5v6c0 5 3.4 8.6 8 10 4.6-1.4 8-5 8-10v-6z', 'm8.5 12 2.5 2.5 4.5-5'],
  bell: 'M18 16v-5a6 6 0 10-12 0v5l-2 2h16zM10 21h4',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  plus: 'M12 5v14M5 12h14',
  mail: ['M3 5.5h18v13H3z', 'm3.5 6.5 8.5 6.5 8.5-6.5'],
  tag: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  send: ['M21 3 3 10.5l7 2.5 2.5 7z', 'M21 3 10 13'],
  home: 'M3 11.5 12 3l9 8.5M5 10v10.5h5v-6h4v6h5V10',
  flow: ['M9 2.5h6v5H9zM2.5 16.5h6v5h-6zM15.5 16.5h6v5h-6z', 'M12 7.5V12M5.5 16.5V12h13v4.5'],
  chart: 'M3 21V12h4v9zM10 21V7h4v14zM17 21V3h4v18z',
  file: ['M14 2.5H6A1.5 1.5 0 004.5 4v16A1.5 1.5 0 006 21.5h5', 'M14 2.5V7h4.5zM18.5 7v4M8 10h6M8 13.5h3', 'M16.5 13.5a3.5 3.5 0 100 7 3.5 3.5 0 000-7zM16.5 15.5V17l1 1'],
  logout: 'M4 12h15M13 6l6 6-6 6',
  search: 'M11 4a7 7 0 100 14 7 7 0 000-14zM20 20l-4-4',
  chevron: 'm6 9 6 6 6-6',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  robot: ['M8 7h8a4 4 0 014 4v4a4 4 0 01-4 4H8a4 4 0 01-4-4v-4a4 4 0 014-4z', 'M12 3v4M2 12v3M22 12v3M10 16h4M9 12h.01M15 12h.01'],
  timer: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  server: ['M3 3h18v7H3zM3 14h18v7H3z', 'M7 6.5h.01M7 17.5h.01'],
  db: ['M12 3c4.4 0 8 1.3 8 3s-3.6 3-8 3-8-1.3-8-3 3.6-3 8-3z', 'M4 6v12c0 1.7 3.6 3 8 3s8-1.3 8-3V6M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3'],
  cpu: ['M6 6h12v12H6z', 'M9.5 9.5h5v5h-5zM9 2v4M15 2v4M9 18v4M15 18v4M2 9h4M2 15h4M18 9h4M18 15h4'],
  queue: 'M4 20v-8M10 20V5M16 20V9M22 20H2',
  sparkle: 'M10 2.5 12 8.5l6 2-6 2-2 6-2-6-6-2 6-2zM18.5 14l1 2.6 2.5 1-2.5 1-1 2.6-1-2.6-2.5-1 2.5-1z',
  x: 'M6 6l12 12M18 6 6 18',
  chat: 'M12 3C6.5 3 2 6.6 2 11c0 2.4 1.3 4.6 3.4 6L4 21l4.6-2.3c1.1.3 2.2.4 3.4.4 5.5 0 10-3.6 10-8S17.5 3 12 3z',
};

export function Icon({ name, size = 20, stroke = 2, filled = false }) {
  const d = paths[name] ?? paths.bolt;
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? 'currentColor' : 'none'} stroke={filled ? 'none' : 'currentColor'} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {(Array.isArray(d) ? d : [d]).map((p) => (
        <path key={p} d={p} />
      ))}
    </svg>
  );
}

// Filled round badge icons used on the KPI cards (white glyph on a coloured circle).
export function Badge({ name, color, size = 32 }) {
  const glyph = {
    check: <path d="m7.5 12.3 3 3 6-6.3" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" strokeLinejoin="round" />,
    clock: <path d="M12 6.5V12l3.5 2" stroke="#fff" strokeWidth="2.2" fill="none" strokeLinecap="round" />,
    alert: (
      <>
        <path d="M12 6.5v7" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" />
        <circle cx="12" cy="17" r="1.4" fill="#fff" />
      </>
    ),
  }[name];
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
      <circle cx="12" cy="12" r="10" fill={color} />
      {glyph}
    </svg>
  );
}

// The brain logo in the sidebar.
export function Logo({ size = 50 }) {
  return (
    <svg width={size * 1.08} height={size} viewBox="0 0 54 50" fill="none" aria-hidden="true">
      <defs>
        <linearGradient id="dx-logo" x1="0" y1="0" x2="1" y2="1">
          <stop stopColor="#8b7dff" />
          <stop offset="1" stopColor="#5440e6" />
        </linearGradient>
      </defs>
      <path d="M27 5c-3-3-9-3-11 1-4-1-8 2-8 6-4 1-6 6-4 10-3 3-2 9 2 11 0 5 5 8 9 7 2 4 8 5 12 2z" fill="url(#dx-logo)" />
      <path d="M27 5c3-3 9-3 11 1 4-1 8 2 8 6 4 1 6 6 4 10 3 3 2 9-2 11 0 5-5 8-9 7-2 4-8 5-12 2z" fill="url(#dx-logo)" opacity=".85" />
      <g stroke="#1e1f4f" strokeWidth="1.6" strokeLinecap="round">
        <path d="M27 6v36M16 14c3 0 5 2 5 5M14 26h7l3 4M18 34c2-1 4-1 6 0M38 14c-3 0-5 2-5 5M40 26h-7l-3 4M36 34c-2-1-4-1-6 0" />
      </g>
      <g fill="#c9c2ff">
        <circle cx="21" cy="19" r="1.8" />
        <circle cx="24" cy="30" r="1.8" />
        <circle cx="33" cy="19" r="1.8" />
        <circle cx="30" cy="30" r="1.8" />
      </g>
    </svg>
  );
}
