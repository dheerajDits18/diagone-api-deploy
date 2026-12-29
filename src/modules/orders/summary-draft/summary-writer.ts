import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../../../config/env';
import { DRAFT_RULES, DRAFT_SCHEMA, type SentFinding } from './draft-prompt';

/**
 * Asks an AI for a draft. This is the only place that knows the provider: another one needs a class
 * like `ClaudeSummaryWriter` and one line in `orders.module.ts`.
 */
export abstract class SummaryWriter {
  /** False while no key is set. The feature is then off. */
  abstract get enabled(): boolean;
  /** The reply, unchecked. Null when there is none to use, whatever the cause. It never throws. */
  abstract write(findings: SentFinding[]): Promise<unknown>;
}

export const DRAFT_MODEL = 'claude-opus-5-6';
/** In total, with the retry. */
export const DRAFT_TIMEOUT_MS = 30_000;

/**
 * The findings go to Anthropic, which keeps requests to this model for 30 days. Never log what is
 * sent or what comes back, nor an error's message, which can repeat it.
 */
@Injectable()
export class ClaudeSummaryWriter extends SummaryWriter {
  private readonly logger = new Logger('SummaryDraft');

  constructor(private readonly config: ConfigService<Env, true>) {
    super();
  }

  private get key(): string | undefined {
    return this.config.get('ANTHROPIC_API_KEY', { infer: true });
  }

  get enabled(): boolean {
    return !!this.key;
  }

  async write(findings: SentFinding[]): Promise<unknown> {
    if (!this.key) return null;
    try {
      const client = new Anthropic({
        apiKey: this.key,
        // Only the settings given here count, never others from the environment.
        authToken: null,
        baseURL: 'https://api.anthropic.com',
        logLevel: 'off',
        maxRetries: 1,
        timeout: DRAFT_TIMEOUT_MS,
      });
      const reply = await client.messages.create(
        {
          model: DRAFT_MODEL,
          // Its thinking counts towards this too.
          max_tokens: 8000,
          system: DRAFT_RULES,
          messages: [{ role: 'user', content: JSON.stringify({ findings }) }],
          output_config: {
            effort: 'medium',
            format: { type: 'json_schema', schema: DRAFT_SCHEMA },
          },
        },
        // `timeout` is for each try. This one covers them all.
        { signal: AbortSignal.timeout(DRAFT_TIMEOUT_MS) },
      );
      // Anything else is a refusal, a reply that was cut off, or one that does not fit the schema.
      if (reply.stop_reason !== 'end_turn') {
        this.logger.warn(
          `No draft: the reply ended with ${reply.stop_reason}.`,
        );
        return null;
      }
      const text = reply.content
        .flatMap((block) => (block.type === 'text' ? [block.text] : []))
        .join('');
      return JSON.parse(text) as unknown;
    } catch (e) {
      const status = e instanceof Anthropic.APIError ? e.status : undefined;
      this.logger.warn(
        `No draft: ${e instanceof Error ? e.constructor.name : 'unknown error'}${status ? ` (HTTP ${status})` : ''}.`,
      );
      return null;
    }
  }
}
