import { MigrationInterface, QueryRunner } from 'typeorm';

/** How many AI summary drafts were asked for on a report (AI8). Null means none, so no row changes. */
export class SummaryDraftCount1800000000000 implements MigrationInterface {
  name = 'SummaryDraftCount1800000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "report" ADD "summary_drafts" integer`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "report" DROP COLUMN "summary_drafts"`,
    );
  }
}
