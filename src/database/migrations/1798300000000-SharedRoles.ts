import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Platform permissions: the Super Admin holds them, and no company role can. */
const PLATFORM_PERMISSIONS: [
  key: string,
  label: string,
  description: string,
][] = [
  [
    'company:manage',
    'Manage companies',
    'Create, rename, suspend and reactivate companies, and invite their owners.',
  ],
  [
    'catalog:manage',
    'Manage the shared catalog',
    'Edit the tests, question sets and settings every company uses.',
  ],
  [
    'user:impersonate',
    'Act as another user',
    'Sign in as another platform account for 30 minutes. Every action is audited.',
  ],
];
/** Permissions both platform and company roles can hold. */
const BOTH = ['user:manage', 'role:manage', 'audit:view'];

/**
 * Built-in roles are shared by every company instead of copied into each one.
 *
 * - `role.kind` (platform, operator, practice) replaces `role.is_super_admin`.
 * - `permission.applies_to` says which kinds may hold a permission. The Super Admin role now
 *   holds platform permissions explicitly instead of passing every check.
 * - Each company's copy of a built-in role is folded into the shared one when it still matches the
 *   built-in (same scope and permissions). A copy the company changed is kept as its own custom
 *   role, renamed `<key>_custom`, so no company loses a change.
 * - Two triggers keep users and grants consistent with role kinds and companies.
 *
 * `down` gives every company its own copies again. Renamed `_custom` roles keep their new keys.
 */
