import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Who gave the patient the preparation instructions, when and how (NS13). Null for visits already booked:
 * nobody recorded it, so they show the warning until someone does.
 */
export class PreparationGiven1799900000000 implements MigrationInterface {
  name = 'PreparationGiven1799900000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patient_order"
        ADD "preparation_given_at" TIMESTAMP WITH TIME ZONE,
        ADD "preparation_given_how" character varying(10),
        ADD "preparation_given_by" character varying(120),
        ADD "preparation_given_by_id" uuid,
        ADD CONSTRAINT "CHK_patient_order_preparation_how" CHECK ("preparation_given_how" IN ('printed', 'phone', 'other')),
        ADD CONSTRAINT "FK_a7c1bc523e71de60d25fdbadce4" FOREIGN KEY ("preparation_given_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`
      ALTER TABLE "patient_order"
        DROP CONSTRAINT "FK_a7c1bc523e71de60d25fdbadce4",
        DROP CONSTRAINT "CHK_patient_order_preparation_how",
        DROP COLUMN "preparation_given_by_id",
        DROP COLUMN "preparation_given_by",
        DROP COLUMN "preparation_given_how",
        DROP COLUMN "preparation_given_at"
    `);
  }
}
