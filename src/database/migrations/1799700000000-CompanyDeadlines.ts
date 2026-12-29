import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Each company's own deadlines and extra closed days. Two new tables only: no existing row changes,
 * and a company without a row keeps the defaults.
 */
export class CompanyDeadlines1799700000000 implements MigrationInterface {
  name = 'CompanyDeadlines1799700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "company_deadline" ("company_id" uuid NOT NULL, "verify_days" smallint NOT NULL, "release_days" smallint NOT NULL, "report_due_days" smallint NOT NULL, "report_warning_days" smallint NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "CHK_company_deadline_verify" CHECK ("verify_days" BETWEEN 1 AND 3), CONSTRAINT "CHK_company_deadline_release" CHECK ("release_days" BETWEEN 1 AND 3), CONSTRAINT "CHK_company_deadline_report_due" CHECK ("report_due_days" BETWEEN 1 AND 10), CONSTRAINT "CHK_company_deadline_report_warning" CHECK ("report_warning_days" >= 0 AND "report_warning_days" < "report_due_days"), CONSTRAINT "PK_company_deadline" PRIMARY KEY ("company_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "company_closed_day" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "date" date NOT NULL, "reason" character varying(120) NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_company_closed_day" UNIQUE ("company_id", "date"), CONSTRAINT "PK_company_closed_day" PRIMARY KEY ("id"))`,
    );
    for (const table of ['company_deadline', 'company_closed_day'])
      await queryRunner.query(
        `ALTER TABLE "${table}" ADD CONSTRAINT "FK_${table}_company" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
      );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "company_closed_day"`);
    await queryRunner.query(`DROP TABLE "company_deadline"`);
  }
}
