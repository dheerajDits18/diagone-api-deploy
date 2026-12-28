import {
  Check,
  Column,
  CreateDateColumn,
  DeleteDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  Address,
  NotificationPrefs,
  ReportSigner,
  WorkingHours,
} from '../../contracts/domain';
import { TestTypeEntity } from './catalog.entity';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import { CompanyEntity } from './identity.entity';
import { DocumentEntity } from './order.entity';

/**
 * A company's top-level records carry `UQ_<table>_id_company` so that child tables can point at
 * `(id, company_id)`: a foreign key then can't cross into another company.
 */
@Entity('diagone_location')
@Unique('UQ_diagone_location_id_company', ['id', 'companyId'])
@Check(
  'CHK_diagone_location_report_signer',
  oneOf('report_signer', VALUES.reportSigner),
)
export class DiagoneLocationEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_diagone_location_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 200 }) addressLine1!: string;
  @Column({ type: 'varchar', length: 80 }) city!: string;
  @Column({ type: 'char', length: 2 }) state!: string;
  @Column({ type: 'varchar', length: 10 }) postalCode!: string;
  @Column({ type: 'varchar', length: 60, default: '' }) region!: string;
  @Column({ type: 'varchar', length: 60, default: 'America/Chicago' })
  timeZone!: string;
  @Column({ type: 'double precision' }) lat!: number;
  @Column({ type: 'double precision' }) lng!: number;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  /** Who signs the test reports of orders here (L1): the referring doctor (default) or the lab's specialist. */
  @Column({ type: 'varchar', length: 20, default: 'referring_doctor' })
  reportSigner!: ReportSigner;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('practice')
@Unique('UQ_practice_id_company', ['id', 'companyId'])
@Check('CHK_practice_status', oneOf('status', VALUES.practiceStatus))
@Check('CHK_practice_billing_type', oneOf('billing_type', VALUES.billingType))
export class PracticeEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_practice_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 120 }) specialty!: string;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'varchar', length: 40 }) fax!: string;
  @Column({ type: 'varchar', length: 254 }) reportEmail!: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) website!:
    string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) ptan!: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) taxId!:
    string | null;
  @Column({ type: 'jsonb', nullable: true }) billingAddress!: Address | null;
  @Column({ type: 'varchar', length: 9, default: '#2563eb' }) color!: string;
  @Column({ type: 'varchar', length: 60, nullable: true }) transactionId!:
    string | null;
  @Column({ type: 'varchar', length: 12, default: 'onboarding' }) status!:
    'onboarding' | 'active' | 'inactive';
  @Column({ type: 'varchar', length: 12, default: 'by_test' }) billingType!:
    'by_test' | 'by_patient';
  @Column({ type: 'boolean', default: false }) requiresTwoFactor!: boolean;
  @Column({ type: 'jsonb' }) workingHours!: WorkingHours;
  @OneToMany(() => PracticeLocationEntity, (l) => l.practice)
  locations!: PracticeLocationEntity[];
  @OneToMany(() => PracticeContactEntity, (c) => c.practice)
  contacts!: PracticeContactEntity[];
  @OneToMany(() => PanelEntryEntity, (p) => p.practice)
  panel!: PanelEntryEntity[];
  @OneToMany(() => BundleRuleEntity, (b) => b.practice)
  bundles!: BundleRuleEntity[];
  @OneToMany(() => DocumentEntity, (d) => d.practice)
  documents!: DocumentEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt!: Date | null;
  @VersionColumn() version!: number;
}

@Entity('practice_location')
export class PracticeLocationEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.locations, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'practice_id' })
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 200 }) addressLine1!: string;
  @Column({ type: 'varchar', length: 80 }) city!: string;
  @Column({ type: 'char', length: 2 }) state!: string;
  @Column({ type: 'varchar', length: 10 }) postalCode!: string;
  @Column({ type: 'double precision' }) lat!: number;
  @Column({ type: 'double precision' }) lng!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('practice_contact')
@Check('CHK_practice_contact_role', oneOf('role', VALUES.contactRole))
@Check('CHK_practice_contact_status', oneOf('status', VALUES.contactStatus))
export class PracticeContactEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.contacts, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'practice_id' })
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 254 }) email!: string;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  /** The practice location this contact works at. */
  @UuidColumn() locationId!: string;
  @ManyToOne(() => PracticeLocationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'location_id' })
  location!: PracticeLocationEntity;
  @Column({ type: 'varchar', length: 20 }) role!:
    'Practice Admin' | 'Practice Staff';
  @Column({ type: 'varchar', length: 120, default: '' }) title!: string;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status!:
    'active' | 'inactive';
  @Column({ type: 'jsonb' }) notify!: NotificationPrefs;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('practice_panel_item')
@Unique(['practiceId', 'testId'])
export class PanelEntryEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.panel, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'practice_id' })
  practice!: PracticeEntity;
  @Index() @UuidColumn() testId!: string;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity;
  @Column({ type: 'int' }) price!: number;
  @Column({ type: 'boolean', default: true }) inPanel!: boolean;
  @Column({ type: 'boolean', default: false }) defaultSelected!: boolean;
}

@Entity('bundle_rule')
export class BundleRuleEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.bundles, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'practice_id' })
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'text', array: true }) whenCpts!: string[];
  @Column({ type: 'varchar', length: 10 }) billAsCpt!: string;
  @Column({ type: 'int' }) price!: number;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
}

/** Remembered fax number -> practice (intake caller ID), per company. */
@Entity('caller_id')
@Unique('UQ_caller_id_company_fax', ['companyId', 'faxNumber'])
export class CallerIdEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 40 }) faxNumber!: string;
  @Index() @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'practice_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 40, nullable: true }) assignedBy!:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) assignedAt!: Date;
}

@Entity('provider')
@Unique('UQ_provider_id_company', ['id', 'companyId'])
export class ReferringProviderEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_provider_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Index() @UuidColumn() practiceId!: string;
  @ManyToOne(() => PracticeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'practice_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'char', length: 10 }) npi!: string;
  @Column({ type: 'varchar', length: 120 }) title!: string;
  @Column({ type: 'varchar', length: 254, nullable: true }) email!:
    string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) phone!:
    string | null;
  @Column({ type: 'varchar', length: 60, nullable: true }) providerType!:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('technician')
@Unique('UQ_technician_id_company', ['id', 'companyId'])
export class TechnicianEntity {
  @PrimaryUuid() id!: string;
  @Index('IDX_technician_company') @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Index() @UuidColumn() locationId!: string;
  @ManyToOne(() => DiagoneLocationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'location_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  location!: DiagoneLocationEntity;
  /** Ids of the tests this technician is skilled to perform (an array, so no foreign key). */
  @Column({ type: 'uuid', array: true, default: '{}' }) skills!: string[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** Date override: technician unavailable for the day. */
@Entity('date_override')
@Unique(['technicianId', 'date'])
export class TechnicianLeaveEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() technicianId!: string;
  @ManyToOne(() => TechnicianEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'technician_id' })
  technician!: TechnicianEntity;
  @DateColumn() date!: string;
  @Column({ type: 'varchar', length: 200 }) reason!: string;
}

export type { Address, NotificationPrefs };
