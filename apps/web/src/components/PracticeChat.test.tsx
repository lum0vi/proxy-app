import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { startTour, tourSteps, type TourStep } from '../lib/dashboard-tour';
import { PreferencesProvider } from '../lib/preferences';
import PracticeChat from './PracticeChat';

function renderPractice(step: TourStep) {
  const tour = { ...startTour('test'), step, family: 'gemini', model: 'gemini-3.1-pro' } as const;
  return renderToStaticMarkup(<MemoryRouter initialEntries={['/dashboard/chat']}>
    <PreferencesProvider><PracticeChat tour={tour}/></PreferencesProvider>
  </MemoryRouter>);
}

describe('practice chat', () => {
  it.each(tourSteps.filter(step => step.path === '/dashboard/chat'))('offers an isolated target for $id', ({ id }) => {
    const html = renderPractice(id);
    expect(html.split(`data-tour-target="${id}"`)).toHaveLength(2);
    expect(html).not.toContain('type="password"');
    expect(html).not.toContain('type="file"');
    expect(html).not.toContain('name="apiKey"');
  });

  it('only enables sending the prepared question after model selection', () => {
    expect(renderPractice('chatModel')).toMatch(/class="model-chat-send"[^>]*disabled/);
    const ready = renderPractice('chatSend');
    expect(ready).not.toMatch(/class="model-chat-send"[^>]*disabled/);
    expect(ready).toMatch(/<textarea[^>]*readOnly/i);
    const result = renderPractice('done');
    expect(result).toContain('Пример ответа');
    expect(result).toContain('gemini-3.1-pro');
    expect(result).not.toContain('<form');
  });
});
