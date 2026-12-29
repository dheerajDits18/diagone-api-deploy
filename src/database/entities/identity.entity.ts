import {
  Check,
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  Unique,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  PermissionAppliesTo,
  RoleKind,
  RoleScope,
} from '../../contracts/rbac';
import type { LicenceProfession } from '../../contracts/domain';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import {
  DiagoneLocationEntity,
  PracticeEntity,
  ReferringProviderEntity,
  TechnicianEntity,
} from './practice.entity';

export type CompanyStatus = 'active' | 'suspended';

/**
 * An operator: the company that buys Diagone. Every user (except Super Admins), custom role,
 * practice, location, technician, provider, patient and order belongs to exactly one company.
 */
@Entity('company')
@Check('CHK_company_status', oneOf('status', VALUES.companyStatus))
export class CompanyEntity {
  @PrimaryUuid() id!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  /** Lower-cased, trimmed name: keeps names unique regardless of case. */
  @Index('UQ_company_name_key', { unique: true })
  @Column({ type: 'varchar', length: 160 })
  nameKey!: string;
  @Column({ type: 'varchar', length: 12, default: 'active' })
  status!: CompanyStatus;
  /** Report letterhead contact details. Empty when not set. */
  @Column({ type: 'varchar', length: 40, default: '' }) phone!: string;
  @Column({ type: 'varchar', length: 40, default: '' }) fax!: string;
  @Column({ type: 'varchar', length: 254, default: '' }) email!: string;
  @Column({ type: 'varchar', length: 200, default: '' }) website!: string;
  /** StorageService key of the letterhead logo (PNG or JPEG), or null for none. */
  @Column({ type: 'varchar', length: 300, nullable: true }) logoKey!:
    string | null;
  /** Whether new reports have the cervical screening (CST) section. */
  @Column({ type: 'boolean', default: true }) cstSection!: boolean;
  /** The Super Admin who created it. */
  @UuidColumn({ nullable: true }) createdBy!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'created_by' })
  creator!: UserEntity | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/**
 * A company's deadlines, in business days. A company without a row uses the defaults in
 * `common/utils/deadline-rules.ts`, which also holds these limits.
 */
@Entity('company_deadline')
@Check('CHK_company_deadline_verify', '"verify_days" BETWEEN 1 AND 3')
@Check('CHK_company_deadline_release', '"release_days" BETWEEN 1 AND 3')
@Check('CHK_company_deadline_report_due', '"report_due_days" BETWEEN 1 AND 10')
@Check(
  'CHK_company_deadline_report_warning',
  '"report_warning_days" >= 0 AND "report_warning_days" < "report_due_days"',
)
export class CompanyDeadlineEntity {
  @PrimaryColumn({
    type: 'uuid',
    primaryKeyConstraintName: 'PK_company_deadline',
  })
  companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'company_id',
    foreignKeyConstraintName: 'FK_company_deadline_company',
  })
  company!: CompanyEntity;
  @Column({ type: 'smallint' }) verifyDays!: number;
  @Column({ type: 'smallint' }) releaseDays!: number;
  @Column({ type: 'smallint' }) reportDueDays!: number;
  @Column({ type: 'smallint' }) reportWarningDays!: number;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** An extra day a company is closed, on top of weekends and the shared `holidays` setting. */
@Entity('company_closed_day')
@Unique('UQ_company_closed_day', ['companyId', 'date'])
export class CompanyClosedDayEntity {
  @PrimaryColumn({
    type: 'uuid',
    primaryKeyConstraintName: 'PK_company_closed_day',
  })
  id!: string;
  @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({
    name: 'company_id',
    foreignKeyConstraintName: 'FK_company_closed_day_company',
  })
  company!: CompanyEntity;
  @DateColumn() date!: string;
  @Column({ type: 'varchar', length: 120 }) reason!: string;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/**
 * Permission catalog. Every key is defined in code (`BUILT_IN_PERMISSIONS`) and synced on start;
 * there are no custom keys. `appliesTo` says which role kinds may hold it.
 */
@Entity('permission')
@Check('CHK_permission_applies_to', oneOf('applies_to', VALUES.appliesTo))
export class PermissionEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 }) key!: string;
  @Column({ type: 'varchar', length: 60 }) module!: string;
  @Column({ type: 'varchar', length: 120 }) label!: string;
  @Column({ type: 'text', default: '' }) description!: string;
  @Column({ type: 'varchar', length: 10, default: 'company' })
  appliesTo!: PermissionAppliesTo;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/**
 * A role with no company is built in and shared by every company (the Super Admin role is the
 * platform one). A role with a company is that company's custom role. Keys are unique among the
 * built-ins, and within a company; a custom role never reuses a built-in key.
 */
@Entity('role')
@Index('UQ_role_company_key', ['companyId', 'key'], {
  unique: true,
  where: '"company_id" IS NOT NULL',
})
@Index('UQ_role_template_key', ['key'], {
  unique: true,
  where: '"company_id" IS NULL',
})
@Check('CHK_role_scope', oneOf('scope', VALUES.roleScope))
@Check('CHK_role_kind', oneOf('kind', VALUES.roleKind))
export class RoleEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'varchar', length: 60 }) key!: string;
  @Column({ type: 'varchar', length: 120 }) label!: string;
  @Column({ type: 'varchar', length: 60 }) shortLabel!: string;
  @Column({ type: 'text', default: '' }) description!: string;
  @Column({ type: 'varchar', length: 60, default: 'dashboard' }) home!: string;
  @Column({ type: 'varchar', length: 20, default: 'practice' })
  scope!: RoleScope;
  @Column({ type: 'varchar', length: 10, default: 'operator' }) kind!: RoleKind;
  @Column({ type: 'boolean', default: false }) builtIn!: boolean;
  @OneToMany(() => RolePermissionEntity, (rp) => rp.role, { cascade: true })
  permissions!: RolePermissionEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('role_permission')
