import { createHash, randomBytes } from 'node:crypto';
import { IsNull, type Repository } from 'typeorm';
import { newId } from '../../common/utils/ids';
import type { PasswordResetTokenEntity } from '../../database/entities';

export const INVITE_TTL_HOURS = 72;

/**
 * Creates a one-time set-password link for a new account. Only the token's hash is stored.
 * The link is a credential: never log it in production, never put it in audit text.
 */
export async function issueInvitation(
  tokens: Repository<PasswordResetTokenEntity>,
  userId: string,
  appUrl: string,
): Promise<{ link: string; expiresAt: Date }> {
  // One live link: a new one ends the earlier unused ones (SA8).
  await tokens.update({ userId, usedAt: IsNull() }, { usedAt: new Date() });
  const token = randomBytes(32).toString('base64url');
  const expiresAt = new Date(Date.now() + INVITE_TTL_HOURS * 3_600_000);
  await tokens.insert({
    id: newId('inv'),
    userId,
    tokenHash: createHash('sha256').update(token).digest('hex'),
    expiresAt,
    usedAt: null,
  });
  return {
    link: `${appUrl.replace(/\/+$/, '')}/reset-password?token=${token}&invite=1`,
    expiresAt,
  };
}
