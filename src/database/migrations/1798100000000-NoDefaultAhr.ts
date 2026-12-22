import type { MigrationInterface, QueryRunner } from "typeorm";

/**
 * Data only, no schema change. Active Head Rotation (92546) stays in each practice's panel but is no
 * longer preselected on new orders: its CPT code ends on 1 Jan 2027. Practices can still tick it by hand.
 */
export class NoDefaultAhr1798100000000 implements MigrationInterface {
    name = 'NoDefaultAhr1798100000000'

    public async up(queryRunner: QueryRunner): Promise<void> {
        await queryRunner.query(`UPDATE "practice_panel_item" SET "default_selected" = false WHERE "test_id" = 'aht' AND "default_selected" = true`);
    }

    public async down(): Promise<void> {
        // Which practices had it preselected is not recorded, so this is not reversed.
    }
}
