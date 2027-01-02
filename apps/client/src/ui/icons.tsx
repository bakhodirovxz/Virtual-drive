import type { ReactNode } from 'react';

/** Our own drawings, in a square of 24. */
const DRAWINGS = {
  lights: (
    <>
      <path d="M13 5h-1a7 7 0 0 0 0 14h1a22 22 0 0 0 0-14z" fill="currentColor" stroke="none" />
      <path d="M17 7l4-1M17.5 12H22M17 17l4 1" />
    </>
  ),
  left: <path d="M11 4 3 12l8 8v-5h10V9H11z" fill="currentColor" stroke="none" />,
  right: <path d="m13 4 8 8-8 8v-5H3V9h10z" fill="currentColor" stroke="none" />,
  hazard: <path d="M12 3.5 2.5 20h19zM12 10l-3.5 6h7z" />,
  horn: (
    <>
      <path d="M3 9.5v5h4l8 4v-13l-8 4z" fill="currentColor" stroke="none" />
      <path d="M18 9a4 4 0 0 1 0 6M20 6.5a8 8 0 0 1 0 11" />
    </>
  ),
  camera: (
    <>
      <path d="M3 8h4l2-3h6l2 3h4v11H3z" />
      <circle cx="12" cy="13" r="3.5" />
    </>
  ),
  door: (
    <>
      <path d="M5 20V10l5-6h9v16z" />
      <path d="M5 11h14M14.5 14.5h2" />
    </>
  ),
  fuel: (
    <>
      <path d="M5 21V4h9v17M3.5 21h12M7.5 7.5h4V11h-4z" />
      <path d="M14 12h2v5a1.7 1.7 0 0 0 3.5 0V9L16.5 6" />
    </>
  ),
} satisfies Record<string, ReactNode>;

export function Icon({ name }: { name: keyof typeof DRAWINGS }) {
  return (
    <svg
      className="icon"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinejoin="round"
      strokeLinecap="round"
    >
      {DRAWINGS[name]}
    </svg>
  );
}