export class SharedRoles1798300000000 implements MigrationInterface {
  name = 'SharedRoles1798300000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(
      `ALTER TABLE "permission" ADD "applies_to" character varying(10) NOT NULL DEFAULT 'company'`,
    );
    await q.query(
      `ALTER TABLE "role" ADD "kind" character varying(10) NOT NULL DEFAULT 'operator'`,
    );
    await q.query(
      `UPDATE "permission" SET "applies_to" = 'both' WHERE "key" = ANY($1)`,
      [BOTH],
    );
    await q.query(
      `UPDATE "role" SET "kind" = CASE WHEN "is_super_admin" THEN 'platform' WHEN "scope" = 'practice' THEN 'practice' ELSE 'operator' END`,
    );

    // On an empty database the seed writes the catalog and roles; there is nothing to move.
    const hasData =
      ((await q.query(`SELECT 1 FROM "role" LIMIT 1`)) as unknown[]).length > 0;
    if (hasData) {
      for (const [key, label, description] of PLATFORM_PERMISSIONS) {
        await q.query(
          `INSERT INTO "permission" ("key", "module", "label", "description", "built_in", "applies_to") VALUES ($1, 'Platform', $2, $3, true, 'platform')
           ON CONFLICT ("key") DO UPDATE SET "applies_to" = 'platform', "built_in" = true`,
          [key, label, description],
        );
      }
      // The Super Admin used to pass every check. Now it holds what the platform needs, and no company permission.
      await q.query(
        `DELETE FROM "role_permission" rp USING "role" r, "permission" p WHERE rp."role_id" = r."id" AND p."key" = rp."permission_key" AND r."kind" = 'platform' AND p."applies_to" = 'company'`,
      );
      await q.query(`
        INSERT INTO "role_permission" ("role_id", "permission_key")
        SELECT r."id", p."key" FROM "role" r CROSS JOIN "permission" p WHERE r."kind" = 'platform' AND p."applies_to" IN ('platform', 'both')
        ON CONFLICT DO NOTHING`);
      // A company role cannot keep a platform permission.
      await q.query(
        `DELETE FROM "role_permission" rp USING "role" r, "permission" p WHERE rp."role_id" = r."id" AND p."key" = rp."permission_key" AND r."kind" <> 'platform' AND p."applies_to" = 'platform'`,
      );

      // Pair each company role with the built-in of the same key, and note whether the company changed it.
      await q.query(`
        CREATE TEMP TABLE "role_merge" ON COMMIT DROP AS
        SELECT c."id" AS "copy_id", t."id" AS "builtin_id", (
          c."scope" = t."scope"
          AND NOT EXISTS (SELECT "permission_key" FROM "role_permission" WHERE "role_id" = c."id" EXCEPT SELECT "permission_key" FROM "role_permission" WHERE "role_id" = t."id")
          AND NOT EXISTS (SELECT "permission_key" FROM "role_permission" WHERE "role_id" = t."id" EXCEPT SELECT "permission_key" FROM "role_permission" WHERE "role_id" = c."id")
        ) AS "same"
        FROM "role" c JOIN "role" t ON t."key" = c."key" AND t."company_id" IS NULL AND t."kind" <> 'platform'
        WHERE c."company_id" IS NOT NULL`);
      await q.query(
        `UPDATE "app_user" u SET "role_id" = m."builtin_id" FROM "role_merge" m WHERE m."same" AND u."role_id" = m."copy_id"`,
      );
      await q.query(
        `DELETE FROM "role" WHERE "id" IN (SELECT "copy_id" FROM "role_merge" WHERE "same")`,
      );
      await q.query(`
        UPDATE "role" r SET "key" = left(r."key", 33) || '_custom', "label" = left(r."label", 111) || ' (custom)', "built_in" = false
        FROM "role_merge" m WHERE NOT m."same" AND r."id" = m."copy_id"`);
    }

    await q.query(`ALTER TABLE "role" DROP COLUMN "is_super_admin"`);

    // A platform user has no company; a company user holds a built-in role or one of their own company's roles.
    await q.query(`
      CREATE OR REPLACE FUNCTION app_user_role_check() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE r record;
      BEGIN
        SELECT "kind", "company_id" INTO r FROM "role" WHERE "id" = NEW."role_id";
        IF (r."kind" = 'platform') <> (NEW."company_id" IS NULL) THEN
          RAISE EXCEPTION 'app_user %: a platform role needs no company, and any other role needs one', NEW."id" USING ERRCODE = '23514';
        END IF;
        IF r."company_id" IS NOT NULL AND r."company_id" IS DISTINCT FROM NEW."company_id" THEN
          RAISE EXCEPTION 'app_user %: the role belongs to another company', NEW."id" USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(
      `CREATE TRIGGER app_user_role_check BEFORE INSERT OR UPDATE OF "role_id", "company_id" ON "app_user" FOR EACH ROW EXECUTE FUNCTION app_user_role_check()`,
    );

    // A permission goes only to the role kinds it applies to.
    await q.query(`
      CREATE OR REPLACE FUNCTION role_permission_kind_check() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE k text; a text;
      BEGIN
        SELECT r."kind", p."applies_to" INTO k, a FROM "role" r, "permission" p WHERE r."id" = NEW."role_id" AND p."key" = NEW."permission_key";
        IF a <> 'both' AND (k = 'platform') <> (a = 'platform') THEN
          RAISE EXCEPTION 'permission % does not apply to % roles', NEW."permission_key", k USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$`);
    await q.query(
      `CREATE TRIGGER role_permission_kind_check BEFORE INSERT OR UPDATE ON "role_permission" FOR EACH ROW EXECUTE FUNCTION role_permission_kind_check()`,
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(
      `DROP TRIGGER IF EXISTS role_permission_kind_check ON "role_permission"`,
    );
    await q.query(`DROP FUNCTION IF EXISTS role_permission_kind_check()`);
    await q.query(`DROP TRIGGER IF EXISTS app_user_role_check ON "app_user"`);
    await q.query(`DROP FUNCTION IF EXISTS app_user_role_check()`);
    await q.query(
      `ALTER TABLE "role" ADD "is_super_admin" boolean NOT NULL DEFAULT false`,
    );
    await q.query(
      `UPDATE "role" SET "is_super_admin" = true WHERE "kind" = 'platform'`,
    );

    // Every company gets its own copy of each built-in role again, and its users move to the copies.
    await q.query(`
      INSERT INTO "role" ("id", "company_id", "key", "label", "short_label", "description", "home", "scope", "is_super_admin", "built_in", "kind", "version")
      SELECT 'rc_' || substr(md5(c."id" || t."id"), 1, 20), c."id", t."key", t."label", t."short_label", t."description", t."home", t."scope", false, true, t."kind", 1
      FROM "company" c CROSS JOIN "role" t WHERE t."company_id" IS NULL AND t."kind" <> 'platform'`);
    await q.query(`
      INSERT INTO "role_permission" ("role_id", "permission_key")
      SELECT 'rc_' || substr(md5(c."id" || t."id"), 1, 20), rp."permission_key"
      FROM "company" c CROSS JOIN "role" t JOIN "role_permission" rp ON rp."role_id" = t."id" WHERE t."company_id" IS NULL AND t."kind" <> 'platform'`);
    await q.query(`
      UPDATE "app_user" u SET "role_id" = 'rc_' || substr(md5(u."company_id" || t."id"), 1, 20)
      FROM "role" t WHERE t."id" = u."role_id" AND t."company_id" IS NULL AND t."kind" <> 'platform' AND u."company_id" IS NOT NULL`);

    await q.query(
      `DELETE FROM "role_permission" rp USING "role" r WHERE rp."role_id" = r."id" AND r."kind" = 'platform'`,
    );
    await q.query(`DELETE FROM "permission" WHERE "key" = ANY($1)`, [
      PLATFORM_PERMISSIONS.map(([key]) => key),
    ]);
    await q.query(`ALTER TABLE "role" DROP COLUMN "kind"`);
    await q.query(`ALTER TABLE "permission" DROP COLUMN "applies_to"`);
  }
}
