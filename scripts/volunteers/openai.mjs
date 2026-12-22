/**
 * OpenAI provider for the volunteer pipeline.
 *
 * The pipeline was written against Anthropic's Messages API. When
 * OPENAI_API_KEY is set, the three model calls (discover, html-llm,
 * verify-org) go through openaiMessages() instead: it takes the same
 * Messages-shaped request, sends it to OpenAI's Responses API, and returns a
 * Messages-shaped reply, so the parsing and budget code stays the same.
 *
 * OPENAI_MODEL picks the model (default below). Web search uses OpenAI's
 * built-in web_search tool, capped per call with max_tool_calls.
 */
import { STATE_NAME, TIMEZONE } from './region.mjs';

export const OPENAI_URL = 'https://api.openai.com/v1/responses';
export const DEFAULT_OPENAI_MODEL = 'gpt-4.1-mini';

export function openaiModel() {
  return process.env.OPENAI_MODEL || DEFAULT_OPENAI_MODEL;
}

/** The key to use for OpenAI, or '' to stay on Anthropic. */
export function openaiKey(explicit) {
  return explicit ?? process.env.OPENAI_API_KEY ?? '';
}

/** Reasoning models (gpt-5*, o*) reject temperature and spend output tokens on reasoning. */
function isReasoningModel(model) {
  return /^(gpt-5|o\d)/i.test(model);
}

/** Translate a Messages request body into a Responses request body. */
export function toResponsesRequest(body, model = openaiModel()) {
  const prompt = (body.messages || [])
    .map((m) => (typeof m.content === 'string' ? m.content : (m.content || []).map((c) => c.text || '').join('')))
    .join('\n\n');
  const reasoning = isReasoningModel(model);
  const out = {
    model,
    input: prompt,
    max_output_tokens: reasoning ? Math.max((body.max_tokens || 1000) * 4, 4000) : body.max_tokens || 1000,
  };
  if (!reasoning && typeof body.temperature === 'number') out.temperature = body.temperature;
  if (reasoning) out.reasoning = { effort: 'low' };
  const search = (body.tools || []).find((t) => String(t.type || '').startsWith('web_search'));
  if (search) {
    const loc = search.user_location || {};
    out.tools = [
      {
        type: 'web_search',
        user_location: { type: 'approximate', country: loc.country || 'US', region: loc.region || STATE_NAME, timezone: loc.timezone || TIMEZONE },
      },
    ];
    out.max_tool_calls = search.max_uses || 1;
  }
  return out;
}

/** Translate a Responses reply into the Messages shape the pipeline reads. */
export function fromResponsesReply(body) {
  const content = [];
  let searches = 0;
  for (const item of body?.output || []) {
    if (item.type === 'web_search_call') {
      searches += 1;
      continue;
    }
    if (item.type !== 'message') continue;
    for (const part of item.content || []) {
      if (part.type !== 'output_text') continue;
      const citations = (part.annotations || []).filter((a) => a.type === 'url_citation' && a.url).map((a) => ({ url: a.url }));
      content.push({ type: 'text', text: part.text || '', citations });
    }
  }
  const usage = body?.usage || {};
  return {
    content,
    usage: {
      input_tokens: usage.input_tokens || 0,
      output_tokens: usage.output_tokens || 0,
      server_tool_use: { web_search_requests: searches },
    },
    stop_reason: body?.status === 'incomplete' ? 'max_tokens' : 'end_turn',
  };
}

/** Send a Messages-shaped request to OpenAI and return a Messages-shaped reply. */
export async function openaiMessages(body, { apiKey, fetchImpl = globalThis.fetch, timeoutMs = 180000 } = {}) {
  if (!apiKey) throw new Error('OPENAI_API_KEY is not set');
  const res = await fetchImpl(OPENAI_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify(toResponsesRequest(body)),
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`OpenAI API HTTP ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return fromResponsesReply(await res.json());
}