export class RolePermissionEntity {
  @PrimaryColumn({ type: 'uuid' }) roleId!: string;
  @PrimaryColumn({ type: 'varchar', length: 80 }) permissionKey!: string;
  @ManyToOne(() => RoleEntity, (r) => r.permissions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'role_id' })
  role!: RoleEntity;
  @ManyToOne(() => PermissionEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'permission_key' })
  permission!: PermissionEntity;
}

/**
 * A sign-in account. Its practice, technician and provider must belong to the user's own company:
 * the foreign keys include `company_id`, so the database refuses a link into another company.
 */
@Entity('app_user')
@Unique('UQ_app_user_id_company', ['id', 'companyId'])
@Check('CHK_app_user_status', oneOf('status', VALUES.userStatus))
@Check(
  'CHK_app_user_licence_profession',
  oneOf('licence_profession', VALUES.licenceProfession),
)
export class UserEntity {
  @PrimaryUuid() id!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 254 })
  email!: string;
  /** Null only for Super Admins, who belong to the platform. */
  @Index('IDX_app_user_company')
  @UuidColumn({ nullable: true })
  companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'varchar', length: 200, select: false })
  passwordHash!: string;
  @Column({ type: 'varchar', length: 80 }) firstName!: string;
  @Column({ type: 'varchar', length: 80 }) lastName!: string;
  @Column({ type: 'varchar', length: 40, default: '' }) phone!: string;
  @Column({ type: 'varchar', length: 40, default: '' }) officePhone!: string;
  @Column({ type: 'varchar', length: 10, default: '' }) officeExt!: string;
  @Index() @UuidColumn() roleId!: string;
  @ManyToOne(() => RoleEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'role_id' })
  role!: RoleEntity;
  @Column({ type: 'varchar', length: 120, default: '' }) title!: string;
  @Column({ type: 'varchar', length: 40, default: '' }) state!: string;
  @Column({ type: 'varchar', length: 80, default: '' }) city!: string;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status!:
    'active' | 'inactive';
  @Index() @UuidColumn({ nullable: true }) practiceId!: string | null;
  @ManyToOne(() => PracticeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'practice_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  practice!: PracticeEntity | null;
  @Index({ unique: true, where: '"referring_provider_id" IS NOT NULL' })
  @UuidColumn({ nullable: true })
  referringProviderId!: string | null;
  @ManyToOne(() => ReferringProviderEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'referring_provider_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  referringProvider!: ReferringProviderEntity | null;
  @Index({ unique: true, where: '"technician_id" IS NOT NULL' })
  @UuidColumn({ nullable: true })
  technicianId!: string | null;
  @ManyToOne(() => TechnicianEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'technician_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  technician!: TechnicianEntity | null;
  /** Diagone locations this user works at (scope `location`); one of them may be primary. */
  @OneToMany(() => UserLocationEntity, (l) => l.user)
  locations!: UserLocationEntity[];
  @Column({ type: 'boolean', default: false }) mfaRequired!: boolean;
  @Column({ type: 'int', default: 0 }) failedLoginCount!: number;
  @Column({ type: 'timestamptz', nullable: true }) lockedUntil!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastLoginAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true })
  passwordChangedAt!: Date | null;
  /** Licence for signing reports as the lab's specialist (L3). All four are set together, or none. */
  @Column({ type: 'varchar', length: 16, nullable: true })
  licenceProfession!: LicenceProfession | null;
  @Column({ type: 'varchar', length: 40, nullable: true })
  licenceNumber!: string | null;
  @Column({ type: 'char', length: 2, nullable: true })
  licenceState!: string | null;
  @DateColumn({ nullable: true }) licenceExpiresOn!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A user's Diagone locations. Both foreign keys include `company_id`, so they share one company. */
@Entity('user_location')
@Index('UQ_user_location_primary', ['userId'], {
  unique: true,
  where: '"is_primary"',
})
export class UserLocationEntity {
  @PrimaryColumn({ type: 'uuid' }) userId!: string;
  @PrimaryColumn({ type: 'uuid' }) locationId!: string;
  @Index() @UuidColumn() companyId!: string;
  @Column({ type: 'boolean', default: false }) isPrimary!: boolean;
  @ManyToOne(() => UserEntity, (u) => u.locations, { onDelete: 'CASCADE' })
  @JoinColumn([
    { name: 'user_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  user!: UserEntity;
  @ManyToOne(() => DiagoneLocationEntity, { onDelete: 'RESTRICT' })
  @JoinColumn([
    { name: 'location_id', referencedColumnName: 'id' },
    { name: 'company_id', referencedColumnName: 'companyId' },
  ])
  location!: DiagoneLocationEntity;
}

@Entity('refresh_token')
export class RefreshTokenEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() userId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  /** Token family: reusing a rotated token revokes the whole family. A token log, so no foreign key. */
  @Index() @UuidColumn() familyId!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  tokenHash!: string;
  @Column({ type: 'timestamptz' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt!: Date | null;
  @UuidColumn({ nullable: true }) replacedBy!: string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) userAgent!:
    string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) ip!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

export type AuthTokenPurpose = 'invite' | 'reset';

/** One-time link token: an invitation, or a password reset. Only the hash is stored. */
@Entity('auth_token')
@Check('CHK_auth_token_purpose', oneOf('purpose', VALUES.authTokenPurpose))
export class AuthTokenEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() userId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  @Column({ type: 'varchar', length: 10 }) purpose!: AuthTokenPurpose;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  tokenHash!: string;
  @Column({ type: 'timestamptz' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) usedAt!: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}
