const paths = {
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  check: 'M5 13l4 4L19 7',
  clock: 'M12 7v5l3 2M12 3a9 9 0 100 18 9 9 0 000-18z',
  alert: 'M12 8v5M12 16.5v.5M12 3a9 9 0 100 18 9 9 0 000-18z',
  shield: 'M12 3l7 3v6c0 4.5-3 7.5-7 9-4-1.5-7-4.5-7-9V6z',
  bell: 'M6 16v-5a6 6 0 1112 0v5l1.5 2h-15zM10 21h4',
  sun: 'M12 8a4 4 0 100 8 4 4 0 000-8zM12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5',
  moon: 'M20 14.5A8 8 0 019.5 4 8 8 0 1020 14.5z',
  plus: 'M12 5v14M5 12h14',
  mail: 'M4 6h16v12H4zM4 7l8 6 8-6',
  tag: 'M3 12V4h8l10 10-8 8zM7.5 7.5h.01',
  home: 'M4 11l8-7 8 7v9h-5v-6H9v6H4z',
  flow: 'M6 4v6a3 3 0 003 3h6a3 3 0 013 3v4M6 4h.01',
  chart: 'M5 20V10M12 20V4M19 20v-7',
  file: 'M7 3h7l4 4v14H7zM14 3v4h4',
  logout: 'M9 4H5v16h4M16 8l4 4-4 4M20 12H9',
};

export function Icon({ name, size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[name] ?? paths.bolt} />
    </svg>
  );
}
