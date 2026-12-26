import type { ChatFamily } from './model-chat';

export const tourSteps = [
  { id: 'welcome', path: '/dashboard' },
  { id: 'balance', path: '/dashboard/buy' },
  { id: 'keys', path: '/dashboard/buy' },
  { id: 'connect', path: '/dashboard/keys' },
  { id: 'client', path: '/dashboard/keys' },
  { id: 'system', path: '/dashboard/keys' },
  { id: 'usageHistory', path: '/dashboard/keys' },
  { id: 'chat', path: '/dashboard/usage' },
  { id: 'chatKey', path: '/dashboard/chat' },
  { id: 'chatNew', path: '/dashboard/chat' },
  { id: 'chatFamily', path: '/dashboard/chat' },
  { id: 'chatModel', path: '/dashboard/chat' },
  { id: 'chatSend', path: '/dashboard/chat' },
  { id: 'done', path: '/dashboard/chat' },
] as const;

// Illustrative options only. Never fetch the user's catalog or store their key in history.
export const practiceFamilies = [
  { family: 'chatgpt', models: ['gpt-6.1-sol', 'gpt-6.1-terra'] },
  { family: 'claude', models: ['claude-sonnet-5-5', 'claude-opus-5-5'] },
  { family: 'gemini', models: ['gemini-3.1-pro', 'gemini-3.8-flash'] },
  { family: 'grok', models: ['grok-4.7', 'grok-4.6'] },
] satisfies { family: ChatFamily; models: string[] }[];

export type TourStep = (typeof tourSteps)[number]['id'];
export interface Tour {
  owner: string;
  step: TourStep;
  returnTo: string;
  family?: ChatFamily;
  model?: string;
}

export function practiceSelection(tour: Partial<Tour>) {
  const group = practiceFamilies.find(item => item.family === tour.family) ?? practiceFamilies[0]!;
  const model = group.models.find(id => id === tour.model) ?? group.models[0]!;
  return { ...group, model };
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
  if (!step) return null;
  const current: Tour = { owner, step: step.id, returnTo: dashboardDestination(tour.returnTo) };
  if (step.id === 'chatModel' || step.id === 'chatSend' || step.id === 'done') {
    const { family, model } = practiceSelection(tour);
    current.family = family;
    if (step.id !== 'chatModel') current.model = model;
  }
  return current;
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
