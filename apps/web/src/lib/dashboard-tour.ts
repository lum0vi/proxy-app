export const tourSteps = [
  { id: 'welcome', path: '/dashboard' },
  { id: 'balance', path: '/dashboard/buy' },
  { id: 'keys', path: '/dashboard/buy' },
  { id: 'connect', path: '/dashboard/keys' },
  { id: 'client', path: '/dashboard/keys' },
  { id: 'system', path: '/dashboard/keys' },
  { id: 'usageHistory', path: '/dashboard/keys' },
  { id: 'done', path: '/dashboard/usage' },
] as const;

export type TourStep = (typeof tourSteps)[number]['id'];
export interface Tour {
  owner: string;
  step: TourStep;
  returnTo: string;
}

export function dashboardDestination(value: unknown): string {
  if (typeof value !== 'string' || !/^\/dashboard(?:[/?]|$)/.test(value) || /[\\\r\n]/.test(value)) return '/dashboard';
  const path = new URL(value, 'https://ksapi.ru').pathname;
  return path === '/dashboard' || path.startsWith('/dashboard/') ? value : '/dashboard';
}

// Only the current history entry carries the lesson. Replacing it on each
// action preserves refresh, while Back after dismissal cannot restart the tour.
export function startTour(owner: string, returnTo = '/dashboard'): Tour {
  return { owner, step: 'welcome', returnTo: dashboardDestination(returnTo) };
}

export function currentTour(state: unknown, owner: string, pathname: string): Tour | null {
  const tour = (state as { tour?: Partial<Tour> } | null)?.tour;
  if (!tour || tour.owner !== owner) return null;
  const step = tourSteps.find(item => item.id === tour.step && item.path === pathname);
  return step ? { owner, step: step.id, returnTo: dashboardDestination(tour.returnTo) } : null;
}

export function nextStep(tour: Tour) {
  const next = tourSteps[tourSteps.findIndex(item => item.id === tour.step) + 1];
  if (!next) return null;
  return { path: next.path, state: { tour: { ...tour, step: next.id } } };
}

export function tourLink(tour: Tour | null, id: string) {
  const next = tour?.step === id ? nextStep(tour) : null;
  return next ? { replace: true, state: next.state } : {};
}
