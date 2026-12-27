import React from 'react';

const paths = {
  plus:'M5 12h14M12 5v14',
  minus:'M5 12h14',
  focus:'M4 9V4h5m6 0h5v5M4 15v5h5m6 0h5v-5M15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  expand:'M3 9V3h6m6 0h6v6M3 15v6h6m6 0h6v-6',
  shrink:'M3 9h6V3m6 0v6h6M3 15h6v6m6 0v-6h6',
  down:'M6 9l6 6 6-6',
  rotate:'M4 10a8 8 0 1 1 1 7M3 4v7h7',
  tag:'M3 3h9l10 10-9 9L3 12ZM8 8.1h.1',
  map:'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2Zm-2 6h18M9 9v12',
  list:'M8 5h13M8 12h13M8 19h13M3 5h.25M3 12h.25M3 19h.25',
  eye:'M2 12Q12-3 22 12Q12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  hidden:'M3 3l18 18M7 7Q4 9 2 12Q8 21 16 18M11 5Q17 4 22 12l-2 3',
  info:'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0Zm-10 0v5m0-10v.2',
  mouse:'M5 9a7 7 0 1 1 14 0v6a7 7 0 0 1-14 0ZM12 6v4',

  search: 'M20 20l-5-5M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0',
  arrow: 'M4 12h16m-7-7 7 7-7 7',
  up: 'M6 18 18 6M6 6h12v12',
  close: 'M5 5l14 14M5 19 19 5',
  menu: 'M3 8h18M3 16h18',
  spark: 'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 1v7m-3.5-3.5h7',
  cube: 'M12 2 2.5 7.5v10L12 23l9.5-5.5v-10L12 2Zm0 21V12L2.5 7.5M12 12l9.5-4.5',
  sun: 'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5M17 12a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
  moon: 'M20 15A9 9 0 0 1 9 4a9 9 0 1 0 11 11Z',
  activity: 'M1 12h5l4-9 4 18 4-9h5',
  alert: 'M12 3 1.5 21h21L12 3Zm0 6v5m0 3v.4',
  check: 'M22 12A10 10 0 1 1 12 2a10 10 0 0 1 10 10M7 12l3 3 7-7',
  layers: 'M2 7l10-5 10 5-10 5L2 7Zm0 5 10 5 10-5M2 17l10 5 10-5',
  download: 'M12 2v13m-5-5 5 5 5-5M4 15v6h16v-6',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  bell: 'M4 17h16l-2-4V9a6 6 0 1 0-12 0v4Zm6 3q2 3 4 0',
};
export function Icon({name, size = 18}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  );
}
export function Mark() {
  return (
    <svg
      aria-hidden="true"
      width="34"
      height="34"
      viewBox="0 0 36 36"
      fill="none"
      stroke="var(--rose)"
      strokeWidth="4.2"
      strokeLinecap="round"
    >
      <path d="M3 21 9 11M8 28 21 5M16 30 28 9M27 26l6-10" />
    </svg>
  );
}
