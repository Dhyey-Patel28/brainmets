/**
 * The BrainMets mark: two symmetric hemispheres (ivory) on a charcoal disc, with one small lesion outlined by a teal
 * segmentation contour around an amber centre. No text, no gradients. The same drawing is public/favicon.svg; the charcoal
 * disc keeps it legible on light and dark browser themes.
 */
const HEMISPHERE = 'M30 13c-6-2-13 0-15 6-5 1-7 7-5 11-3 4-1 10 4 12 1 6 8 9 13 6 1 .5 2 .6 3 .6z';

export function BrainMark({ size = 28 }: { size?: number }) {
  return (
    <svg className="mark" width={size} height={size} viewBox="0 0 64 64" aria-hidden="true" focusable="false">
      <circle cx="32" cy="32" r="31" fill="#15171c" />
      <g transform="translate(-3.84 -3.84) scale(1.12)">
        <g fill="#f6f2ea">
          <path d={HEMISPHERE} />
          <path transform="matrix(-1 0 0 1 64 0)" d={HEMISPHERE} />
        </g>
        <g fill="none" stroke="#15171c" strokeWidth="1.5" strokeLinecap="round">
          <path d="M15 27c5-2 8 2 13 1M15 39c5-2 8 2 13 0" />
          <path d="M49 39c-5-2-8 2-13 0" />
        </g>
      </g>
      <path d="M44.5 20c4-.5 7 2.5 6.5 6.5s-4 6.5-7.5 6-5.7-4-4.7-7.3C39.5 22.5 41.8 20.3 44.5 20z" fill="#f2b84b" fillOpacity=".3" stroke="#0e7d70" strokeWidth="2.4" strokeLinejoin="round" />
      <circle cx="44.8" cy="26.4" r="2.8" fill="#d98a0b" />
    </svg>
  );
}
