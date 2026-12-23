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
} from '../../contracts/domain';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import { CompanyEntity } from './identity.entity';
import { PracticeEntity } from './practice.entity';

/** The test catalog is shared by every company and edited by Super Admins. `code` is the readable key. */
@Entity('test')
export class TestTypeEntity {
  @PrimaryUuid() id!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 20 })
  code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'text' }) testingPrompt!: string;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Versioned questionnaire. A published set is frozen; edits create a new version. */
@Entity('question_set')
@Check('CHK_question_set_scope', oneOf('scope', VALUES.questionScope))
export class QuestionSetEntity {
  @PrimaryUuid() id!: string;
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
