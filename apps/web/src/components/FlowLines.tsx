/** Keep the ribbons low beneath the copy and let them fan out behind the planet. */
export function HeroFlowLines() {
  return <svg className="flow-lines" aria-hidden="true" viewBox="0 0 1440 600" preserveAspectRatio="none" fill="none" stroke="currentColor">
    {Array.from({ length: 30 }, (_, i) =>
      <path key={i} d={`M-20 ${355 + i * 8} C230 ${655 - i * 3} 515 ${618 + i * 4} 824 ${535 - i * 3} S1220 ${172 + i * 12} 1460 ${118 + i * 6}`}/>
    )}
    <g opacity=".8">
      {Array.from({ length: 19 }, (_, i) =>
        <path key={i} d={`M342 650 C687 ${628 - i * 10} 761 ${332 + i * 17} 1094 ${431 + i * 4} S1382 ${554 - i * 10} 1460 ${448 - i * 7}`}/>
      )}
    </g>
  </svg>;
}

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
