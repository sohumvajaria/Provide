import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { fromResponsesReply, openaiMessages, toResponsesRequest, OPENAI_URL } from './openai.mjs';
import * as discover from './discover.mjs';
import * as htmlLlm from './adapters/html-llm.mjs';

const REPLY = {
  status: 'completed',
  output: [
    { type: 'web_search_call', status: 'completed' },
    { type: 'web_search_call', status: 'completed' },
    {
      type: 'message',
      content: [
        {
          type: 'output_text',
          text: '[{"orgName":"A"}]',
          annotations: [{ type: 'url_citation', url: 'https://example.org/volunteer' }],
        },
      ],
    },
  ],
  usage: { input_tokens: 1200, output_tokens: 80 },
};

function fakeFetch(reply = REPLY) {
  const calls = [];
  const fn = async (url, init) => {
    calls.push({ url, init, body: JSON.parse(init.body) });
    return { ok: true, json: async () => reply, text: async () => '' };
  };
  fn.calls = calls;
  return fn;
}

describe('openai provider', () => {
  it('turns a Messages request with web search into a capped Responses request', () => {
    const req = toResponsesRequest(
      {
        max_tokens: 2000,
        temperature: 0,
        messages: [{ role: 'user', content: 'find shifts' }],
        tools: [{ type: 'web_search_20250305', name: 'web_search', max_uses: 5, user_location: { region: 'North Carolina' } }],
      },
      'gpt-4.1-mini',
    );
    assert.equal(req.model, 'gpt-4.1-mini');
    assert.equal(req.input, 'find shifts');
    assert.equal(req.max_output_tokens, 2000);
    assert.equal(req.temperature, 0);
    assert.equal(req.max_tool_calls, 5);
    assert.equal(req.tools[0].type, 'web_search');
    assert.equal(req.tools[0].user_location.region, 'North Carolina');
  });

  it('drops temperature and adds room for reasoning on reasoning models', () => {
    const req = toResponsesRequest({ max_tokens: 300, temperature: 0, messages: [{ role: 'user', content: 'x' }] }, 'gpt-5-mini');
    assert.equal(req.temperature, undefined);
    assert.equal(req.max_output_tokens, 4000);
    assert.equal(req.tools, undefined);
  });

  it('turns a Responses reply into Messages text, citations, and search counts', () => {
    const msg = fromResponsesReply(REPLY);
    assert.equal(msg.content[0].text, '[{"orgName":"A"}]');
    assert.deepEqual(msg.content[0].citations, [{ url: 'https://example.org/volunteer' }]);
    assert.deepEqual(msg.usage, { input_tokens: 1200, output_tokens: 80, server_tool_use: { web_search_requests: 2 } });
    assert.equal(msg.stop_reason, 'end_turn');
    assert.equal(fromResponsesReply({ status: 'incomplete', output: [] }).stop_reason, 'max_tokens');
  });

  it('sends the bearer key to the Responses endpoint', async () => {
    const fetchImpl = fakeFetch();
    await openaiMessages({ max_tokens: 10, messages: [{ role: 'user', content: 'x' }] }, { apiKey: 'sk-test', fetchImpl });
    assert.equal(fetchImpl.calls[0].url, OPENAI_URL);
    assert.equal(fetchImpl.calls[0].init.headers.authorization, 'Bearer sk-test');
    await assert.rejects(openaiMessages({}, { apiKey: '' }), /OPENAI_API_KEY/);
  });

  it('is used by discover and the page reader when an OpenAI key is given', async () => {
    const fetchImpl = fakeFetch();
    const reply = await discover.callModel('x', { apiKey: '', openai: 'sk-test', fetchImpl });
    assert.equal(reply.text, '[{"orgName":"A"}]');
    assert.equal(discover.estimateCost(reply.usage).webSearches, 2);
    assert.equal(fetchImpl.calls[0].body.max_tool_calls, discover.SEARCHES_PER_CALL);

    const text = await htmlLlm.callAnthropic('page', { apiKey: '', openai: 'sk-test', fetchImpl: fakeFetch() });
    assert.equal(text, '[{"orgName":"A"}]');
  });
});
