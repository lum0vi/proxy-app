/** Two fans of curves meet beneath the gateway, following the hero's width. */
export function FlowLines() {
  return <svg className="flow-lines" aria-hidden="true" viewBox="0 0 1440 600" preserveAspectRatio="none" fill="none" stroke="currentColor">
    {Array.from({ length: 28 }, (_, i) =>
      <path key={i} d={`M-20 ${420 + i * 6} C270 ${735 - i * 4} 570 ${470 + i * 11} 893 ${540 - i * 4} S1290 ${395 - i * 9} 1460 ${315 - i * 7}`}/>
    )}
    {Array.from({ length: 18 }, (_, i) =>
      <path key={i} d={`M380 640 C730 ${685 - i * 13} 930 ${260 + i * 10} 1460 ${528 - i * 7}`}/>
    )}
  </svg>;
}
