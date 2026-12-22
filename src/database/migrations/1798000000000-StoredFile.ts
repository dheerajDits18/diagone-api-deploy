import type { MigrationInterface, QueryRunner } from "typeorm";

/** Uploaded files are kept in Postgres (B4). New table only; nothing existing is changed. */
export class StoredFile1798000000000 implements MigrationInterface {
    name = 'StoredFile1798000000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`CREATE TABLE "stored_file" ("key" character varying(300) NOT NULL, "data" bytea NOT NULL, "size_bytes" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_stored_file_key" PRIMARY KEY ("key"))`);
    }

    public async down(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`DROP TABLE "stored_file"`);
    }
}
