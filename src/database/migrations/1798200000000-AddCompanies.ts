import type { MigrationInterface, QueryRunner } from 'typeorm';

/** Tables whose rows belong to one company. Child rows (order tests, documents...) follow their parent. */
const REQUIRED = ['user_group', 'role_matrix', 'diagone_location', 'practice', 'provider', 'technician', 'patient', 'patient_order'];
/** Null allowed: Super Admins and the platform roles, templates and events. */
const OPTIONAL = ['role', 'app_user', 'audit_event'];
const DEFAULT_COMPANY = 'co_default';

/** Permissions of the company owner: everything operations holds, plus user, role and practice administration. */
const OWNER_EXTRA = ['user:manage', 'role:manage', 'practice:admin'];

/**
 * Adds companies (operators). On a database with data, everything moves into one default company,
 * its existing roles become that company's roles, and a copy of each becomes a template.
 * On an empty database only the schema changes; the seed creates the companies.
 *
 * `down` works only while a single company exists: role keys must be unique again.
 */
export class AddCompanies1798200000000 implements MigrationInterface {
  name = 'AddCompanies1798200000000';

  public async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE "company" ("id" character varying(40) NOT NULL, "name" character varying(160) NOT NULL, "name_key" character varying(160) NOT NULL, "status" character varying(12) NOT NULL DEFAULT 'active', "created_by" character varying(40), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "PK_company" PRIMARY KEY ("id"))`);
    await q.query(`CREATE UNIQUE INDEX "UQ_company_name_key" ON "company" ("name_key")`);
    for (const t of [...REQUIRED, ...OPTIONAL]) await q.query(`ALTER TABLE "${t}" ADD "company_id" character varying(40)`);

    const hasData = ((await q.query(`SELECT 1 FROM "role" LIMIT 1`)) as unknown[]).length > 0;
    if (hasData) {
      await q.query(`INSERT INTO "company" ("id", "name", "name_key", "status", "version") VALUES ($1, 'Demo operator', 'demo operator', 'active', 1)`, [DEFAULT_COMPANY]);
      for (const t of REQUIRED) await q.query(`UPDATE "${t}" SET "company_id" = $1`, [DEFAULT_COMPANY]);
      // The audit trail is append-only. Its trigger is paused for this one backfill, inside the migration's transaction.
      await q.query(`ALTER TABLE "audit_event" DISABLE TRIGGER audit_event_no_update`);
      await q.query(`UPDATE "audit_event" SET "company_id" = $1`, [DEFAULT_COMPANY]);
      await q.query(`ALTER TABLE "audit_event" ENABLE TRIGGER audit_event_no_update`);
      await q.query(`UPDATE "role" SET "company_id" = $1 WHERE NOT "is_super_admin"`, [DEFAULT_COMPANY]);
      await q.query(`UPDATE "app_user" u SET "company_id" = $1 FROM "role" r WHERE r."id" = u."role_id" AND NOT r."is_super_admin"`, [DEFAULT_COMPANY]);
    }

    await q.query(`ALTER TABLE "role_matrix" DROP CONSTRAINT "PK_dd371de40b2d182d85608434619"`);
    for (const t of REQUIRED) await q.query(`ALTER TABLE "${t}" ALTER COLUMN "company_id" SET NOT NULL`);
    await q.query(`ALTER TABLE "role_matrix" ADD CONSTRAINT "PK_role_matrix" PRIMARY KEY ("company_id", "role_name")`);

    await q.query(`DROP INDEX "public"."IDX_128d7c8c9af53479d0b9e00eb5"`);
    await q.query(`CREATE UNIQUE INDEX "UQ_role_company_key" ON "role" ("company_id", "key") WHERE "company_id" IS NOT NULL`);
    await q.query(`CREATE UNIQUE INDEX "UQ_role_template_key" ON "role" ("key") WHERE "company_id" IS NULL`);
    for (const t of ['app_user', 'user_group', 'diagone_location', 'practice', 'provider', 'technician', 'patient', 'patient_order', 'audit_event']) {
      await q.query(`CREATE INDEX "IDX_${t}_company" ON "${t}" ("company_id")`);
    }
    for (const t of [...REQUIRED, ...OPTIONAL]) {
      await q.query(`ALTER TABLE "${t}" ADD CONSTRAINT "FK_${t}_company" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`);
    }

    if (hasData) {
      await this.addOwnerRole(q, DEFAULT_COMPANY);
      // Templates: a copy of every company role, with its permissions.
      await q.query(`
        INSERT INTO "role" ("id", "company_id", "key", "label", "short_label", "description", "home", "scope", "is_super_admin", "built_in", "version")
        SELECT 'rt_' || substr(md5(r."id"), 1, 20), NULL, r."key", r."label", r."short_label", r."description", r."home", r."scope", false, r."built_in", 1
        FROM "role" r WHERE r."company_id" = $1`, [DEFAULT_COMPANY]);
      await q.query(`
        INSERT INTO "role_permission" ("role_id", "permission_key")
        SELECT 'rt_' || substr(md5(rp."role_id"), 1, 20), rp."permission_key"
        FROM "role_permission" rp JOIN "role" r ON r."id" = rp."role_id" WHERE r."company_id" = $1`, [DEFAULT_COMPANY]);
    }
  }

  /** The company owner role, built from the company's operations role. */
  private async addOwnerRole(q: QueryRunner, companyId: string): Promise<void> {
    const id = `ro_owner_${companyId}`.slice(0, 40);
    await q.query(
      `INSERT INTO "role" ("id", "company_id", "key", "label", "short_label", "description", "home", "scope", "is_super_admin", "built_in", "version")
       VALUES ($1, $2, 'company_owner', 'Company Owner', 'Owner', 'Runs the company: its users, roles, practices and every order.', 'dashboard', 'all', false, true, 1)`,
      [id, companyId],
    );
    await q.query(
      `INSERT INTO "role_permission" ("role_id", "permission_key")
       SELECT DISTINCT $1, k FROM (
         SELECT rp."permission_key" AS k FROM "role_permission" rp JOIN "role" r ON r."id" = rp."role_id" WHERE r."company_id" = $2 AND r."key" = 'operations'
         UNION SELECT unnest($3::text[])
       ) keys JOIN "permission" p ON p."key" = keys.k`,
      [id, companyId, OWNER_EXTRA],
    );
  }

  public async down(q: QueryRunner): Promise<void> {
    await q.query(`DELETE FROM "role" WHERE "company_id" IS NULL AND NOT "is_super_admin"`);
    await q.query(`
      UPDATE "app_user" u SET "role_id" = ops."id" FROM "role" own, "role" ops
      WHERE u."role_id" = own."id" AND own."key" = 'company_owner' AND ops."key" = 'operations' AND ops."company_id" = own."company_id"`);
    await q.query(`DELETE FROM "role" WHERE "key" = 'company_owner'`);
    for (const t of [...REQUIRED, ...OPTIONAL]) await q.query(`ALTER TABLE "${t}" DROP CONSTRAINT "FK_${t}_company"`);
    for (const t of ['app_user', 'user_group', 'diagone_location', 'practice', 'provider', 'technician', 'patient', 'patient_order', 'audit_event']) {
      await q.query(`DROP INDEX "public"."IDX_${t}_company"`);
    }
    await q.query(`DROP INDEX "public"."UQ_role_template_key"`);
    await q.query(`DROP INDEX "public"."UQ_role_company_key"`);
    await q.query(`CREATE UNIQUE INDEX "IDX_128d7c8c9af53479d0b9e00eb5" ON "role" ("key")`);
    await q.query(`ALTER TABLE "role_matrix" DROP CONSTRAINT "PK_role_matrix"`);
    for (const t of [...REQUIRED, ...OPTIONAL]) await q.query(`ALTER TABLE "${t}" DROP COLUMN "company_id"`);
    await q.query(`ALTER TABLE "role_matrix" ADD CONSTRAINT "PK_dd371de40b2d182d85608434619" PRIMARY KEY ("role_name")`);
    await q.query(`DROP TABLE "company"`);
  }
}
