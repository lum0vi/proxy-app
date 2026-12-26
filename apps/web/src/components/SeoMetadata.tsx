import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { usePreferences } from '../lib/preferences';
import { renderSeoHead } from '../lib/seo';

export function SeoMetadata() {
  const { pathname } = useLocation();
  const { locale } = usePreferences();
  useEffect(() => {
    document.head.querySelectorAll('[data-seo]').forEach(node => node.remove());
    document.head.insertAdjacentHTML('beforeend', renderSeoHead(pathname, locale));
  }, [pathname, locale]);
  return null;
}
