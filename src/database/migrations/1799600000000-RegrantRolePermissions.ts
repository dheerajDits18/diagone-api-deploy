import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Grants again two permissions that a database can lose. The catalog sync on start deletes every
 * permission key the running code does not know, and its role grants go with it, but it never adds a
 * grant to a role that already exists. When migrations ran on a database while an older build was still
 * serving, that build's next start removed `test:manage`, so company owners lost the Tests screen.
 *
 * Grants `test:manage` to the shared built-in owner role (as TestBuilder did) and `report:sign_lab` to the
 * shared lab specialist role, if that role exists yet. Adds rows only, so it is safe where nothing was lost.
 */
export class RegrantRolePermissions1799600000000 implements MigrationInterface {
  name = 'RegrantRolePermissions1799600000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "permission" ("key", "module", "label", "description", "applies_to")
       VALUES
         ('test:manage', 'Tests', 'Manage tests', 'Turn tests on or off, add the company''s own, and set their questions, limits, preparation and report wording.', 'company'),
         ('report:sign_lab', 'Reports', 'Sign as the lab specialist', 'Read results and sign test reports at locations where the lab signs, or send results back to the technician.', 'company')
       ON CONFLICT ("key") DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO "role_permission" ("role_id", "permission_key")
       SELECT "id", 'test:manage' FROM "role" WHERE "key" = 'company_owner' AND "company_id" IS NULL
       ON CONFLICT DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO "role_permission" ("role_id", "permission_key")
       SELECT "id", 'report:sign_lab' FROM "role" WHERE "key" = 'lab_specialist' AND "company_id" IS NULL
       ON CONFLICT DO NOTHING`,
    );
  }

  /** Nothing to undo: the grants belong to the earlier migrations and the built-in roles. */
  public async down(): Promise<void> {}
}
