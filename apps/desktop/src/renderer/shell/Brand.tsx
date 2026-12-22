/** usee's mark, a lens with the tally light that shows it is live, and its name. */
export function Brand() {
  return (
    <>
      <svg className="brand-mark" viewBox="0 0 28 28" aria-hidden="true" focusable="false">
        <rect x="1" y="1" width="26" height="26" rx="8.5" className="brand-plate" />
        <circle cx="14" cy="14" r="6.4" pathLength={1} className="brand-lens" />
        <circle cx="14" cy="14" r="2.5" className="brand-tally" />
      </svg>
      <span>usee</span>
    </>
  );
}
