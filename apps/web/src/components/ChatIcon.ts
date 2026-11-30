import { createLucideIcon } from 'lucide-react';

export const ChatIcon = createLucideIcon('ChatSpark', [
  ['path', {
    d: 'M13.5 3.75H8a4.75 4.75 0 0 0-4.75 4.75v6A4.75 4.75 0 0 0 8 19.25h.75v2l4.5-2H16a4.75 4.75 0 0 0 4.75-4.75v-3',
    fill: 'currentColor', fillOpacity: '.1', key: 'bubble',
  }],
  ['path', { d: 'M18 2.5c.45 2.35 1.4 3.3 3.75 3.75C19.4 6.7 18.45 7.65 18 10c-.45-2.35-1.4-3.3-3.75-3.75 2.35-.45 3.3-1.4 3.75-3.75Z', fill: 'currentColor', strokeWidth: '1', key: 'spark' }],
  ['path', { d: 'M7.75 10.75h4.5m-4.5 3.5h7', key: 'text' }],
]);
