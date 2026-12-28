import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Version 1 of every standard test that has none, from the test's own details, with every current
 * medical history question. No measured values, limits or preparation text: a company adds those.
 */
export const FIRST_VERSIONS_SQL = `
  INSERT INTO "test_version" ("id", "test_id", "company_id", "version_no", "status", "name", "cpt", "description", "testing_prompt", "profile", "published_at", "published_by")
  SELECT gen_random_uuid(), t."id", NULL, 1, 'published', t."name", t."cpt", t."description", t."testing_prompt",
    jsonb_build_object(
      'questions', '[]'::jsonb,
      'values', '[]'::jsonb,
      'historyQuestionIds', COALESCE((
        SELECT jsonb_agg(q->'id') FROM jsonb_array_elements((
          SELECT "questions" FROM "question_set"
          WHERE "scope" = 'medical_history' AND "company_id" IS NULL AND "published_at" IS NOT NULL
          ORDER BY "version" DESC LIMIT 1)) q), '[]'::jsonb),
      'preparation', '',
      'report', jsonb_build_object('heading', t."name", 'text', '', 'phrases', '[]'::jsonb, 'resultRequired', true)),
    t."created_at", 'Diagone'
  FROM "test" t
  WHERE t."company_id" IS NULL
    AND NOT EXISTS (SELECT 1 FROM "test_version" v WHERE v."test_id" = t."id")`;

/** Orders already submitted keep what they started with: version 1 and the questions they were asked. */
export const PIN_ORDERS_SQL = [
  `UPDATE "order_test" ot SET "test_version_id" = v."id"
   FROM "patient_order" o, "test_version" v
   WHERE o."id" = ot."order_id" AND o."status" <> 'draft' AND ot."test_version_id" IS NULL
     AND v."test_id" = ot."test_id" AND v."company_id" IS NULL AND v."version_no" = 1`,
  `UPDATE "patient_order" o SET "history_form" = (
     SELECT jsonb_build_object('questionSetId', q."id", 'questionSetVersion', q."version", 'questions', q."questions")
     FROM "question_set" q
     WHERE q."scope" = 'medical_history' AND q."company_id" IS NULL
     ORDER BY (q."id"::text = COALESCE(o."results_medical_history", o."medical_history_draft")->>'questionSetId') DESC NULLS LAST, q."version" DESC
     LIMIT 1)
   WHERE o."status" <> 'draft' AND o."history_form" IS NULL`,
];

/**
 * The test builder: numbered test versions, tests that belong to a company, and orders that keep the
 * version they were submitted with. Published versions are locked by a trigger, and three more
 * triggers keep a company's own tests out of every other company.
 */
