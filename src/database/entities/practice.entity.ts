import { Column, CreateDateColumn, DeleteDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn, Unique, UpdateDateColumn, VersionColumn } from 'typeorm';
import type { Address, NotificationPrefs, WorkingHours } from '../../contracts/domain';
import { DocumentEntity } from './order.entity';

@Entity('diagone_location')
export class DiagoneLocationEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_diagone_location_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 200 }) addressLine1!: string;
  @Column({ type: 'varchar', length: 80 }) city!: string;
  @Column({ type: 'char', length: 2 }) state!: string;
  @Column({ type: 'varchar', length: 10 }) postalCode!: string;
  @Column({ type: 'varchar', length: 60, default: '' }) region!: string;
  @Column({ type: 'varchar', length: 60, default: 'America/Chicago' }) timeZone!: string;
  @Column({ type: 'double precision' }) lat!: number;
  @Column({ type: 'double precision' }) lng!: number;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('practice')
export class PracticeEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_practice_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 120 }) specialty!: string;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'varchar', length: 40 }) fax!: string;
  @Column({ type: 'varchar', length: 254 }) reportEmail!: string;
  @Column({ type: 'varchar', length: 200, nullable: true }) website!: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) ptan!: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) taxId!: string | null;
  @Column({ type: 'jsonb', nullable: true }) billingAddress!: Address | null;
  @Column({ type: 'varchar', length: 9, default: '#2563eb' }) color!: string;
  @Column({ type: 'varchar', length: 60, nullable: true }) transactionId!: string | null;
  @Column({ type: 'varchar', length: 12, default: 'onboarding' }) status!: 'onboarding' | 'active' | 'inactive';
  @Column({ type: 'varchar', length: 12, default: 'by_test' }) billingType!: 'by_test' | 'by_patient';
  @Column({ type: 'boolean', default: false }) requiresTwoFactor!: boolean;
  @Column({ type: 'jsonb' }) workingHours!: WorkingHours;
  @OneToMany(() => PracticeLocationEntity, (l) => l.practice) locations!: PracticeLocationEntity[];
  @OneToMany(() => PracticeContactEntity, (c) => c.practice) contacts!: PracticeContactEntity[];
  @OneToMany(() => PanelEntryEntity, (p) => p.practice) panel!: PanelEntryEntity[];
  @OneToMany(() => BundleRuleEntity, (b) => b.practice) bundles!: BundleRuleEntity[];
  @OneToMany(() => DocumentEntity, (d) => d.practice) documents!: DocumentEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @DeleteDateColumn({ type: 'timestamptz' }) deletedAt!: Date | null;
  @VersionColumn() version!: number;
}

@Entity('practice_location')
export class PracticeLocationEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.locations, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity;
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
export class PracticeContactEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.contacts, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'varchar', length: 254 }) email!: string;
  @Column({ type: 'varchar', length: 40 }) phone!: string;
  @Column({ type: 'varchar', length: 40 }) locationId!: string;
  @Column({ type: 'varchar', length: 20 }) role!: 'Practice Admin' | 'Practice Staff';
  @Column({ type: 'varchar', length: 120, default: '' }) title!: string;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status!: 'active' | 'inactive';
  @Column({ type: 'jsonb' }) notify!: NotificationPrefs;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('practice_panel_item')
@Unique(['practiceId', 'testId'])
export class PanelEntryEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.panel, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 40 }) testId!: string;
  @Column({ type: 'int' }) price!: number;
  @Column({ type: 'boolean', default: true }) inPanel!: boolean;
  @Column({ type: 'boolean', default: false }) defaultSelected!: boolean;
}

@Entity('bundle_rule')
export class BundleRuleEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @ManyToOne(() => PracticeEntity, (p) => p.bundles, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'practice_id' }) practice!: PracticeEntity;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'text', array: true }) whenCpts!: string[];
  @Column({ type: 'varchar', length: 10 }) billAsCpt!: string;
  @Column({ type: 'int' }) price!: number;
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
}

/** Remembered fax number -> practice (intake caller ID). */
@Entity('caller_id')
export class CallerIdEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) faxNumber!: string;
  @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) assignedBy!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) assignedAt!: Date;
}

@Entity('provider')
export class ReferringProviderEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_provider_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Column({ type: 'char', length: 10 }) npi!: string;
  @Column({ type: 'varchar', length: 120 }) title!: string;
  @Column({ type: 'varchar', length: 254, nullable: true }) email!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) phone!: string | null;
  @Column({ type: 'varchar', length: 60, nullable: true }) providerType!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('technician')
export class TechnicianEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_technician_company') @Column({ type: 'varchar', length: 40 }) companyId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) locationId!: string;
  /** Test ids this technician is skilled to perform. */
  @Column({ type: 'text', array: true, default: '{}' }) skills!: string[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Date override: technician unavailable for the day. */
@Entity('date_override')
@Unique(['technicianId', 'date'])
export class TechnicianLeaveEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 40 }) technicianId!: string;
  @Column({ type: 'varchar', length: 10 }) date!: string;
  @Column({ type: 'varchar', length: 200 }) reason!: string;
}

export type { Address, NotificationPrefs };
