import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The day a report starts to show "Due soon", saved with its due date so that a later change of the
 * company's rules does not move it. Null for reports already waiting: they show only "overdue", as before.
 */
export class ReportWarningDate1799800000000 implements MigrationInterface {
  name = 'ReportWarningDate1799800000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD "report_warning_date" date`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP COLUMN "report_warning_date"`,
    );
  }
}
