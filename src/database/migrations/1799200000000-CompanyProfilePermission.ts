import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * A company's owner edits its own logo and contact details (SA13). Adds the `company:profile` permission
 * and grants it to the shared built-in owner role. The catalog sync on start adds new permission keys
 * but never changes a role that already exists, so the grant is made here. Adds rows only.
 */
export class CompanyProfilePermission1799200000000 implements MigrationInterface {
  name = 'CompanyProfilePermission1799200000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `INSERT INTO "permission" ("key", "module", "label", "description", "applies_to")
       VALUES ('company:profile', 'Company', 'Edit company profile', 'Change the company''s logo and contact details shown on its reports.', 'company')
       ON CONFLICT ("key") DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO "role_permission" ("role_id", "permission_key")
       SELECT "id", 'company:profile' FROM "role" WHERE "key" = 'company_owner' AND "company_id" IS NULL
       ON CONFLICT DO NOTHING`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "role_permission" WHERE "permission_key" = 'company:profile'`,
    );
    await queryRunner.query(
      `DELETE FROM "permission" WHERE "key" = 'company:profile'`,
    );
  }
}
