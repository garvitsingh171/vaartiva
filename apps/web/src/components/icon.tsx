const paths = {
  smile: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0ZM8 14q4 6 8 0M9 9v1m6-1v1',
  send: 'M4 12 20 4l-6 16-3-6-7-2Zm7 2 9-10',
  transcript: 'M4 4h16v14H9l-5 3zM8 9h8m-8 4h5',
  pin: 'm14 3 7 7-4 1-4 4 1 4-9-9 4 1 4-4 1-4ZM9 15l-6 6',
  hand: 'M7 12V5a1.5 1.5 0 0 1 3 0v6-8a1.5 1.5 0 0 1 3 0v8-7a1.5 1.5 0 0 1 3 0v8-5a1.5 1.5 0 0 1 3 0v8a7 7 0 0 1-13 4l-4-6a1.6 1.6 0 0 1 2-2l3 3z',
  more: 'M5 11a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2m7 0a1 1 0 1 0 0 2 1 1 0 1 0 0-2',
  upload: 'M12 16V3m-6 6 6-6 6 6M4 14v6h16v-6',
  trash: 'M3 6h18M9 6V3h6v3m3 0-1 15H7L6 6m4 4v7m4-7v7',
  refresh: 'M20 5v6h-6m6 0a8 8 0 1 0-1 6',
  captions: 'M3 5h18v14H3zM10 10H7v4h3m7-4h-3v4h3',
  shield: 'M12 2 4 6v5q0 7 8 11 8-4 8-11V6zM9 12l2 2 4-5',
  folder: 'M3 6V4h7l2 3h9v13H3z',
  collapse: 'M3 4h18v16H3zM9 4v16m8-11-3 3 3 3',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6',
  chat: 'M4 4h16v13H9l-5 4zm4 5h8m-8 4h5',
  ai: 'M3 10v4m4-8v12m5-16v20m5-16v12m4-8v4',
  down: 'm6 9 6 6 6-6',
  external: 'M6 18 18 6M7 6h11v11',
  notes: 'M5 3h14v18H5zM9 8h6m-6 4h6m-6 4h3',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l4 2',
  leave: 'M3 16l3-1 1-3c3-1 7-1 10 0l1 3 3 1v-4Q12 4 3 12Z',
  cameraOff: 'm3 3 18 18M3 7v11h13M9 5h6v6l6-4v10',
  micOff: 'M4 4l16 16M9 5v6a3 3 0 0 0 5 2M11 3q4-1 4 3v3M5 10a7 7 0 0 0 11 6m3-6v2M12 17v4',
  file: 'M14 3H5v18h14V8zm0 0v5h5M9 13h6m-6 4h5',
  filter: 'M3 5h18l-7 8v6l-4 2v-8Z',
  check: 'm4 12 5 5L20 6',
  user: 'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0ZM4 21a8 7 0 0 1 16 0',

  home: 'M3 10 12 3l9 7v11h-6v-7H9v7H3Z',
  meetings: 'M3 5h12v14H3z M15 10l6-4v12l-6-4',
  activity: 'M2 12h5l3-8 4 16 3-8h5',
  work: 'M9 6h12M9 12h12M9 18h12M2 5l2 2 2-3M2 11l2 2 2-3M2 17l2 2 2-3',
  knowledge: 'M3 4h4v16H3zM10 4h3v16h-3zM16 5l3-1 3 15-3 1z',
  members:
    'M3 20v-2a5 5 0 0 1 5-5h2a5 5 0 0 1 5 5v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0M17 4a3 3 0 0 1 0 6m0 3a5 5 0 0 1 4 5v2',
  settings: 'M3 7h4m5 0h9M3 17h9m5 0h4M7 5h5v4H7zM12 15h5v4h-5z',
  integrations: 'M5 11l8 8 4-4a5.65 5.65 0 0 0-8-8zM8 16l-5 5M14 6l3-3m1 7 3-3',
  bell: 'M4 17h16l-2-3V9a6 6 0 0 0-12 0v5zm6 3q2 2 4 0',
  arrow: 'M4 12h16m-6-6 6 6-6 6',
  calendar: 'M3 5h18v16H3zM7 3v4m10-4v4M3 10h18m-14 5h2',
  plus: 'M5 12h14M12 5v14',
  link: 'M10 13a4 4 0 0 0 6 0l4-4a4 4 0 0 0-6-6l-2 2m2 6a4 4 0 0 0-6 0l-4 4a4 4 0 0 0 6 6l2-2',
  lock: 'M5 10h14v11H5zM8 10V7a4 4 0 0 1 8 0v3m-4 4v3',
  menu: 'M3 6h18M3 12h18M3 18h18',
  close: 'm5 5 14 14M5 19 19 5',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0zM5 10a7 7 0 0 0 14 0m-7 7v5',
  share: 'M3 17V4h18v13h-5M3 17h5m4 4V9m-4 4 4-4 4 4',
};
export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
    >
      <path d={paths[name]} />
    </svg>
  );
}
