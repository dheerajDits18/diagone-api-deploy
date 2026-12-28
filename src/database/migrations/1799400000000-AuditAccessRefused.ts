import { MigrationInterface, QueryRunner } from 'typeorm';

const BEFORE = `'order', 'booking', 'insurance', 'testing', 'signature', 'report', 'phi_access', 'intake', 'billing', 'session', 'admin'`;

/** Refused attempts get their own audit category, so the activity lists can show them (Fix 2). */
export class AuditAccessRefused1799400000000 implements MigrationInterface {
  name = 'AuditAccessRefused1799400000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "audit_event" DROP CONSTRAINT "CHK_audit_event_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_event" ADD CONSTRAINT "CHK_audit_event_category" CHECK ("category" IN (${BEFORE}, 'access_refused'))`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    // audit_event is append-only, so refused rows stay; the old check is added back without validating them.
    await queryRunner.query(
      `ALTER TABLE "audit_event" DROP CONSTRAINT "CHK_audit_event_category"`,
    );
    await queryRunner.query(
      `ALTER TABLE "audit_event" ADD CONSTRAINT "CHK_audit_event_category" CHECK ("category" IN (${BEFORE})) NOT VALID`,
    );
  }
}
