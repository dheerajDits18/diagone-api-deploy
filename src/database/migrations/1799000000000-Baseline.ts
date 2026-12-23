import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * The whole schema in one migration (D8, 23 Dec 2026). It replaces the five earlier migrations;
 * staging is reset once when it is first deployed. Generated from the entities, then the triggers were added by
 * hand at the end of `up`. From here on, schema changes are new migrations as usual.
 */
export class Baseline1799000000000 implements MigrationInterface {
  name = 'Baseline1799000000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `CREATE TABLE "intake_item" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "channel" character varying(6) NOT NULL, "from_address" character varying(254) NOT NULL, "matched_practice_id" uuid, "received_at" TIMESTAMP WITH TIME ZONE NOT NULL, "pages" integer NOT NULL, "subject" character varying(300) NOT NULL, "tag" character varying(12) NOT NULL DEFAULT 'other', "status" character varying(20) NOT NULL DEFAULT 'new', "extracted" jsonb NOT NULL, "order_id" uuid, "deleted_reason" text, "original_key" character varying(300), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "CHK_intake_item_status" CHECK ("status" IN ('new', 'in_review', 'needs_information', 'converted', 'deleted')), CONSTRAINT "CHK_intake_item_tag" CHECK ("tag" IN ('referral', 'insurance', 'records', 'other')), CONSTRAINT "CHK_intake_item_channel" CHECK ("channel" IN ('fax', 'email')), CONSTRAINT "PK_d51891b41cd883f11f2b21259dd" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0f39010977cf5a6f0d1c68a39e" ON "intake_item"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d840c6e953f5c432f25e517d2c" ON "intake_item"  ("status", "received_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "invoice" ("id" uuid NOT NULL, "number" character varying(40) NOT NULL, "company_id" uuid NOT NULL, "practice_id" uuid NOT NULL, "period_start" date NOT NULL, "period_end" date NOT NULL, "issued_at" TIMESTAMP WITH TIME ZONE, "status" character varying(16) NOT NULL DEFAULT 'draft', "settled_note" text, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "CHK_invoice_status" CHECK ("status" IN ('draft', 'issued', 'settled_offline', 'void')), CONSTRAINT "PK_15d25c200d9bcd8a33f698daf18" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_60284980bc8b9c624459948f4a" ON "invoice"  ("number") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7718b2d8c649496f6ffd8e0399" ON "invoice"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8f90a77698894a927162d6393b" ON "invoice"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "invoice_line" ("id" uuid NOT NULL, "invoice_id" uuid NOT NULL, "line_no" integer NOT NULL, "order_id" uuid NOT NULL, "patient_label" character varying(60) NOT NULL, "test_id" uuid NOT NULL, "cpt" character varying(10) NOT NULL, "service_date" date NOT NULL, "amount" integer NOT NULL, CONSTRAINT "PK_112d67e85951a56ee5123e9c803" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_36e6eecdb00b171d90ff63f2d2" ON "invoice_line"  ("invoice_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ab7974a873c4c03cf160ee329c" ON "invoice_line"  ("order_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "audit_event" ("id" uuid NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL, "company_id" uuid, "actor_user_id" uuid, "actor_name" character varying(120) NOT NULL, "actor_role" character varying(60) NOT NULL, "category" character varying(16) NOT NULL, "action" character varying(120) NOT NULL, "entity_id" character varying(80), "detail" text NOT NULL, "sensitive" boolean NOT NULL DEFAULT false, "ip_address" character varying(64), "request_id" character varying(64), CONSTRAINT "CHK_audit_event_category" CHECK ("category" IN ('order', 'booking', 'insurance', 'testing', 'signature', 'report', 'phi_access', 'intake', 'billing', 'session', 'admin')), CONSTRAINT "PK_481efbe8b0a403efe3f47a6528f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_06d570d7d1b40fbc994b5955be" ON "audit_event"  ("at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_f2b87f89a4ba59e976c635a553" ON "audit_event"  ("entity_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_audit_event_company_at" ON "audit_event"  ("company_id", "at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_814d10105fbe59d8523288b94a" ON "audit_event"  ("category", "at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notification" ("id" uuid NOT NULL, "company_id" uuid, "audience" text array NOT NULL, "user_id" uuid, "title" character varying(200) NOT NULL, "body" text NOT NULL, "route" character varying(120), "order_id" uuid, "at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_705b6c7cdf9b2c2ff7ac7872cb7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5e0c4687cef0d3e1df30b90c65" ON "notification"  ("at") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_notification_company_at" ON "notification"  ("company_id", "at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "notification_read" ("notification_id" uuid NOT NULL, "user_id" uuid NOT NULL, "read_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_fbd2cd09eea11fef350670afcdf" PRIMARY KEY ("notification_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "task" ("id" uuid NOT NULL, "company_id" uuid, "audience" text array NOT NULL, "assignee_id" uuid, "title" character varying(200) NOT NULL, "order_id" uuid, "kind" character varying(40) NOT NULL DEFAULT 'general', "due" date NOT NULL, "done" boolean NOT NULL DEFAULT false, "completed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_fb213f79ee45060ba925ecd576e" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_task_company_done_due" ON "task"  ("company_id", "done", "due") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b4d7471b7a1fcee84e03c31522" ON "task"  ("done", "due") `,
    );
    await queryRunner.query(
      `CREATE TABLE "message_thread" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "subject" character varying(200) NOT NULL, "counterpart" character varying(160) NOT NULL, "counterpart_kind" character varying(10) NOT NULL, "order_id" uuid, "audience" text array NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_message_thread_counterpart_kind" CHECK ("counterpart_kind" IN ('practice', 'patient', 'team')), CONSTRAINT "PK_11cb07b9ecf8cb247c5e2dc86ab" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_db7f124c91a6d164f4bf38acc5" ON "message_thread"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "message" ("id" uuid NOT NULL, "thread_id" uuid NOT NULL, "from_name" character varying(120) NOT NULL, "from_user_id" uuid, "from_role" character varying(60), "body" text NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_ba01f0a3e0123651915008bc578" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_2125d93e3ee26a3d194004a405" ON "message"  ("thread_id", "at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "thread_read" ("thread_id" uuid NOT NULL, "user_id" uuid NOT NULL, "last_read_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "PK_ffe329770be84138063c6997892" PRIMARY KEY ("thread_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "course" ("id" uuid NOT NULL, "name" character varying(200) NOT NULL, "description" text NOT NULL, "content_file" character varying(255) NOT NULL, "cover" character varying(10) NOT NULL DEFAULT 'none', "audience" text array NOT NULL, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_course_cover" CHECK ("cover" IN ('lab', 'tablet', 'ear', 'balance', 'none')), CONSTRAINT "PK_bf95180dd756fd204fb01ce4916" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "course_progress" ("course_id" uuid NOT NULL, "user_id" uuid NOT NULL, "completed_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_578f66595af7b446be0f5464685" PRIMARY KEY ("course_id", "user_id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "slot_config" ("id" uuid NOT NULL, "location_id" uuid NOT NULL, "occurrence" character varying(10) NOT NULL, "start_date" date NOT NULL, "end_date" date NOT NULL, "windows" text array NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_slot_config_occurrence" CHECK ("occurrence" IN ('Weekly', 'Monthly', 'Daily')), CONSTRAINT "PK_42a353c183d11443954cf1afdfc" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_5ffa6263272600ddb1a82fa90f" ON "slot_config"  ("location_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "app_setting" ("key" character varying(80) NOT NULL, "value" jsonb NOT NULL, CONSTRAINT "PK_0d66bfb0d9f93124a4549d21af0" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "counter" ("key" character varying(80) NOT NULL, "value" integer NOT NULL, CONSTRAINT "PK_15b5e3de77ab708dc728dea6921" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "stored_file" ("key" character varying(300) NOT NULL, "data" bytea NOT NULL, "size_bytes" integer NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_eba350dfc8ac9ed18cc4d626c19" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "patient_order" ("id" uuid NOT NULL, "order_number" character varying(20) NOT NULL, "company_id" uuid NOT NULL, "source" character varying(10) NOT NULL, "status" character varying(24) NOT NULL DEFAULT 'draft', "practice_id" uuid NOT NULL, "practice_location_id" uuid NOT NULL, "referring_provider_id" uuid NOT NULL, "patient_id" uuid NOT NULL, "created_by" character varying(120) NOT NULL, "created_by_id" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "submitted_at" TIMESTAMP WITH TIME ZONE, "diagone_location_id" uuid NOT NULL, "diagnosis_codes" jsonb NOT NULL DEFAULT '[]', "clinical_note" text NOT NULL DEFAULT '', "technician_note" text NOT NULL DEFAULT '', "insurance_payment_type" character varying(10) NOT NULL DEFAULT 'insurance', "patient_call_confirmed" boolean NOT NULL DEFAULT false, "intake_item_id" uuid, "insurance_provider" character varying(160), "test_code" character varying(40), "medical_history_draft" jsonb, "results_submitted_at" TIMESTAMP WITH TIME ZONE, "results_submitted_by" character varying(120), "results_submitted_by_id" uuid, "results_medical_history" jsonb, "report_due_date" date, "invoice_id" uuid, "cancel_reason" text, "missing_info" text, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_patient_order_company_number" UNIQUE ("company_id", "order_number"), CONSTRAINT "CHK_patient_order_payment_type" CHECK ("insurance_payment_type" IN ('insurance', 'self_pay')), CONSTRAINT "CHK_patient_order_source" CHECK ("source" IN ('portal', 'fax', 'email')), CONSTRAINT "CHK_patient_order_status" CHECK ("status" IN ('draft', 'received', 'needs_information', 'new', 'insurance_verified', 'scheduled', 'no_show', 'test_in_progress', 'test_performed', 'pending_result', 'report_in_progress', 'result_finalized', 'delivered', 'delivery_failed', 'closed', 'cancelled')), CONSTRAINT "PK_33493e4a8fb54d4c501e83bca00" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_patient_order_company" ON "patient_order"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_49da35cf4b53e286c170d4f85a" ON "patient_order"  ("status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_518304ae08b715b7178cb38f39" ON "patient_order"  ("practice_location_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9ed4cb880205da581bdf1f9114" ON "patient_order"  ("referring_provider_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e561b474de6d9c38d12e49363a" ON "patient_order"  ("patient_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_9e13e1112aa3cace0b8f234837" ON "patient_order"  ("diagone_location_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_patient_order_company_status" ON "patient_order"  ("company_id", "status") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_58097d870e19b7a695bd19ffa3" ON "patient_order"  ("practice_id", "status") `,
    );
    await queryRunner.query(
      `CREATE TABLE "order_test" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "test_id" uuid NOT NULL, "position" integer NOT NULL DEFAULT '0', "status" character varying(10) NOT NULL DEFAULT 'pending', "notes" text NOT NULL DEFAULT '', "prior_auth_required" boolean NOT NULL DEFAULT false, "prior_auth_note" text NOT NULL DEFAULT 'Not required', "insurance_result" character varying(10) NOT NULL DEFAULT 'checking', "amount_owed" integer NOT NULL DEFAULT '0', "verified_by" character varying(120), "verified_by_id" uuid, "verified_at" TIMESTAMP WITH TIME ZONE, "decline_reason" character varying(200), "decline_explanation" text, "resolved_at" TIMESTAMP WITH TIME ZONE, CONSTRAINT "CHK_order_test_insurance_result" CHECK ("insurance_result" IN ('checking', 'covered', 'self_pay', 'denied')), CONSTRAINT "CHK_order_test_status" CHECK ("status" IN ('pending', 'performed', 'declined', 'skipped')), CONSTRAINT "PK_13a9dfbe2fbe84cb8013a682b57" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_95315bfc249dcca82ee9ace7d2" ON "order_test"  ("order_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_7760de5c45eb332dacd08ea466" ON "order_test"  ("test_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "appointment" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "date" date NOT NULL, "window_id" character varying(4) NOT NULL, "technician_id" uuid, "status" character varying(12) NOT NULL DEFAULT 'requested', "started_at" TIMESTAMP WITH TIME ZONE, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "REL_373dcccc651838ba02147cc3ef" UNIQUE ("order_id"), CONSTRAINT "CHK_appointment_status" CHECK ("status" IN ('requested', 'scheduled', 'in_progress', 'completed', 'no_show', 'cancelled')), CONSTRAINT "PK_e8be1a53027415e709ce8a2db74" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_appointment_technician_slot" ON "appointment"  ("technician_id", "date", "window_id") WHERE "technician_id" IS NOT NULL AND "status" IN ('scheduled', 'in_progress', 'completed')`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_fccfdfe254717f53b0b640f0b8" ON "appointment"  ("technician_id", "date") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e86659bb10b60bdcc48acff090" ON "appointment"  ("date", "window_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "booking_hold" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'active', "placed_at" TIMESTAMP WITH TIME ZONE NOT NULL, "verify_by" TIMESTAMP WITH TIME ZONE NOT NULL, "decision_deadline" TIMESTAMP WITH TIME ZONE NOT NULL, "release_at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "REL_5a4f647057d510b4208d14015c" UNIQUE ("order_id"), CONSTRAINT "CHK_booking_hold_status" CHECK ("status" IN ('active', 'confirmed', 'released', 'expired')), CONSTRAINT "PK_96afc290b7ccd70c649cff8d6d9" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_ccca2f88668b199ce56812fbcb" ON "booking_hold"  ("status", "release_at") `,
    );
    await queryRunner.query(
      `CREATE TABLE "appointment_history" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "date" date NOT NULL, "window_id" character varying(4) NOT NULL, "location_id" uuid NOT NULL, "assigned_tests" integer NOT NULL, "scheduled_on" date NOT NULL, "status" character varying(12) NOT NULL, "edited_at" TIMESTAMP WITH TIME ZONE NOT NULL, "editor" character varying(120) NOT NULL, "editor_id" uuid, CONSTRAINT "CHK_appointment_history_status" CHECK ("status" IN ('new', 'confirmed', 'rescheduled', 'done', 'cancelled', 'no_show')), CONSTRAINT "PK_e2580899aa87ff1935c8d793181" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a5c3123bec239998cb9c00e7d4" ON "appointment_history"  ("order_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "order_note" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "kind" character varying(12) NOT NULL, "author" character varying(120) NOT NULL, "author_id" uuid, "text" text NOT NULL, "at" TIMESTAMP WITH TIME ZONE NOT NULL, CONSTRAINT "CHK_order_note_kind" CHECK ("kind" IN ('operation', 'technician')), CONSTRAINT "PK_6fc750145695265f2f484ac7c9f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_a3d178be9f902d0c7cd52dbc11" ON "order_note"  ("order_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "order_document" ("id" uuid NOT NULL, "order_id" uuid, "practice_id" uuid, "kind" character varying(24) NOT NULL, "file_name" character varying(255) NOT NULL, "size_kb" integer NOT NULL, "storage_key" character varying(300), "sha256" character varying(64), "uploaded_at" TIMESTAMP WITH TIME ZONE NOT NULL, "uploaded_by" character varying(120) NOT NULL, "uploaded_by_id" uuid, "locked" boolean NOT NULL DEFAULT false, "version" integer, CONSTRAINT "CHK_order_document_kind" CHECK ("kind" IN ('demographics', 'insurance_card', 'hearing_test', 'office_notes', 'referral', 'testing_information', 'declination_report', 'superbill', 'final_report')), CONSTRAINT "PK_1bbaf97b70f821e3ca4c8a87ed5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_1e0aefb49443bf24c6804e3be0" ON "order_document"  ("order_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0198913b225f6e034fb650ffea" ON "order_document"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "result_file" ("id" uuid NOT NULL, "order_test_id" uuid NOT NULL, "file_name" character varying(255) NOT NULL, "size_kb" integer NOT NULL, "content_type" character varying(80) NOT NULL DEFAULT 'application/pdf', "storage_key" character varying(300), "sha256" character varying(64), "uploaded_at" TIMESTAMP WITH TIME ZONE NOT NULL, "uploaded_by" character varying(120) NOT NULL, "uploaded_by_id" uuid, CONSTRAINT "PK_2bb5307d517dfd34ba275a36f1d" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c5c0183d9a9902fa6613b2a2ab" ON "result_file"  ("order_test_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "signature" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "order_test_id" uuid, "purpose" character varying(24) NOT NULL, "signer_name" character varying(120) NOT NULL, "signer_role" character varying(12) NOT NULL, "image" text, "signed_at" TIMESTAMP WITH TIME ZONE NOT NULL, "device" character varying(160) NOT NULL, "content_hash" character varying(100) NOT NULL, "captured_by_id" uuid, "ip_address" character varying(64), "locked" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_signature_signer_role" CHECK ("signer_role" IN ('patient', 'technician', 'doctor')), CONSTRAINT "CHK_signature_purpose" CHECK ("purpose" IN ('medical_history', 'testing_information', 'declination', 'final_report')), CONSTRAINT "PK_8e62734171afc1d7c9570be27fb" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_b6ff040f02806f268f6e770dff" ON "signature"  ("order_test_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_c7b963b98209b652ddc510f69b" ON "signature"  ("order_id", "purpose") `,
    );
    await queryRunner.query(
      `CREATE TABLE "report" ("id" uuid NOT NULL, "order_id" uuid NOT NULL, "report_version" integer NOT NULL DEFAULT '1', "form" jsonb NOT NULL, "attested" boolean NOT NULL DEFAULT false, "saved_at" TIMESTAMP WITH TIME ZONE, "finalized_at" TIMESTAMP WITH TIME ZONE, "finalized_by" character varying(120), "finalized_by_id" uuid, "signature_id" uuid, "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "REL_0eaabb5b08eea246b913c73eeb" UNIQUE ("order_id"), CONSTRAINT "PK_99e4d0bea58cba73c57f935a546" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "delivery_attempt" ("id" uuid NOT NULL, "report_id" uuid NOT NULL, "channel" character varying(6) NOT NULL, "destination" character varying(254) NOT NULL, "status" character varying(10) NOT NULL DEFAULT 'queued', "attempt_no" integer NOT NULL DEFAULT '1', "attempted_at" TIMESTAMP WITH TIME ZONE NOT NULL, "error" text, CONSTRAINT "CHK_delivery_attempt_status" CHECK ("status" IN ('queued', 'sent', 'delivered', 'failed')), CONSTRAINT "CHK_delivery_attempt_channel" CHECK ("channel" IN ('email', 'fax')), CONSTRAINT "PK_a43b0e18756fc86d042eeef093b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_182115858fb777117835ce65b1" ON "delivery_attempt"  ("report_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "diagone_location" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "address_line1" character varying(200) NOT NULL, "city" character varying(80) NOT NULL, "state" character(2) NOT NULL, "postal_code" character varying(10) NOT NULL, "region" character varying(60) NOT NULL DEFAULT '', "time_zone" character varying(60) NOT NULL DEFAULT 'America/Chicago', "lat" double precision NOT NULL, "lng" double precision NOT NULL, "phone" character varying(40) NOT NULL, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_diagone_location_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "PK_d6fbecb9221d9a57093b45aefb3" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_diagone_location_company" ON "diagone_location"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "practice" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "name" character varying(160) NOT NULL, "specialty" character varying(120) NOT NULL, "phone" character varying(40) NOT NULL, "fax" character varying(40) NOT NULL, "report_email" character varying(254) NOT NULL, "website" character varying(200), "ptan" character varying(20), "tax_id" character varying(20), "billing_address" jsonb, "color" character varying(9) NOT NULL DEFAULT '#2563eb', "transaction_id" character varying(60), "status" character varying(12) NOT NULL DEFAULT 'onboarding', "billing_type" character varying(12) NOT NULL DEFAULT 'by_test', "requires_two_factor" boolean NOT NULL DEFAULT false, "working_hours" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "deleted_at" TIMESTAMP WITH TIME ZONE, "version" integer NOT NULL, CONSTRAINT "UQ_practice_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "CHK_practice_billing_type" CHECK ("billing_type" IN ('by_test', 'by_patient')), CONSTRAINT "CHK_practice_status" CHECK ("status" IN ('onboarding', 'active', 'inactive')), CONSTRAINT "PK_4d094a10eae690da34cc5b8ea32" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_practice_company" ON "practice"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "practice_location" ("id" uuid NOT NULL, "practice_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "address_line1" character varying(200) NOT NULL, "city" character varying(80) NOT NULL, "state" character(2) NOT NULL, "postal_code" character varying(10) NOT NULL, "lat" double precision NOT NULL, "lng" double precision NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_d2f7344ed8488de43f86778ea60" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8283357a573d4be137ea620862" ON "practice_location"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "practice_contact" ("id" uuid NOT NULL, "practice_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "email" character varying(254) NOT NULL, "phone" character varying(40) NOT NULL, "location_id" uuid NOT NULL, "role" character varying(20) NOT NULL, "title" character varying(120) NOT NULL DEFAULT '', "status" character varying(10) NOT NULL DEFAULT 'active', "notify" jsonb NOT NULL, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_practice_contact_status" CHECK ("status" IN ('active', 'inactive')), CONSTRAINT "CHK_practice_contact_role" CHECK ("role" IN ('Practice Admin', 'Practice Staff')), CONSTRAINT "PK_5cdd008baa4701f2dd94c758a87" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_0982aecdeda0fb96afba4efb90" ON "practice_contact"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "practice_panel_item" ("id" uuid NOT NULL, "practice_id" uuid NOT NULL, "test_id" uuid NOT NULL, "price" integer NOT NULL, "in_panel" boolean NOT NULL DEFAULT true, "default_selected" boolean NOT NULL DEFAULT false, CONSTRAINT "UQ_aad40eaa1f40e417aa428a82127" UNIQUE ("practice_id", "test_id"), CONSTRAINT "PK_454690ce4b9cdb117c3bfc0409b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_d985fb634454d972d8b14c7fbc" ON "practice_panel_item"  ("test_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "bundle_rule" ("id" uuid NOT NULL, "practice_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "when_cpts" text array NOT NULL, "bill_as_cpt" character varying(10) NOT NULL, "price" integer NOT NULL, "is_active" boolean NOT NULL DEFAULT true, CONSTRAINT "PK_9cac9bd72c908163c11cfc344d0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_542db925a2b70cf798a3da8f58" ON "bundle_rule"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "caller_id" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "fax_number" character varying(40) NOT NULL, "practice_id" uuid NOT NULL, "assigned_by" character varying(40), "assigned_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "UQ_caller_id_company_fax" UNIQUE ("company_id", "fax_number"), CONSTRAINT "PK_df2f7fa7708bfb716623411d04f" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e841f561cfe7edb763d5730e43" ON "caller_id"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "provider" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "practice_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "npi" character(10) NOT NULL, "title" character varying(120) NOT NULL, "email" character varying(254), "phone" character varying(40), "provider_type" character varying(60), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_provider_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "PK_6ab2f66d8987bf1bfdd6136a2d5" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_provider_company" ON "provider"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_355bb7c1824a764edae2b0df42" ON "provider"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "technician" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "name" character varying(120) NOT NULL, "location_id" uuid NOT NULL, "skills" uuid array NOT NULL DEFAULT '{}', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_technician_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "PK_465640daf2153d02a5114c86e95" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_technician_company" ON "technician"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_35669cc3424b4197df975b13bd" ON "technician"  ("location_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "date_override" ("id" uuid NOT NULL, "technician_id" uuid NOT NULL, "date" date NOT NULL, "reason" character varying(200) NOT NULL, CONSTRAINT "UQ_b036863fe4accb13e0224a61d99" UNIQUE ("technician_id", "date"), CONSTRAINT "PK_e0ee132f47c28ff87dc90324c40" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "company" ("id" uuid NOT NULL, "name" character varying(160) NOT NULL, "name_key" character varying(160) NOT NULL, "status" character varying(12) NOT NULL DEFAULT 'active', "created_by" uuid, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "CHK_company_status" CHECK ("status" IN ('active', 'suspended')), CONSTRAINT "PK_056f7854a7afdba7cbd6d45fc20" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_company_name_key" ON "company"  ("name_key") `,
    );
    await queryRunner.query(
      `CREATE TABLE "permission" ("key" character varying(80) NOT NULL, "module" character varying(60) NOT NULL, "label" character varying(120) NOT NULL, "description" text NOT NULL DEFAULT '', "applies_to" character varying(10) NOT NULL DEFAULT 'company', "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_permission_applies_to" CHECK ("applies_to" IN ('platform', 'company', 'both')), CONSTRAINT "PK_20ff45fefbd3a7c04d2572c3bbd" PRIMARY KEY ("key"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "role" ("id" uuid NOT NULL, "company_id" uuid, "key" character varying(60) NOT NULL, "label" character varying(120) NOT NULL, "short_label" character varying(60) NOT NULL, "description" text NOT NULL DEFAULT '', "home" character varying(60) NOT NULL DEFAULT 'dashboard', "scope" character varying(20) NOT NULL DEFAULT 'practice', "kind" character varying(10) NOT NULL DEFAULT 'operator', "built_in" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "CHK_role_kind" CHECK ("kind" IN ('platform', 'operator', 'practice')), CONSTRAINT "CHK_role_scope" CHECK ("scope" IN ('practice', 'assigned', 'location', 'all')), CONSTRAINT "PK_b36bcfe02fc8de3c57a8b2391c2" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_role_template_key" ON "role"  ("key") WHERE "company_id" IS NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_role_company_key" ON "role"  ("company_id", "key") WHERE "company_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "role_permission" ("role_id" uuid NOT NULL, "permission_key" character varying(80) NOT NULL, CONSTRAINT "PK_edac9957fff81abe27b38bd6914" PRIMARY KEY ("role_id", "permission_key"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "app_user" ("id" uuid NOT NULL, "email" character varying(254) NOT NULL, "company_id" uuid, "password_hash" character varying(200) NOT NULL, "first_name" character varying(80) NOT NULL, "last_name" character varying(80) NOT NULL, "phone" character varying(40) NOT NULL DEFAULT '', "office_phone" character varying(40) NOT NULL DEFAULT '', "office_ext" character varying(10) NOT NULL DEFAULT '', "role_id" uuid NOT NULL, "title" character varying(120) NOT NULL DEFAULT '', "state" character varying(40) NOT NULL DEFAULT '', "city" character varying(80) NOT NULL DEFAULT '', "status" character varying(10) NOT NULL DEFAULT 'active', "practice_id" uuid, "referring_provider_id" uuid, "technician_id" uuid, "mfa_required" boolean NOT NULL DEFAULT false, "failed_login_count" integer NOT NULL DEFAULT '0', "locked_until" TIMESTAMP WITH TIME ZONE, "last_login_at" TIMESTAMP WITH TIME ZONE, "password_changed_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_app_user_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "CHK_app_user_status" CHECK ("status" IN ('active', 'inactive')), CONSTRAINT "PK_22a5c4a3d9b2fb8e4e73fc4ada1" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_3fa909d0e37c531ebc23770339" ON "app_user"  ("email") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_app_user_company" ON "app_user"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_00b3d05ef2cf349712d4bd2513" ON "app_user"  ("role_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_8abbb1f8300c7c36cc389273a1" ON "app_user"  ("practice_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_2be8e6c3f2a95cc90d53ffc84a" ON "app_user"  ("referring_provider_id") WHERE "referring_provider_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_0e419797b45483e1fc73eda9ed" ON "app_user"  ("technician_id") WHERE "technician_id" IS NOT NULL`,
    );
    await queryRunner.query(
      `CREATE TABLE "user_location" ("user_id" uuid NOT NULL, "location_id" uuid NOT NULL, "company_id" uuid NOT NULL, "is_primary" boolean NOT NULL DEFAULT false, CONSTRAINT "PK_23e0285bff754c09b132abdc87d" PRIMARY KEY ("user_id", "location_id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_e7b8365faed83c93b4376bc362" ON "user_location"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "UQ_user_location_primary" ON "user_location"  ("user_id") WHERE "is_primary"`,
    );
    await queryRunner.query(
      `CREATE TABLE "refresh_token" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "family_id" uuid NOT NULL, "token_hash" character varying(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "revoked_at" TIMESTAMP WITH TIME ZONE, "replaced_by" uuid, "user_agent" character varying(300), "ip" character varying(64), "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_b575dd3c21fb0831013c909e7fe" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6bbe63d2fe75e7f0ba1710351d" ON "refresh_token"  ("user_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_eb31f2a7917404a46e17f539f1" ON "refresh_token"  ("family_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_f0812282fad2e352cdaf83ef0a" ON "refresh_token"  ("token_hash") `,
    );
    await queryRunner.query(
      `CREATE TABLE "auth_token" ("id" uuid NOT NULL, "user_id" uuid NOT NULL, "purpose" character varying(10) NOT NULL, "token_hash" character varying(64) NOT NULL, "expires_at" TIMESTAMP WITH TIME ZONE NOT NULL, "used_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_auth_token_purpose" CHECK ("purpose" IN ('invite', 'reset')), CONSTRAINT "PK_4572ff5d1264c4a523f01aa86a0" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_26b580c89e141c75426f44317b" ON "auth_token"  ("user_id") `,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_bf636362c6d210728e4539630b" ON "auth_token"  ("token_hash") `,
    );
    await queryRunner.query(
      `CREATE TABLE "test" ("id" uuid NOT NULL, "code" character varying(20) NOT NULL, "name" character varying(160) NOT NULL, "cpt" character varying(10) NOT NULL, "description" text NOT NULL, "testing_prompt" text NOT NULL, "is_active" boolean NOT NULL DEFAULT true, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_5417af0062cf987495b611b59c7" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE UNIQUE INDEX "IDX_4b6889c2fd66ecdd22d0eae882" ON "test"  ("code") `,
    );
    await queryRunner.query(
      `CREATE TABLE "question_set" ("id" uuid NOT NULL, "name" character varying(160) NOT NULL, "version" integer NOT NULL, "scope" character varying(20) NOT NULL, "test_id" uuid, "questions" jsonb NOT NULL, "published_at" TIMESTAMP WITH TIME ZONE, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "CHK_question_set_scope" CHECK ("scope" IN ('medical_history', 'test')), CONSTRAINT "PK_384a616ea05ec06da55c844430b" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_6c6fc99ddf18f785c3e045dea2" ON "question_set"  ("test_id") `,
    );
    await queryRunner.query(
      `CREATE TABLE "icd10_code" ("code" character varying(10) NOT NULL, "description" character varying(300) NOT NULL, "custom" boolean NOT NULL DEFAULT false, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), CONSTRAINT "PK_4635af7c61f0b0aae8277e7f7f3" PRIMARY KEY ("code"))`,
    );
    await queryRunner.query(
      `CREATE TABLE "patient" ("id" uuid NOT NULL, "company_id" uuid NOT NULL, "practice_id" uuid NOT NULL, "mrn" character varying(40) NOT NULL, "first_name" character varying(80) NOT NULL, "last_name" character varying(80) NOT NULL, "dob" date NOT NULL, "sex" character varying(1) NOT NULL, "phone" character varying(40) NOT NULL, "email" character varying(254) NOT NULL, "language" character varying(40) NOT NULL, "address" jsonb NOT NULL, "insurance" jsonb, "created_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "updated_at" TIMESTAMP WITH TIME ZONE NOT NULL DEFAULT now(), "version" integer NOT NULL, CONSTRAINT "UQ_patient_id_company" UNIQUE ("id", "company_id"), CONSTRAINT "UQ_patient_company_mrn" UNIQUE ("company_id", "mrn"), CONSTRAINT "CHK_patient_sex" CHECK ("sex" IN ('F', 'M', 'X')), CONSTRAINT "PK_8dfa510bb29ad31ab2139fbfb99" PRIMARY KEY ("id"))`,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_patient_company" ON "patient"  ("company_id") `,
    );
    await queryRunner.query(
      `CREATE INDEX "IDX_3bff2a53da914c086f2800cf76" ON "patient"  ("practice_id", "last_name") `,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" ADD CONSTRAINT "FK_0f39010977cf5a6f0d1c68a39e8" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" ADD CONSTRAINT "FK_0ff0f3f55324e7e15a2ed731eae" FOREIGN KEY ("matched_practice_id") REFERENCES "practice"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" ADD CONSTRAINT "FK_0087bc1531c31ea7492d7beab67" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice" ADD CONSTRAINT "FK_7718b2d8c649496f6ffd8e0399d" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice" ADD CONSTRAINT "FK_b404741b38d6f43362c163db232" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" ADD CONSTRAINT "FK_36e6eecdb00b171d90ff63f2d20" FOREIGN KEY ("invoice_id") REFERENCES "invoice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" ADD CONSTRAINT "FK_ab7974a873c4c03cf160ee329c7" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" ADD CONSTRAINT "FK_aed975c29424957255707091529" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" ADD CONSTRAINT "FK_519997b6af92b3a98a52d03d3d6" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" ADD CONSTRAINT "FK_928b7aa1754e08e1ed7052cb9d8" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" ADD CONSTRAINT "FK_3ea5cd8a1de9cbf90c86dd0582c" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_read" ADD CONSTRAINT "FK_d5df1cea370b4e7a986b554a68d" FOREIGN KEY ("notification_id") REFERENCES "notification"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_read" ADD CONSTRAINT "FK_c598311479c986a3a6770b0241e" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" ADD CONSTRAINT "FK_f4ca8c2241f11acbba5ad18f718" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" ADD CONSTRAINT "FK_75114a0b55080c15694f3d40ec9" FOREIGN KEY ("assignee_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" ADD CONSTRAINT "FK_15e973a09676013165565bc6243" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "message_thread" ADD CONSTRAINT "FK_db7f124c91a6d164f4bf38acc51" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "message_thread" ADD CONSTRAINT "FK_82c115ceb2882340ce7a3a8fe17" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "message" ADD CONSTRAINT "FK_11cb07b9ecf8cb247c5e2dc86ab" FOREIGN KEY ("thread_id") REFERENCES "message_thread"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "message" ADD CONSTRAINT "FK_cfe4abe2433969cf662d151e9d5" FOREIGN KEY ("from_user_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "thread_read" ADD CONSTRAINT "FK_bba860343df4b2e9f99c5acfe63" FOREIGN KEY ("thread_id") REFERENCES "message_thread"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "thread_read" ADD CONSTRAINT "FK_ab9e3499ca0625dd44714cd5fff" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "course_progress" ADD CONSTRAINT "FK_468b14b39d8428b77d8630bd5cc" FOREIGN KEY ("course_id") REFERENCES "course"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "course_progress" ADD CONSTRAINT "FK_85392161b4c16580b3a7d937d94" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "slot_config" ADD CONSTRAINT "FK_5ffa6263272600ddb1a82fa90fe" FOREIGN KEY ("location_id") REFERENCES "diagone_location"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_a26ed6961667593602558901d03" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_98c27e2a8175198e96a7454ae78" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_518304ae08b715b7178cb38f397" FOREIGN KEY ("practice_location_id") REFERENCES "practice_location"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_71a52ade08625a01ff31169cd74" FOREIGN KEY ("referring_provider_id", "company_id") REFERENCES "provider"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_df5f546d6c3fa889e6ea8b04448" FOREIGN KEY ("patient_id", "company_id") REFERENCES "patient"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_968f466d187ccf6a4c31e35407b" FOREIGN KEY ("created_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_9f05552eb92fd06822a15d76ee6" FOREIGN KEY ("diagone_location_id", "company_id") REFERENCES "diagone_location"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_2a652f8cfc86c9b0c50a92153d9" FOREIGN KEY ("intake_item_id") REFERENCES "intake_item"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_31240aa942dfc2a4f950a66775f" FOREIGN KEY ("results_submitted_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" ADD CONSTRAINT "FK_6b88b4e9b00604c10fa66188e89" FOREIGN KEY ("invoice_id") REFERENCES "invoice"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD CONSTRAINT "FK_95315bfc249dcca82ee9ace7d2c" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD CONSTRAINT "FK_7760de5c45eb332dacd08ea4662" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" ADD CONSTRAINT "FK_5dcbdc65191100f723f844d6f8b" FOREIGN KEY ("verified_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment" ADD CONSTRAINT "FK_373dcccc651838ba02147cc3ef9" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment" ADD CONSTRAINT "FK_b8d4c4841ddd7f6c2bda95b042c" FOREIGN KEY ("technician_id") REFERENCES "technician"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_hold" ADD CONSTRAINT "FK_5a4f647057d510b4208d14015ce" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" ADD CONSTRAINT "FK_a5c3123bec239998cb9c00e7d45" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" ADD CONSTRAINT "FK_d169c029a5c5c4ff9ca244516d5" FOREIGN KEY ("location_id") REFERENCES "diagone_location"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" ADD CONSTRAINT "FK_0841789ba6d90f22bce91445d80" FOREIGN KEY ("editor_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_note" ADD CONSTRAINT "FK_a3d178be9f902d0c7cd52dbc11e" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_note" ADD CONSTRAINT "FK_08131716f81e6be07ee35197e77" FOREIGN KEY ("author_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" ADD CONSTRAINT "FK_1e0aefb49443bf24c6804e3be08" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" ADD CONSTRAINT "FK_0198913b225f6e034fb650ffeaa" FOREIGN KEY ("practice_id") REFERENCES "practice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" ADD CONSTRAINT "FK_e86db643a9a665c71e391e05d68" FOREIGN KEY ("uploaded_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_file" ADD CONSTRAINT "FK_c5c0183d9a9902fa6613b2a2ab2" FOREIGN KEY ("order_test_id") REFERENCES "order_test"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_file" ADD CONSTRAINT "FK_73d011dbd608afbd882d0f1f63a" FOREIGN KEY ("uploaded_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" ADD CONSTRAINT "FK_1f5706dfeca35da077abbc67fa9" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" ADD CONSTRAINT "FK_b6ff040f02806f268f6e770dff5" FOREIGN KEY ("order_test_id") REFERENCES "order_test"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" ADD CONSTRAINT "FK_545efede01cd4e812c6e126ba66" FOREIGN KEY ("captured_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" ADD CONSTRAINT "FK_0eaabb5b08eea246b913c73eeb1" FOREIGN KEY ("order_id") REFERENCES "patient_order"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" ADD CONSTRAINT "FK_8b17679596dc57c4cc4491f19ba" FOREIGN KEY ("finalized_by_id") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" ADD CONSTRAINT "FK_819f22705cd05029debeb742f18" FOREIGN KEY ("signature_id") REFERENCES "signature"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "delivery_attempt" ADD CONSTRAINT "FK_182115858fb777117835ce65b15" FOREIGN KEY ("report_id") REFERENCES "report"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "diagone_location" ADD CONSTRAINT "FK_d6a1fa2a321c915b1830b4a9267" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice" ADD CONSTRAINT "FK_2fb73b9c3be6e86c3cc2db4a8e2" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_location" ADD CONSTRAINT "FK_8283357a573d4be137ea6208625" FOREIGN KEY ("practice_id") REFERENCES "practice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_contact" ADD CONSTRAINT "FK_0982aecdeda0fb96afba4efb909" FOREIGN KEY ("practice_id") REFERENCES "practice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_contact" ADD CONSTRAINT "FK_1fca1273916a220f53d656317bf" FOREIGN KEY ("location_id") REFERENCES "practice_location"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_panel_item" ADD CONSTRAINT "FK_e4ce8ae2b8b9d4263e1b32bf31a" FOREIGN KEY ("practice_id") REFERENCES "practice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_panel_item" ADD CONSTRAINT "FK_d985fb634454d972d8b14c7fbc7" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "bundle_rule" ADD CONSTRAINT "FK_542db925a2b70cf798a3da8f588" FOREIGN KEY ("practice_id") REFERENCES "practice"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "caller_id" ADD CONSTRAINT "FK_163ff57f7964cd27ea3eea52c26" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "caller_id" ADD CONSTRAINT "FK_2a1b17c50d805ee0c51eff014f5" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider" ADD CONSTRAINT "FK_55278da99e4170c541b9b73c0c7" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider" ADD CONSTRAINT "FK_6d3436450692ae59acf7260f1f2" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "technician" ADD CONSTRAINT "FK_6b413b855c0166641341cd6f561" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "technician" ADD CONSTRAINT "FK_6064b997144082d6f12d77a9898" FOREIGN KEY ("location_id", "company_id") REFERENCES "diagone_location"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "date_override" ADD CONSTRAINT "FK_64176301688e5774ca4b18b8f8a" FOREIGN KEY ("technician_id") REFERENCES "technician"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "company" ADD CONSTRAINT "FK_02d6084f6eb9912c0d8a35f9d0d" FOREIGN KEY ("created_by") REFERENCES "app_user"("id") ON DELETE SET NULL ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "role" ADD CONSTRAINT "FK_6c1faaaceb897cf61c5c91dcebf" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "role_permission" ADD CONSTRAINT "FK_3d0a7155eafd75ddba5a7013368" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "role_permission" ADD CONSTRAINT "FK_496ecc00482070e74d45b860e7a" FOREIGN KEY ("permission_key") REFERENCES "permission"("key") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "FK_6d01279351be48cf10107b178dc" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "FK_00b3d05ef2cf349712d4bd2513f" FOREIGN KEY ("role_id") REFERENCES "role"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "FK_8450b6135b6d321d5d2a1e399c0" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "FK_52d6f1249d9e64d66d5d17fc329" FOREIGN KEY ("referring_provider_id", "company_id") REFERENCES "provider"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" ADD CONSTRAINT "FK_99f5913bdcf587affb7f539c574" FOREIGN KEY ("technician_id", "company_id") REFERENCES "technician"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_location" ADD CONSTRAINT "FK_bc72a3c0f07892d543bc14560ff" FOREIGN KEY ("user_id", "company_id") REFERENCES "app_user"("id","company_id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_location" ADD CONSTRAINT "FK_259e773ab330b496d0bdbada9c2" FOREIGN KEY ("location_id", "company_id") REFERENCES "diagone_location"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_token" ADD CONSTRAINT "FK_6bbe63d2fe75e7f0ba1710351d4" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "auth_token" ADD CONSTRAINT "FK_26b580c89e141c75426f44317bc" FOREIGN KEY ("user_id") REFERENCES "app_user"("id") ON DELETE CASCADE ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "question_set" ADD CONSTRAINT "FK_6c6fc99ddf18f785c3e045dea2d" FOREIGN KEY ("test_id") REFERENCES "test"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient" ADD CONSTRAINT "FK_7103e507f8b5c7acfdf409e3087" FOREIGN KEY ("company_id") REFERENCES "company"("id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient" ADD CONSTRAINT "FK_dfb853bbbd4daae159cab7c74e5" FOREIGN KEY ("practice_id", "company_id") REFERENCES "practice"("id","company_id") ON DELETE RESTRICT ON UPDATE NO ACTION`,
    );
    // ---- Written by hand: not expressible in the entities. ----

    // audit_event is append-only.
    await queryRunner.query(
      `CREATE OR REPLACE FUNCTION audit_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'audit_event is append-only'; END $$`,
    );
    await queryRunner.query(
      `CREATE TRIGGER audit_event_no_update BEFORE UPDATE OR DELETE ON "audit_event" FOR EACH ROW EXECUTE FUNCTION audit_event_immutable()`,
    );

    // A platform user has no company; a company user holds a built-in role or one of their own company's roles.
    await queryRunner.query(`
          CREATE OR REPLACE FUNCTION app_user_role_check() RETURNS trigger LANGUAGE plpgsql AS $$
          DECLARE r record;
          BEGIN
            SELECT "kind", "company_id" INTO r FROM "role" WHERE "id" = NEW."role_id";
            IF (r."kind" = 'platform') <> (NEW."company_id" IS NULL) THEN
              RAISE EXCEPTION 'app_user %: a platform role needs no company, and any other role needs one', NEW."id" USING ERRCODE = '23514';
            END IF;
            IF r."company_id" IS NOT NULL AND r."company_id" IS DISTINCT FROM NEW."company_id" THEN
              RAISE EXCEPTION 'app_user %: the role belongs to another company', NEW."id" USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
          END $$`);
    await queryRunner.query(
      `CREATE TRIGGER app_user_role_check BEFORE INSERT OR UPDATE OF "role_id", "company_id" ON "app_user" FOR EACH ROW EXECUTE FUNCTION app_user_role_check()`,
    );

    // A permission goes only to the role kinds it applies to.
    await queryRunner.query(`
          CREATE OR REPLACE FUNCTION role_permission_kind_check() RETURNS trigger LANGUAGE plpgsql AS $$
          DECLARE k text; a text;
          BEGIN
            SELECT r."kind", p."applies_to" INTO k, a FROM "role" r, "permission" p WHERE r."id" = NEW."role_id" AND p."key" = NEW."permission_key";
            IF a <> 'both' AND (k = 'platform') <> (a = 'platform') THEN
              RAISE EXCEPTION 'permission % does not apply to % roles', NEW."permission_key", k USING ERRCODE = '23514';
            END IF;
            RETURN NEW;
          END $$`);
    await queryRunner.query(
      `CREATE TRIGGER role_permission_kind_check BEFORE INSERT OR UPDATE ON "role_permission" FOR EACH ROW EXECUTE FUNCTION role_permission_kind_check()`,
    );
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS role_permission_kind_check ON "role_permission"`,
    );
    await queryRunner.query(
      `DROP FUNCTION IF EXISTS role_permission_kind_check()`,
    );
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS app_user_role_check ON "app_user"`,
    );
    await queryRunner.query(`DROP FUNCTION IF EXISTS app_user_role_check()`);
    await queryRunner.query(
      `DROP TRIGGER IF EXISTS audit_event_no_update ON "audit_event"`,
    );
    await queryRunner.query(`DROP FUNCTION IF EXISTS audit_event_immutable()`);
    await queryRunner.query(
      `ALTER TABLE "patient" DROP CONSTRAINT "FK_dfb853bbbd4daae159cab7c74e5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient" DROP CONSTRAINT "FK_7103e507f8b5c7acfdf409e3087"`,
    );
    await queryRunner.query(
      `ALTER TABLE "question_set" DROP CONSTRAINT "FK_6c6fc99ddf18f785c3e045dea2d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "auth_token" DROP CONSTRAINT "FK_26b580c89e141c75426f44317bc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "refresh_token" DROP CONSTRAINT "FK_6bbe63d2fe75e7f0ba1710351d4"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_location" DROP CONSTRAINT "FK_259e773ab330b496d0bdbada9c2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "user_location" DROP CONSTRAINT "FK_bc72a3c0f07892d543bc14560ff"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "FK_99f5913bdcf587affb7f539c574"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "FK_52d6f1249d9e64d66d5d17fc329"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "FK_8450b6135b6d321d5d2a1e399c0"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "FK_00b3d05ef2cf349712d4bd2513f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "app_user" DROP CONSTRAINT "FK_6d01279351be48cf10107b178dc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "role_permission" DROP CONSTRAINT "FK_496ecc00482070e74d45b860e7a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "role_permission" DROP CONSTRAINT "FK_3d0a7155eafd75ddba5a7013368"`,
    );
    await queryRunner.query(
      `ALTER TABLE "role" DROP CONSTRAINT "FK_6c1faaaceb897cf61c5c91dcebf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "company" DROP CONSTRAINT "FK_02d6084f6eb9912c0d8a35f9d0d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "date_override" DROP CONSTRAINT "FK_64176301688e5774ca4b18b8f8a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "technician" DROP CONSTRAINT "FK_6064b997144082d6f12d77a9898"`,
    );
    await queryRunner.query(
      `ALTER TABLE "technician" DROP CONSTRAINT "FK_6b413b855c0166641341cd6f561"`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider" DROP CONSTRAINT "FK_6d3436450692ae59acf7260f1f2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "provider" DROP CONSTRAINT "FK_55278da99e4170c541b9b73c0c7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "caller_id" DROP CONSTRAINT "FK_2a1b17c50d805ee0c51eff014f5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "caller_id" DROP CONSTRAINT "FK_163ff57f7964cd27ea3eea52c26"`,
    );
    await queryRunner.query(
      `ALTER TABLE "bundle_rule" DROP CONSTRAINT "FK_542db925a2b70cf798a3da8f588"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_panel_item" DROP CONSTRAINT "FK_d985fb634454d972d8b14c7fbc7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_panel_item" DROP CONSTRAINT "FK_e4ce8ae2b8b9d4263e1b32bf31a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_contact" DROP CONSTRAINT "FK_1fca1273916a220f53d656317bf"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_contact" DROP CONSTRAINT "FK_0982aecdeda0fb96afba4efb909"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice_location" DROP CONSTRAINT "FK_8283357a573d4be137ea6208625"`,
    );
    await queryRunner.query(
      `ALTER TABLE "practice" DROP CONSTRAINT "FK_2fb73b9c3be6e86c3cc2db4a8e2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "diagone_location" DROP CONSTRAINT "FK_d6a1fa2a321c915b1830b4a9267"`,
    );
    await queryRunner.query(
      `ALTER TABLE "delivery_attempt" DROP CONSTRAINT "FK_182115858fb777117835ce65b15"`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" DROP CONSTRAINT "FK_819f22705cd05029debeb742f18"`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" DROP CONSTRAINT "FK_8b17679596dc57c4cc4491f19ba"`,
    );
    await queryRunner.query(
      `ALTER TABLE "report" DROP CONSTRAINT "FK_0eaabb5b08eea246b913c73eeb1"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" DROP CONSTRAINT "FK_545efede01cd4e812c6e126ba66"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" DROP CONSTRAINT "FK_b6ff040f02806f268f6e770dff5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "signature" DROP CONSTRAINT "FK_1f5706dfeca35da077abbc67fa9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_file" DROP CONSTRAINT "FK_73d011dbd608afbd882d0f1f63a"`,
    );
    await queryRunner.query(
      `ALTER TABLE "result_file" DROP CONSTRAINT "FK_c5c0183d9a9902fa6613b2a2ab2"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" DROP CONSTRAINT "FK_e86db643a9a665c71e391e05d68"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" DROP CONSTRAINT "FK_0198913b225f6e034fb650ffeaa"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_document" DROP CONSTRAINT "FK_1e0aefb49443bf24c6804e3be08"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_note" DROP CONSTRAINT "FK_08131716f81e6be07ee35197e77"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_note" DROP CONSTRAINT "FK_a3d178be9f902d0c7cd52dbc11e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" DROP CONSTRAINT "FK_0841789ba6d90f22bce91445d80"`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" DROP CONSTRAINT "FK_d169c029a5c5c4ff9ca244516d5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment_history" DROP CONSTRAINT "FK_a5c3123bec239998cb9c00e7d45"`,
    );
    await queryRunner.query(
      `ALTER TABLE "booking_hold" DROP CONSTRAINT "FK_5a4f647057d510b4208d14015ce"`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment" DROP CONSTRAINT "FK_b8d4c4841ddd7f6c2bda95b042c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "appointment" DROP CONSTRAINT "FK_373dcccc651838ba02147cc3ef9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP CONSTRAINT "FK_5dcbdc65191100f723f844d6f8b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP CONSTRAINT "FK_7760de5c45eb332dacd08ea4662"`,
    );
    await queryRunner.query(
      `ALTER TABLE "order_test" DROP CONSTRAINT "FK_95315bfc249dcca82ee9ace7d2c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_6b88b4e9b00604c10fa66188e89"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_31240aa942dfc2a4f950a66775f"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_2a652f8cfc86c9b0c50a92153d9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_9f05552eb92fd06822a15d76ee6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_968f466d187ccf6a4c31e35407b"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_df5f546d6c3fa889e6ea8b04448"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_71a52ade08625a01ff31169cd74"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_518304ae08b715b7178cb38f397"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_98c27e2a8175198e96a7454ae78"`,
    );
    await queryRunner.query(
      `ALTER TABLE "patient_order" DROP CONSTRAINT "FK_a26ed6961667593602558901d03"`,
    );
    await queryRunner.query(
      `ALTER TABLE "slot_config" DROP CONSTRAINT "FK_5ffa6263272600ddb1a82fa90fe"`,
    );
    await queryRunner.query(
      `ALTER TABLE "course_progress" DROP CONSTRAINT "FK_85392161b4c16580b3a7d937d94"`,
    );
    await queryRunner.query(
      `ALTER TABLE "course_progress" DROP CONSTRAINT "FK_468b14b39d8428b77d8630bd5cc"`,
    );
    await queryRunner.query(
      `ALTER TABLE "thread_read" DROP CONSTRAINT "FK_ab9e3499ca0625dd44714cd5fff"`,
    );
    await queryRunner.query(
      `ALTER TABLE "thread_read" DROP CONSTRAINT "FK_bba860343df4b2e9f99c5acfe63"`,
    );
    await queryRunner.query(
      `ALTER TABLE "message" DROP CONSTRAINT "FK_cfe4abe2433969cf662d151e9d5"`,
    );
    await queryRunner.query(
      `ALTER TABLE "message" DROP CONSTRAINT "FK_11cb07b9ecf8cb247c5e2dc86ab"`,
    );
    await queryRunner.query(
      `ALTER TABLE "message_thread" DROP CONSTRAINT "FK_82c115ceb2882340ce7a3a8fe17"`,
    );
    await queryRunner.query(
      `ALTER TABLE "message_thread" DROP CONSTRAINT "FK_db7f124c91a6d164f4bf38acc51"`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" DROP CONSTRAINT "FK_15e973a09676013165565bc6243"`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" DROP CONSTRAINT "FK_75114a0b55080c15694f3d40ec9"`,
    );
    await queryRunner.query(
      `ALTER TABLE "task" DROP CONSTRAINT "FK_f4ca8c2241f11acbba5ad18f718"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_read" DROP CONSTRAINT "FK_c598311479c986a3a6770b0241e"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification_read" DROP CONSTRAINT "FK_d5df1cea370b4e7a986b554a68d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" DROP CONSTRAINT "FK_3ea5cd8a1de9cbf90c86dd0582c"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" DROP CONSTRAINT "FK_928b7aa1754e08e1ed7052cb9d8"`,
    );
    await queryRunner.query(
      `ALTER TABLE "notification" DROP CONSTRAINT "FK_519997b6af92b3a98a52d03d3d6"`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" DROP CONSTRAINT "FK_aed975c29424957255707091529"`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" DROP CONSTRAINT "FK_ab7974a873c4c03cf160ee329c7"`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice_line" DROP CONSTRAINT "FK_36e6eecdb00b171d90ff63f2d20"`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice" DROP CONSTRAINT "FK_b404741b38d6f43362c163db232"`,
    );
    await queryRunner.query(
      `ALTER TABLE "invoice" DROP CONSTRAINT "FK_7718b2d8c649496f6ffd8e0399d"`,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" DROP CONSTRAINT "FK_0087bc1531c31ea7492d7beab67"`,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" DROP CONSTRAINT "FK_0ff0f3f55324e7e15a2ed731eae"`,
    );
    await queryRunner.query(
      `ALTER TABLE "intake_item" DROP CONSTRAINT "FK_0f39010977cf5a6f0d1c68a39e8"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3bff2a53da914c086f2800cf76"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_patient_company"`);
    await queryRunner.query(`DROP TABLE "patient"`);
    await queryRunner.query(`DROP TABLE "icd10_code"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6c6fc99ddf18f785c3e045dea2"`,
    );
    await queryRunner.query(`DROP TABLE "question_set"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_4b6889c2fd66ecdd22d0eae882"`,
    );
    await queryRunner.query(`DROP TABLE "test"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_bf636362c6d210728e4539630b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_26b580c89e141c75426f44317b"`,
    );
    await queryRunner.query(`DROP TABLE "auth_token"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_f0812282fad2e352cdaf83ef0a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_eb31f2a7917404a46e17f539f1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_6bbe63d2fe75e7f0ba1710351d"`,
    );
    await queryRunner.query(`DROP TABLE "refresh_token"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_user_location_primary"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e7b8365faed83c93b4376bc362"`,
    );
    await queryRunner.query(`DROP TABLE "user_location"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0e419797b45483e1fc73eda9ed"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_2be8e6c3f2a95cc90d53ffc84a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8abbb1f8300c7c36cc389273a1"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_00b3d05ef2cf349712d4bd2513"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_app_user_company"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_3fa909d0e37c531ebc23770339"`,
    );
    await queryRunner.query(`DROP TABLE "app_user"`);
    await queryRunner.query(`DROP TABLE "role_permission"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_role_company_key"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_role_template_key"`);
    await queryRunner.query(`DROP TABLE "role"`);
    await queryRunner.query(`DROP TABLE "permission"`);
    await queryRunner.query(`DROP INDEX "public"."UQ_company_name_key"`);
    await queryRunner.query(`DROP TABLE "company"`);
    await queryRunner.query(`DROP TABLE "date_override"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_35669cc3424b4197df975b13bd"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_technician_company"`);
    await queryRunner.query(`DROP TABLE "technician"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_355bb7c1824a764edae2b0df42"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_provider_company"`);
    await queryRunner.query(`DROP TABLE "provider"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e841f561cfe7edb763d5730e43"`,
    );
    await queryRunner.query(`DROP TABLE "caller_id"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_542db925a2b70cf798a3da8f58"`,
    );
    await queryRunner.query(`DROP TABLE "bundle_rule"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d985fb634454d972d8b14c7fbc"`,
    );
    await queryRunner.query(`DROP TABLE "practice_panel_item"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0982aecdeda0fb96afba4efb90"`,
    );
    await queryRunner.query(`DROP TABLE "practice_contact"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8283357a573d4be137ea620862"`,
    );
    await queryRunner.query(`DROP TABLE "practice_location"`);
    await queryRunner.query(`DROP INDEX "public"."IDX_practice_company"`);
    await queryRunner.query(`DROP TABLE "practice"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_diagone_location_company"`,
    );
    await queryRunner.query(`DROP TABLE "diagone_location"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_182115858fb777117835ce65b1"`,
    );
    await queryRunner.query(`DROP TABLE "delivery_attempt"`);
    await queryRunner.query(`DROP TABLE "report"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c7b963b98209b652ddc510f69b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_b6ff040f02806f268f6e770dff"`,
    );
    await queryRunner.query(`DROP TABLE "signature"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_c5c0183d9a9902fa6613b2a2ab"`,
    );
    await queryRunner.query(`DROP TABLE "result_file"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0198913b225f6e034fb650ffea"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_1e0aefb49443bf24c6804e3be0"`,
    );
    await queryRunner.query(`DROP TABLE "order_document"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_a3d178be9f902d0c7cd52dbc11"`,
    );
    await queryRunner.query(`DROP TABLE "order_note"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_a5c3123bec239998cb9c00e7d4"`,
    );
    await queryRunner.query(`DROP TABLE "appointment_history"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ccca2f88668b199ce56812fbcb"`,
    );
    await queryRunner.query(`DROP TABLE "booking_hold"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e86659bb10b60bdcc48acff090"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_fccfdfe254717f53b0b640f0b8"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."UQ_appointment_technician_slot"`,
    );
    await queryRunner.query(`DROP TABLE "appointment"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_7760de5c45eb332dacd08ea466"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_95315bfc249dcca82ee9ace7d2"`,
    );
    await queryRunner.query(`DROP TABLE "order_test"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_58097d870e19b7a695bd19ffa3"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_patient_order_company_status"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9e13e1112aa3cace0b8f234837"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_e561b474de6d9c38d12e49363a"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_9ed4cb880205da581bdf1f9114"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_518304ae08b715b7178cb38f39"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_49da35cf4b53e286c170d4f85a"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_patient_order_company"`);
    await queryRunner.query(`DROP TABLE "patient_order"`);
    await queryRunner.query(`DROP TABLE "stored_file"`);
    await queryRunner.query(`DROP TABLE "counter"`);
    await queryRunner.query(`DROP TABLE "app_setting"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5ffa6263272600ddb1a82fa90f"`,
    );
    await queryRunner.query(`DROP TABLE "slot_config"`);
    await queryRunner.query(`DROP TABLE "course_progress"`);
    await queryRunner.query(`DROP TABLE "course"`);
    await queryRunner.query(`DROP TABLE "thread_read"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_2125d93e3ee26a3d194004a405"`,
    );
    await queryRunner.query(`DROP TABLE "message"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_db7f124c91a6d164f4bf38acc5"`,
    );
    await queryRunner.query(`DROP TABLE "message_thread"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_b4d7471b7a1fcee84e03c31522"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_task_company_done_due"`);
    await queryRunner.query(`DROP TABLE "task"`);
    await queryRunner.query(`DROP TABLE "notification_read"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_notification_company_at"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_5e0c4687cef0d3e1df30b90c65"`,
    );
    await queryRunner.query(`DROP TABLE "notification"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_814d10105fbe59d8523288b94a"`,
    );
    await queryRunner.query(`DROP INDEX "public"."IDX_audit_event_company_at"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_f2b87f89a4ba59e976c635a553"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_06d570d7d1b40fbc994b5955be"`,
    );
    await queryRunner.query(`DROP TABLE "audit_event"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_ab7974a873c4c03cf160ee329c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_36e6eecdb00b171d90ff63f2d2"`,
    );
    await queryRunner.query(`DROP TABLE "invoice_line"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_8f90a77698894a927162d6393b"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_7718b2d8c649496f6ffd8e0399"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_60284980bc8b9c624459948f4a"`,
    );
    await queryRunner.query(`DROP TABLE "invoice"`);
    await queryRunner.query(
      `DROP INDEX "public"."IDX_d840c6e953f5c432f25e517d2c"`,
    );
    await queryRunner.query(
      `DROP INDEX "public"."IDX_0f39010977cf5a6f0d1c68a39e"`,
    );
    await queryRunner.query(`DROP TABLE "intake_item"`);
  }
}
