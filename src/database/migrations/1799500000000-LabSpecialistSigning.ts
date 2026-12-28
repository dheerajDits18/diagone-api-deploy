import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The lab's own specialist signs test reports where the location chooses it (L1 to L6).
 *
 * - `diagone_location.report_signer`: who signs there. Every location starts as `referring_doctor`,
 *   so nothing changes until a company switches a location.
 * - `app_user.licence_*`: the specialist's licence, checked when they sign.
 * - `report.signer_kind`, `signer_licence`: who signs this report and the licence it was signed
 *   under. Existing reports are `referring_doctor`, as they were signed or are being signed today.
 *   Sending results back uses the test builder's `result_revision` (TB5).
 * - `signature.signer_role` also allows `specialist`.
 * - `clinician_diagnosis`: the referring doctor's own diagnosis, added after the specialist signed.
 *
 * Adds columns with defaults and a new table only; no existing row changes. The new role and
 * permission are added by the catalog sync on start.
 */
export class LabSpecialistSigning1799500000000 implements MigrationInterface {
  name = 'LabSpecialistSigning1799500000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "diagone_location" ADD "report_signer" character varying(20) NOT NULL DEFAULT 'referring_doctor'`,
    );
    await queryRunner.query(
      `ALTER TABLE "diagone_location" ADD CONSTRAINT "CHK_diagone_location_report_signer" CHECK ("report_signer" IN ('referring_doctor', 'lab_specialist'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD "licence_profession" character varying(16)`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD "licence_number" character varying(40)`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD "licence_state" character(2)`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD "licence_expires_on" date`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "CHK_app_user_licence_profession" CHECK ("licence_profession" IN ('audiologist', 'physician'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" ADD "signer_kind" character varying(20) NOT NULL DEFAULT 'referring_doctor'`,
    );
    await queryRunner.query(`ALTER TABLE "report" ADD "signer_licence" jsonb`);
    await queryRunner.query(
      `ALTER TABLE "report" ADD CONSTRAINT "CHK_report_signer_kind" CHECK ("signer_kind" IN ('referring_doctor', 'lab_specialist'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" DROP CONSTRAINT "CHK_signature_signer_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" ADD CONSTRAINT "CHK_signature_signer_role" CHECK ("signer_role" IN ('patient', 'technician', 'doctor', 'specialist'))`,
    );
    await queryRunner.query(
      `CREATE TABLE "clinician_diagnosis" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "author_id" uuid, "author_name" character varying(120) NOT NULL, "text" text NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_clinician_diagnosis" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_clinician_diagnosis_order" ON "clinician_diagnosis" ("order_id") `,
    );
    await queryRunner.query(
      `ALTER TABLE "clinician_diagnosis" ADD CONSTRAINT "FK_clinician_diagnosis_order" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "clinician_diagnosis" ADD CONSTRAINT "FK_clinician_diagnosis_author" FOREIGN KEY ("author_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(`DROP TABLE "clinician_diagnosis"`);
    // Specialist signatures would break the old constraint, so it comes back unchecked for old rows.
    await queryRunner.query(
      `ALTER TABLE "signature" DROP CONSTRAINT "CHK_signature_signer_role"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" ADD CONSTRAINT "CHK_signature_signer_role" CHECK ("signer_role" IN ('patient', 'technician', 'doctor')) NOT VALID`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" DROP CONSTRAINT "CHK_report_signer_kind"`,
    );
    for (const c of ['signer_licence', 'signer_kind'])
      await queryRunner.query(`ALTER TABLE "report" DROP COLUMN "${c}"`);
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "CHK_app_user_licence_profession"`,
    );
    for (const c of [
      'licence_expires_on',
      'licence_state',
      'licence_number',
      'licence_profession',
    ])
      await queryRunner.query(`ALTER TABLE "app_user" DROP COLUMN "${c}"`);
    await queryRunner.query(
      `ALTER TABLE "diagone_location" DROP CONSTRAINT "CHK_diagone_location_report_signer"`,
    );
    await queryRunner.query(
      `ALTER TABLE "diagone_location" DROP COLUMN "report_signer"`,
    );
  }
}
