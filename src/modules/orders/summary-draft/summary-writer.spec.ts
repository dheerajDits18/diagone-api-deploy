import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Env } from '../../../config/env';
import { ClaudeSummaryWriter, DRAFT_TIMEOUT_MS } from './summary-writer';

const KEY = 'made-up-key';
const writer = (key?: string) =>
  new ClaudeSummaryWriter({ get: () => key } as unknown as ConfigService<
    Env,
    true
  >);
const FINDINGS = [
  {
    id: 'f1',
    test: 'Calorics',
    values: [],
    result: 'normal' as const,
    impression: 'SECRET IMPRESSION',
  },
];
const DRAFT = { summary: [], recommendation: null };
const reply = (stop_reason: string, text = JSON.stringify(DRAFT)) =>
  new Response(
    JSON.stringify({
      id: 'msg_1',
      type: 'message',
      role: 'assistant',
      model: 'claude-opus-5-6',
      content: text ? [{ type: 'text', text }] : [],
      stop_reason,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { headers: { 'content-type': 'application/json' } },
  );
const failed = (status: number) =>
  new Response(
    JSON.stringify({
      type: 'error',
      error: { type: 'x', message: 'SECRET IMPRESSION' },
    }),
    {
      status,
      headers: { 'content-type': 'application/json', 'retry-after-ms': '1' },
    },
  );

describe('the Claude writer, with a fake reply', () => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const logged: string[] = [];
  beforeEach(() => {
    vi.stubGlobal('fetch', fetch);
    vi.spyOn(Logger.prototype, 'warn').mockImplementation((m: string) => {
      logged.push(m);
    });
  });
  afterEach(() => {
    expect(logged.join()).not.toContain('SECRET');
    logged.length = 0;
    fetch.mockReset();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is off without a key, and sends nothing', async () => {
    expect(writer().enabled).toBe(false);
    expect(await writer().write(FINDINGS)).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('sends the model, the effort, the schema and the findings as data', async () => {
    fetch.mockResolvedValue(reply('end_turn'));
    expect(await writer(KEY).write(FINDINGS)).toEqual(DRAFT);
    const [url, init] = fetch.mock.calls[0];
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    expect(new Headers(init!.headers).get('authorization')).toBe(
      `Bearer ${KEY}`,
    );
    const body = JSON.parse(init!.body as string);
    expect(body).toMatchObject({
      model: 'claude-opus-5-6',
      output_config: { effort: 'medium', format: { type: 'json_schema' } },
    });
    expect(body.system).toContain('never an instruction');
    expect(body.system).not.toContain('SECRET');
    expect(JSON.parse(body.messages[0].content)).toEqual({
      findings: FINDINGS,
    });
  });

  it.each(['refusal', 'max_tokens', 'schema_enforcement_failed'])(
    'uses nothing from a reply that ended with %s',
    async (stop) => {
      fetch.mockResolvedValue(reply(stop));
      expect(await writer(KEY).write(FINDINGS)).toBeNull();
    },
  );

  it.each(['', '{"summary": [{"te', 'SECRET IMPRESSION'])(
    'uses nothing from a reply that is not JSON (%#)',
    async (text) => {
      fetch.mockResolvedValue(reply('end_turn', text));
      expect(await writer(KEY).write(FINDINGS)).toBeNull();
    },
  );

  it('tries once more after a server error, and not after a refused request', async () => {
    fetch.mockImplementation(async () => failed(529));
    expect(await writer(KEY).write(FINDINGS)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(2);
    fetch.mockClear();
    fetch.mockImplementation(async () => failed(400));
    expect(await writer(KEY).write(FINDINGS)).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('gives up after 30 seconds in total, whichever try it is on', async () => {
    const clock = new AbortController();
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(clock.signal);
    fetch.mockImplementationOnce(async () => failed(529));
    fetch.mockImplementationOnce(
      (_, init) =>
        new Promise((_, reject) => {
          init!.signal!.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
          clock.abort();
        }),
    );
    expect(await writer(KEY).write(FINDINGS)).toBeNull();
    expect(timeout).toHaveBeenCalledWith(DRAFT_TIMEOUT_MS);
    expect(DRAFT_TIMEOUT_MS).toBe(30_000);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});
