// Only return fixed public descriptions. Provider messages may contain credentials,
// request fragments or internal hostnames.
function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' ? value as Record<string, unknown> : undefined;
}

export function publicModelProblem(payload: unknown) {
  const body = record(payload);
  const error = record(record(body?.response)?.error) ?? record(body?.error) ?? body;
  const code = error?.code ?? error?.type;
  const message = typeof error?.message === 'string' ? error.message.slice(0, 2048) : '';
  if (code === 'context_length_exceeded' || code === 'input_too_long'
    || /maximum context length|context window exceeded|prompt is too long|input token count .* exceeds/i.test(message)) {
    return { code: 'MODEL_CONTEXT_LIMIT', message: 'The input exceeds the model context limit' };
  }
  if (code === 'content_filter' || code === 'content_policy_violation' || code === 'safety_violation') {
    return { code: 'MODEL_CONTENT_FILTER', message: 'The model filtered this request' };
  }
  if (code === 'invalid_image' || code === 'invalid_image_format' || code === 'unsupported_image'
    || code === 'invalid_file' || code === 'unsupported_file' || code === 'invalid_pdf'
    || /does not support (?:image|file|pdf)|unsupported (?:image|file|document) (?:type|format)/i.test(message)) {
    return { code: 'MODEL_INVALID_ATTACHMENT', message: 'The model could not read an attachment' };
  }
  if (code === 'overloaded_error' || code === 'rate_limit_exceeded' || code === 'rate_limit_error') {
    return { code: 'MODEL_BUSY', message: 'The model is busy. Retry shortly' };
  }
  return undefined;
}
