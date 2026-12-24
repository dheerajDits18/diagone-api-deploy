import { MigrationInterface, QueryRunner } from 'typeorm';

/** Each company's report letterhead: contact details and an optional logo (a StorageService key). */
export class CompanyLetterhead1799100000000 implements MigrationInterface {
  name = 'CompanyLetterhead1799100000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "company" ADD "phone" character varying(40) NOT NULL DEFAULT '', ADD "fax" character varying(40) NOT NULL DEFAULT '', ADD "email" character varying(254) NOT NULL DEFAULT '', ADD "website" character varying(200) NOT NULL DEFAULT '', ADD "logo_key" character varying(300)`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `ALTER TABLE "company" DROP COLUMN "logo_key", DROP COLUMN "website", DROP COLUMN "email", DROP COLUMN "fax", DROP COLUMN "phone"`,
    );
  }
}
