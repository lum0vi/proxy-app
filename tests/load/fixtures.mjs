export const url = 'http://127.0.0.1:18080';
export const identity = 'ksapi-load-v1-isolated';
export const webhookSecret = 'ksapi-load-only-webhook';
export const keyCount = 2048;
export const checkoutProduct = 'defaced0-0000-4000-8000-000000000001';
export const password = 'Ksapi-load-only-password-4';
export const keyFor = index => `pk_load_fixture_${String(index).padStart(4, '0')}_not_a_production_secret`;
export const sessionFor = index => `ksapi-load-session-${index}-only`;
export const emailFor = index => `buyer-${index}@ksapi-load.example.test`;
export const models = {
  OPENAI: 'gpt-load-responses',
  OPENAI_CHAT: 'gpt-load-chat',
  ANTHROPIC: 'claude-load',
  GEMINI: 'gemini-load',
  IMAGES: 'load-image',
  VIDEOS: 'load-video',
};