export class TestBuilder1799300000000 implements MigrationInterface {
  name = 'TestBuilder1799300000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP INDEX "public"."IDX_4b6889c2fd66ecdd22d0eae882"`,
    );
    await queryRunner.query(
      `CREATE TABLE "report_finding" ("id" uuid NOT NULL, "report_id" uuid NOT NULL, "order_test_id" uuid NOT NULL, "result" character varying(10), "impression" text NOT NULL DEFAULT '', CONSTRAINT "UQ_report_finding_test" UNIQUE ("report_id", "order_test_id"), CONSTRAINT "CHK_report_finding_result" CHECK ("result" IN ('normal', 'abnormal')), CONSTRAINT "PK_09bab3944dc9b3465df0343b7d3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_report_finding_order_test" ON "report_finding"  ("order_test_id")`,
    );
    await queryRunner.query(
      `CREATE TABLE "result_revision" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "reason" text NOT NULL, "before" jsonb NOT NULL, "sent_back_by" character varying(120) NOT NULL, "sent_back_by_id" uuid, "sent_back_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_4f962d4d265338501aa61e50d13" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_result_revision_order" ON "result_revision"  ("order_id")`,
    );
    await queryRunner.query(
      `CREATE TABLE "test_version" ("id" uuid NOT NULL, "test_id" uuid NOT NULL, "company_id" uuid, "version_no" integer NOT NULL, "status" character varying(10) NOT NULL, "name" character varying(160) NOT NULL, "cpt" character varying(10) NOT NULL, "description" text NOT NULL, "testing_prompt" text NOT NULL, "profile" jsonb NOT NULL, "published_at" TIMESTAMP WITH TIME ZONE, "published_by" character varying(120), "published_by_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_test_version_published_at" CHECK (("status" = 'published') = ("published_at" IS NOT NULL)), CONSTRAINT "CHK_test_version_status" CHECK ("status" IN ('draft', 'published')), CONSTRAINT "PK_481b32a8cdb5b878d9548e1c4d5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_test_version_test" ON "test_version"  ("test_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_version_company_draft" ON "test_version"  ("company_id", "test_id") WHERE "company_id" IS NOT NULL AND "status" = 'draft'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_version_standard_draft" ON "test_version"  ("test_id") WHERE "company_id" IS NULL AND "status" = 'draft'`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_version_company_no" ON "test_version"  ("company_id", "test_id", "version_no") WHERE "company_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_version_standard_no" ON "test_version"  ("test_id", "version_no") WHERE "company_id" IS NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "company_test" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "test_id" uuid NOT NULL, "is_on" boolean NOT NULL, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_company_test" UNIQUE ("company_id", "test_id"), CONSTRAINT "PK_3dd2a58e6d6d140251978b9abfa" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_company_test_test" ON "company_test"  ("test_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD "history_form" jsonb`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD "cst_section" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD "report_format" character varying(10) NOT NULL DEFAULT 'fixed'`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD "test_version_id" uuid`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD "answers" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD "measured_values" jsonb NOT NULL DEFAULT '[]'`,
    );
    await queryRunner.query(
      `ALTER TABLE "company" ADD "cst_section" boolean NOT NULL DEFAULT true`,
    );
    await queryRunner.query(`ALTER TABLE "test" ADD "company_id" uuid`);
    await queryRunner.query(`ALTER TABLE "question_set" ADD "company_id" uuid`);
    await queryRunner.query(
      `CREATE INDEX "IDX_order_test_version" ON "order_test"  ("test_version_id")`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_company_code" ON "test"  ("company_id", "code") WHERE "company_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_test_standard_code" ON "test"  ("code") WHERE "company_id" IS NULL`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_question_set_company" ON "question_set"  ("company_id")`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "CHK_patient_order_report_format" CHECK ("report_format" IN ('fixed', 'by_test'))`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD CONSTRAINT "FK_0dd5f83fdda723450b863c8dd74" FOREIGN KEY ("test_version_id") REFERENCES "test_version"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "report_finding" ADD CONSTRAINT "FK_d89b7402399ebe8664ad2d25b5b" FOREIGN KEY ("report_id") REFERENCES "report"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "report_finding" ADD CONSTRAINT "FK_11ef4eff0cd17a9605ba6434190" FOREIGN KEY ("order_test_id") REFERENCES "order_test"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_revision" ADD CONSTRAINT "FK_da50036fadd0f6dea7ac14c6f26" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_revision" ADD CONSTRAINT "FK_fc66d226e936007d28dd50d99d9" FOREIGN KEY ("sent_back_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "test" ADD CONSTRAINT "FK_8e45b4ac947e93644c88d1977a8" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" ADD CONSTRAINT "FK_2dbcdc3b1c3dffa4627075f1ffe" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" ADD CONSTRAINT "FK_19de1167a4b20f8ceaaae2063f7" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" ADD CONSTRAINT "FK_75e32e9804dd5dc955eb547ff12" FOREIGN KEY ("published_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "company_test" ADD CONSTRAINT "FK_fae9f5827e01833686dabc613d7" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "company_test" ADD CONSTRAINT "FK_dcbdf49952b359ccbed323c2d06" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "question_set" ADD CONSTRAINT "FK_000c26a8b0f95f891bf265defd3" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );

    await queryRunner.query(FIRST_VERSIONS_SQL);
    for (const sql of PIN_ORDERS_SQL) await queryRunner.query(sql);

    // A published version never changes. Only the link to the publisher's account may be cleared.
    await queryRunner.query(`
      CREATE FUNCTION test_version_locked() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD."status" = 'published' AND (TG_OP = 'DELETE' OR to_jsonb(NEW) - 'published_by_id' <> to_jsonb(OLD) - 'published_by_id') THEN
          RAISE EXCEPTION 'test_version %: a published version cannot be changed', OLD."id" USING ERRCODE = '23514';
        END IF;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$`);
    await queryRunner.query(
      `CREATE TRIGGER test_version_locked BEFORE UPDATE OR DELETE ON "test_version" FOR EACH ROW EXECUTE FUNCTION test_version_locked()`,
    );
    await queryRunner.query(`
      CREATE FUNCTION question_set_locked() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF OLD."published_at" IS NOT NULL THEN
          RAISE EXCEPTION 'question_set %: a published set cannot be changed', OLD."id" USING ERRCODE = '23514';
        END IF;
        IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
        RETURN NEW;
      END $$`);
    await queryRunner.query(
      `CREATE TRIGGER question_set_locked BEFORE UPDATE OR DELETE ON "question_set" FOR EACH ROW EXECUTE FUNCTION question_set_locked()`,
    );

    // A company's own test is used only inside that company.
    await queryRunner.query(`
      CREATE FUNCTION test_company_check() RETURNS trigger LANGUAGE plpgsql AS $$
      DECLARE owner uuid; used_by uuid; v record;
      BEGIN
        SELECT "company_id" INTO owner FROM "test" WHERE "id" = NEW."test_id";
        IF NOT FOUND THEN RETURN NEW; END IF; -- The foreign key refuses it.
        IF TG_TABLE_NAME = 'order_test' THEN
          SELECT "company_id" INTO used_by FROM "patient_order" WHERE "id" = NEW."order_id";
          IF NEW."test_version_id" IS NOT NULL THEN
            SELECT "test_id", "company_id" INTO v FROM "test_version" WHERE "id" = NEW."test_version_id";
            IF v."test_id" <> NEW."test_id" OR (v."company_id" IS NOT NULL AND v."company_id" <> used_by) THEN
              RAISE EXCEPTION 'order_test %: the version is not one of this test and company', NEW."id" USING ERRCODE = '23514';
            END IF;
          END IF;
        ELSIF TG_TABLE_NAME = 'practice_panel_item' THEN
          SELECT "company_id" INTO used_by FROM "practice" WHERE "id" = NEW."practice_id";
        ELSE
          used_by := NEW."company_id";
        END IF;
        IF owner IS NOT NULL AND owner IS DISTINCT FROM used_by THEN
          RAISE EXCEPTION '% %: the test belongs to another company', TG_TABLE_NAME, NEW."id" USING ERRCODE = '23514';
        END IF;
        RETURN NEW;
      END $$`);
    for (const table of [
      'order_test',
      'practice_panel_item',
      'company_test',
      'test_version',
    ])
      await queryRunner.query(
        `CREATE TRIGGER ${table}_company_check BEFORE INSERT OR UPDATE ON "${table}" FOR EACH ROW EXECUTE FUNCTION test_company_check()`,
      );

    // The catalog sync on start never changes a role that exists, so the owner gets the permission here.
    await queryRunner.query(
      `INSERT INTO "permission" ("key", "module", "label", "description", "applies_to")
       VALUES ('test:manage', 'Tests', 'Manage tests', 'Turn tests on or off, add the company''s own, and set their questions, limits, preparation and report wording.', 'company')
       ON CONFLICT ("key") DO NOTHING`,
    );
    await queryRunner.query(
      `INSERT INTO "role_permission" ("role_id", "permission_key")
       SELECT "id", 'test:manage' FROM "role" WHERE "key" = 'company_owner' AND "company_id" IS NULL
       ON CONFLICT DO NOTHING`,
    );
  }

  /** Refused by the unique code index if companies have added tests that share a code. */
  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DELETE FROM "role_permission" WHERE "permission_key" = 'test:manage'`,
    );
    await queryRunner.query(
      `DELETE FROM "permission" WHERE "key" = 'test:manage'`,
    );
    for (const table of [
      'order_test',
      'practice_panel_item',
      'company_test',
      'test_version',
    ])
      await queryRunner.query(
        `DROP TRIGGER ${table}_company_check ON "${table}"`,
      );
    await queryRunner.query(`DROP FUNCTION test_company_check()`);
    await queryRunner.query(
      `DROP TRIGGER question_set_locked ON "question_set"`,
    );
    await queryRunner.query(`DROP FUNCTION question_set_locked()`);
    await queryRunner.query(
      `DROP TRIGGER test_version_locked ON "test_version"`,
    );
    await queryRunner.query(`DROP FUNCTION test_version_locked()`);
    await queryRunner.query(
      `ALTER TABLE "question_set" DROP CONSTRAINT "FK_000c26a8b0f95f891bf265defd3"`,
    );
    await queryRunner.query(
      `ALTER TABLE "company_test" DROP CONSTRAINT "FK_dcbdf49952b359ccbed323c2d06"`,
    );
    await queryRunner.query(
      `ALTER TABLE "company_test" DROP CONSTRAINT "FK_fae9f5827e01833686dabc613d7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" DROP CONSTRAINT "FK_75e32e9804dd5dc955eb547ff12"`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" DROP CONSTRAINT "FK_19de1167a4b20f8ceaaae2063f7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "test_version" DROP CONSTRAINT "FK_2dbcdc3b1c3dffa4627075f1ffe"`,
    );
    await queryRunner.query(
      `ALTER TABLE "test" DROP CONSTRAINT "FK_8e45b4ac947e93644c88d1977a8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_revision" DROP CONSTRAINT "FK_fc66d226e936007d28dd50d99d9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_revision" DROP CONSTRAINT "FK_da50036fadd0f6dea7ac14c6f26"`,
    );
    await queryRunner.query(
      `ALTER TABLE "report_finding" DROP CONSTRAINT "FK_11ef4eff0cd17a9605ba6434190"`,
    );
    await queryRunner.query(
      `ALTER TABLE "report_finding" DROP CONSTRAINT "FK_d89b7402399ebe8664ad2d25b5b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP CONSTRAINT "FK_0dd5f83fdda723450b863c8dd74"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "CHK_patient_order_report_format"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_question_set_company"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_test_standard_code"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_test_company_code"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_order_test_version"`);
    await queryRunner.query(
      `ALTER TABLE "question_set" DROP COLUMN "company_id"`,
    );
    await queryRunner.query(`ALTER TABLE "test" DROP COLUMN "company_id"`);
    await queryRunner.query(`ALTER TABLE "company" DROP COLUMN "cst_section"`);
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP COLUMN "measured_values"`,
    );
    await queryRunner.query(`ALTER TABLE "order_test" DROP COLUMN "answers"`);
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP COLUMN "test_version_id"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP COLUMN "report_format"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP COLUMN "cst_section"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP COLUMN "history_form"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_company_test_test"`);
    await queryRunner.query(`DROP TABLE "company_test"`);
    await queryRunner.query(
      `DROP INDEX "public"."UQ_test_version_standard_no"`,
    );
    await queryRunner.query(`DROP INDEX "public"."UQ_test_version_company_no"`);
    await queryRunner.query(
      `DROP INDEX "public"."UQ_test_version_standard_draft"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_test_version_company_draft"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_test_version_test"`);
    await queryRunner.query(`DROP TABLE "test_version"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_result_revision_order"`);
    await queryRunner.query(`DROP TABLE "result_revision"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_report_finding_order_test"`,
    );
    await queryRunner.query(`DROP TABLE "report_finding"`);
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_4b6889c2fd66ecdd22d0eae882" ON "test"  ("code") `,
    );
  }
}
