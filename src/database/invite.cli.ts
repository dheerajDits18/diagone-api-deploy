/**
 * Creates a one-time set-password link (72 h) for an existing account:
 *
 *   npm run invite -- person@example.com
 *
 * The link is a credential. It is appended to invites.local.txt (git-ignored) in the repo's root
 * folder, wherever the command is run from. It is never printed,
 * so hand it to the person yourself and delete the line once used. Uses DATABASE_URL and
 * APP_URL from the environment: check both before running against a hosted database.
 */
import 'dotenv/config';
import { appendFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { issueInvitation } from '../modules/auth/invitation';
import dataSource from './data-source';
import { PasswordResetTokenEntity, UserEntity } from './entities';

/** Next to package.json (from src/database or dist/database), so the .gitignore entry always covers it. */
const OUT = resolve(__dirname, '..', '..', 'invites.local.txt');

async function main(): Promise<void> {
  const email = process.argv[2]?.trim();
  if (!email) throw new Error('Usage: npm run invite -- <email>');
  const appUrl = process.env.APP_URL ?? 'http://localhost:3000';
  await dataSource.initialize();
  const user = await dataSource
    .getRepository(UserEntity)
    .createQueryBuilder('u')
    .where('lower(u.email) = lower(:email)', { email })
    .getOne();
  if (!user) throw new Error('No account has that email.');
  if (user.status !== 'active')
    throw new Error(`Account ${user.id} is not active.`);
  const { link, expiresAt } = await issueInvitation(
    dataSource.getRepository(PasswordResetTokenEntity),
    user.id,
    appUrl,
  );
  appendFileSync(OUT, `${user.email}\t${expiresAt.toISOString()}\t${link}\n`, {
    mode: 0o600,
  });
  console.log(
    `Invitation for user ${user.id} created, expires ${expiresAt.toISOString()}, app ${new URL(appUrl).origin}. Link saved to ${OUT}.`,
  );
}

main()
  .then(() => dataSource.destroy())
  .catch(async (e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    await dataSource.destroy().catch(() => undefined);
    process.exit(1);
  });
