import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  OneToMany,
  PrimaryColumn,
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  GroupPermission,
  ModulePermission,
  UserRole,
} from '../../contracts/domain';
import type {
  PermissionAppliesTo,
  RoleKind,
  RoleScope,
} from '../../contracts/rbac';

export type CompanyStatus = 'active' | 'suspended';

/**
 * An operator: the company that buys Diagone. Every user (except Super Admins), role, practice,
 * location, technician, provider, patient and order belongs to exactly one company.
 */
@Entity('company')
export class CompanyEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  /** Lower-cased, trimmed name: keeps names unique regardless of case. */
  @Index('UQ_company_name_key', { unique: true })
  @Column({ type: 'varchar', length: 160 })
  nameKey!: string;
  @Column({ type: 'varchar', length: 12, default: 'active' })
  status!: CompanyStatus;
  @Column({ type: 'varchar', length: 40, nullable: true }) createdBy!:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** Permission catalog. Built-in keys are enforced by the API; a Super Admin can add custom keys. `appliesTo` says which role kinds may hold it. */
@Entity('permission')
export class PermissionEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 }) key!: string;
  @Column({ type: 'varchar', length: 60 }) module!: string;
  @Column({ type: 'varchar', length: 120 }) label!: string;
  @Column({ type: 'text', default: '' }) description!: string;
  @Column({ type: 'boolean', default: false }) builtIn!: boolean;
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
export class RoleEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) companyId!:
    string | null;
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
  @PrimaryColumn({ type: 'varchar', length: 40 }) roleId!: string;
  @PrimaryColumn({ type: 'varchar', length: 80 }) permissionKey!: string;
  @ManyToOne(() => RoleEntity, (r) => r.permissions, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'role_id' })
  role!: RoleEntity;
  @ManyToOne(() => PermissionEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'permission_key' })
  permission!: PermissionEntity;
}

@Entity('app_user')
export class UserEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 254 })
  email!: string;
  /** Null only for Super Admins, who belong to the platform. */
  @Index('IDX_app_user_company')
  @Column({ type: 'varchar', length: 40, nullable: true })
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
  @Index() @Column({ type: 'varchar', length: 40 }) roleId!: string;
  @ManyToOne(() => RoleEntity)
  @JoinColumn({ name: 'role_id' })
  role!: RoleEntity;
  /** Diagone staff job role shown on the Users screen (null for practice-side users). */
  @Column({ type: 'varchar', length: 20, nullable: true })
  staffRole!: UserRole | null;
  @Column({ type: 'varchar', length: 120, default: '' }) title!: string;
  @Column({ type: 'varchar', length: 40, default: '' }) state!: string;
  @Column({ type: 'varchar', length: 80, default: '' }) city!: string;
  @Column({ type: 'varchar', length: 10, default: 'active' }) status!:
    'active' | 'inactive';
  @Index()
  @Column({ type: 'varchar', length: 40, nullable: true })
  practiceId!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true, unique: true })
  referringProviderId!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true, unique: true })
  technicianId!: string | null;
  @Column({ type: 'text', array: true, default: '{}' }) locationIds!: string[];
  @Column({ type: 'varchar', length: 40, nullable: true }) primaryLocationId!:
    string | null;
  @Column({ type: 'boolean', default: false }) mfaRequired!: boolean;
  @Column({ type: 'int', default: 0 }) failedLoginCount!: number;
  @Column({ type: 'timestamptz', nullable: true }) lockedUntil!: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) lastLoginAt!: Date | null;
  @Column({ type: 'timestamptz', nullable: true })
  passwordChangedAt!: Date | null;
  @OneToMany(() => UserGroupMemberEntity, (m) => m.user)
  groups!: UserGroupMemberEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('refresh_token')
export class RefreshTokenEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) userId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  /** Token family: reusing a rotated token revokes the whole family. */
  @Index() @Column({ type: 'varchar', length: 40 }) familyId!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  tokenHash!: string;
  @Column({ type: 'timestamptz' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt!: Date | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) replacedBy!:
    string | null;
  @Column({ type: 'varchar', length: 300, nullable: true }) userAgent!:
    string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) ip!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('password_reset_token')
export class PasswordResetTokenEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) userId!: string;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 64 })
  tokenHash!: string;
  @Column({ type: 'timestamptz' }) expiresAt!: Date;
  @Column({ type: 'timestamptz', nullable: true }) usedAt!: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('user_group')
export class UserGroupEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index('IDX_user_group_company')
  @Column({ type: 'varchar', length: 40 })
  companyId!: string;
  @Column({ type: 'varchar', length: 120 }) name!: string;
  /** Region / State / Practice / Location include-exclude rules (exclude wins). */
  @Column({ type: 'jsonb', default: () => "'[]'" })
  permissions!: GroupPermission[];
  @OneToMany(() => UserGroupMemberEntity, (m) => m.group)
  members!: UserGroupMemberEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('user_group_member')
export class UserGroupMemberEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) groupId!: string;
  @PrimaryColumn({ type: 'varchar', length: 40 }) userId!: string;
  @ManyToOne(() => UserGroupEntity, (g) => g.members, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'group_id' })
  group!: UserGroupEntity;
  @ManyToOne(() => UserEntity, (u) => u.groups, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
}

/** Module CRUD matrix per job role (Users > Roles screen). */
@Entity('role_matrix')
export class RoleMatrixEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) companyId!: string;
  @PrimaryColumn({ type: 'varchar', length: 60 }) roleName!: string;
  @Column({ type: 'jsonb' }) modules!: ModulePermission[];
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}
