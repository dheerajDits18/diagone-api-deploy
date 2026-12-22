import { Column, CreateDateColumn, Entity, Index, PrimaryColumn, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Address, InsurancePolicy, Question } from '../../contracts/domain';

@Entity('test')
export class TestTypeEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 20 }) code!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'text' }) testingPrompt!: string;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Versioned questionnaire. A published set is frozen; edits create a new version. */
@Entity('question_set')
export class QuestionSetEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'int' }) version!: number;
  @Column({ type: 'varchar', length: 20 }) scope!: 'medical_history' | 'test';
  @Column({ type: 'varchar', length: 40, nullable: true }) testId!: string | null;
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

/** Patient demographics (PHI). Contact fields are masked for roles without phi:view_contact. */
@Entity('patient')
@Index(['practiceId', 'lastName'])
export class PatientEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_patient_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @Index({ unique: true }) @Column({ type: 'varchar', length: 40 }) mrn!: string;
  @Column({ type: 'varchar', length: 80 }) firstName!: string;
  @Column({ type: 'varchar', length: 80 }) lastName!: string;
  @Column({ type: 'varchar', length: 10 }) dob!: string;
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
