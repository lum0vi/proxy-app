import { useEffect, useState } from 'react';
import { SITE_URL } from './seo';

// The initial value matches the generated HTML, including on localhost.
// Once mounted, examples use the actual origin of the running installation.
export function useAppOrigin() {
  const [origin, setOrigin] = useState(SITE_URL);
  useEffect(() => { setOrigin(window.location.origin); }, []);
  return origin;
}
