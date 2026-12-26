import { describe, expect, it } from 'vitest';
import { currentTour, dashboardDestination, nextStep, practiceFamilies, startTour, tourLink } from './dashboard-tour';

describe('interactive dashboard tour', () => {
  const account = 'new-user';
  const returnTo = '/dashboard/buy?balanceUsd=25.00';

  it('only resumes an explicit history entry for the same user and screen', () => {
    const tour = startTour(account);
    expect(currentTour(null, account, '/dashboard')).toBeNull();
    expect(currentTour({ tour }, 'other-user', '/dashboard')).toBeNull();
    expect(currentTour({ tour }, account, '/admin')).toBeNull();
    expect(currentTour({ tour }, account, '/dashboard/buy')).toBeNull();
    expect(currentTour({ tour: { ...tour, step: 'unknown' } }, account, '/dashboard')).toBeNull();
  });

  it('walks through real controls without taking a key id or visiting a payment page', () => {
    let tour = startTour(account, returnTo);
    for (const [step, path] of [
      ['balance', '/dashboard/buy'], ['keys', '/dashboard/buy'],
      ['connect', '/dashboard/keys'], ['client', '/dashboard/keys'],
      ['system', '/dashboard/keys'], ['usageHistory', '/dashboard/keys'],
      ['chat', '/dashboard/usage'], ['chatKey', '/dashboard/chat'],
      ['chatNew', '/dashboard/chat'], ['chatFamily', '/dashboard/chat'],
      ['chatModel', '/dashboard/chat'], ['chatSend', '/dashboard/chat'], ['done', '/dashboard/chat'],
    ]) {
      const next = nextStep(tour)!;
      expect(next.path).toBe(path);
      const restored = currentTour(structuredClone(next.state), account, next.path);
      expect(restored).toMatchObject({ owner: account, step, returnTo });
      tour = restored!;
    }
    expect(nextStep(tour)).toBeNull();
  });

  it.each(practiceFamilies)('keeps the selected $family example through a reload and the sample reply', ({ family, models }) => {
    const tour = { ...startTour(account, '/dashboard/chat?from=%2F'), step: 'chatFamily' as const, family };
    const modelStep = nextStep(tour)!;
    const restored = currentTour(structuredClone(modelStep.state), account, modelStep.path)!;
    expect(restored).toEqual({ ...tour, step: 'chatModel' });
    const sendStep = nextStep({ ...restored, model: models[1] })!;
    const send = currentTour(structuredClone(sendStep.state), account, sendStep.path)!;
    expect(send).toEqual({ ...tour, model: models[1], step: 'chatSend' });
    const done = nextStep(send)!;
    expect(currentTour(done.state, account, done.path)).toEqual({ ...send, step: 'done' });
  });

  it('only accepts demo models for the selected family and never infers a tour from the chat URL', () => {
    const path = '/dashboard/chat';
    const tour = { ...startTour(account), step: 'chatSend', family: 'claude', model: 'gpt-6.1-sol', apiKey: 'ignored' };
    expect(currentTour(null, account, path)).toBeNull();
    expect(currentTour({ tour }, 'other-user', path)).toBeNull();
    expect(currentTour({ tour }, account, path)).toEqual({
      owner: account, step: 'chatSend', family: 'claude', model: 'claude-sonnet-5-5', returnTo: '/dashboard',
    });
  });

  it('replaces only the highlighted link and leaves regular navigation untouched', () => {
    const tour = startTour(account, '/dashboard/chat?from=%2F');
    expect(tourLink(null, 'welcome')).toEqual({});
    expect(tourLink(tour, 'orders')).toEqual({});
    expect(tourLink(tour, 'welcome')).toEqual({
      replace: true, state: { tour: { ...tour, step: 'balance', returnTo: '/dashboard/chat?from=%2F' } },
    });
  });

  it('keeps skip and finish destinations inside the dashboard, including on refresh', () => {
    for (const invalid of [null, 8, '//other.test', '/dashboard.test', '/admin', '/dashboard/../admin',
      '/dashboard/%2E%2e/admin', '/dashboard/\\example.test', '/dashboard/buy\n']) {
      expect(dashboardDestination(invalid)).toBe('/dashboard');
      const tour = { ...startTour(account), returnTo: invalid };
      expect(currentTour({ tour }, account, '/dashboard')?.returnTo).toBe('/dashboard');
    }
    expect(dashboardDestination(returnTo)).toBe(returnTo);
  });
});
