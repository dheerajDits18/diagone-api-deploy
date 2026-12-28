import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  Address,
  InsurancePolicy,
  Question,
  TestProfile,
  TestVersionStatus,
} from '../../contracts/domain';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import { CompanyEntity, UserEntity } from './identity.entity';
import { PracticeEntity } from './practice.entity';

/**
 * A test. Without a company it is a Diagone standard test, offered to every company and edited by
 * Super Admins; with one, it is that company's own and no other company sees it. This row is the
 * test's identity (skills, panels and orders point to it); what it says is in `test_version`.
 */
@Entity('test')
@Index('UQ_test_standard_code', ['code'], {
  unique: true,
  where: '"company_id" IS NULL',
})
@Index('UQ_test_company_code', ['companyId', 'code'], {
  unique: true,
  where: '"company_id" IS NOT NULL',
})
export class TestTypeEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'varchar', length: 20 })
  code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'text' }) testingPrompt!: string;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/**
 * One version of a test. Without a company it is Diagone's version of a standard test; with one, it
 * is that company's. A company uses its own latest published version, or Diagone's if it has none.
 * A trigger (`test_version_locked`) refuses any change to a published version.
 */
@Entity('test_version')
@Index('UQ_test_version_standard_no', ['testId', 'versionNo'], {
  unique: true,
  where: '"company_id" IS NULL',
})
@Index('UQ_test_version_company_no', ['companyId', 'testId', 'versionNo'], {
  unique: true,
  where: '"company_id" IS NOT NULL',
})
@Index('UQ_test_version_standard_draft', ['testId'], {
  unique: true,
  where: `"company_id" IS NULL AND "status" = 'draft'`,
})
@Index('UQ_test_version_company_draft', ['companyId', 'testId'], {
  unique: true,
  where: `"company_id" IS NOT NULL AND "status" = 'draft'`,
})
@Check('CHK_test_version_status', oneOf('status', VALUES.testVersionStatus))
@Check(
  'CHK_test_version_published_at',
  `("status" = 'published') = ("published_at" IS NOT NULL)`,
)
export class TestVersionEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_test_version_test') @UuidColumn() testId!: string;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity;
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'int' }) versionNo!: number;
  @Column({ type: 'varchar', length: 10 }) status!: TestVersionStatus;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'text' }) testingPrompt!: string;
  @Column({ type: 'jsonb' }) profile!: TestProfile;
  @Column({ type: 'timestamptz', nullable: true }) publishedAt!: Date | null;
  /** Name of the publisher, kept as it was then. */
  @Column({ type: 'varchar', length: 120, nullable: true }) publishedBy!:
    string | null;
  @UuidColumn({ nullable: true }) publishedById!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'published_by_id' })
  publisher!: UserEntity | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/** Whether a company offers a test on new orders. No row means on. */
@Entity('company_test')
@Unique('UQ_company_test', ['companyId', 'testId'])
export class CompanyTestEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Index('IDX_company_test_test') @UuidColumn() testId!: string;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity;
  @Column({ type: 'boolean' }) isOn!: boolean;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

/**
 * Versioned questionnaire. A published set is frozen (trigger `question_set_locked`); edits create a
 * new version. Without a company it is Diagone's; with one, it is that company's own question list.
 */
@Entity('question_set')
@Check('CHK_question_set_scope', oneOf('scope', VALUES.questionScope))
export class QuestionSetEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_question_set_company')
  @UuidColumn({ nullable: true })
  companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'int' }) version!: number;
  @Column({ type: 'varchar', length: 20 }) scope!: 'medical_history' | 'test';
  @Index() @UuidColumn({ nullable: true }) testId!: string | null;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity | null;
  @Column({ type: 'jsonb' }) questions!: Question[];
  @Column({ type: 'timestamptz', nullable: true }) publishedAt!: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('icd10_code')
export class IcdCodeEntity {
  @PrimaryColumn({ type: 'varchar', length: 10 }) code!: string;
  @Column({ type: 'varchar', length: 300 }) description!: string;
  @Column({ type: 'boolean', default: false }) custom!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/**
 * Patient demographics (PHI). Contact fields are masked for roles without phi:view_contact.
 * The MRN is unique within a company, not across companies.
 */
@Entity('patient')
@Index(['practiceId', 'lastName'])
@Unique('UQ_patient_company_mrn', ['companyId', 'mrn'])
@Unique('UQ_patient_id_company', ['id', 'companyId'])
@Check('CHK_patient_sex', oneOf('sex', VALUES.sex))
export class PatientEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_patient_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'practice_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 40 }) mrn!: string;
  @Column({ type: 'varchar', length: 80 }) firstName!: string;
  @Column({ type: 'varchar', length: 80 }) lastName!: string;
  @DateColumn() dob!: string;
  @Column({ type: 'varchar', length: 1 }) sex!: 'F' | 'M' | 'X';
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'varchar', length: 254 }) email!: string;
  @Column({ type: 'varchar', length: 40 }) language!: string;
  @Column({ type: 'jsonb' }) address!: Address;
  @Column({ type: 'jsonb', nullable: true }) insurance!: InsurancePolicy | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}
