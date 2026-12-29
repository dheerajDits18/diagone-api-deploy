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
  UpdateDateColumn,
  VersionColumn,
} from 'typeorm';
import type {
  AuditCategory,
  Course,
  IntakeItem,
  InvoiceStatus,
  MessageThread,
  SlotConfig,
} from '../../contracts/domain';
import { TestTypeEntity } from './catalog.entity';
import { DateColumn, PrimaryUuid, UuidColumn, VALUES, oneOf } from './columns';
import { CompanyEntity, UserEntity } from './identity.entity';
import { OrderEntity } from './order.entity';
import { DiagoneLocationEntity, PracticeEntity } from './practice.entity';

/** Fax and email inbox (intake is closed, D4). Each item belongs to one company. */
@Entity('intake_item')
@Index(['status', 'receivedAt'])
@Check('CHK_intake_item_channel', oneOf('channel', VALUES.intakeChannel))
@Check('CHK_intake_item_tag', oneOf('tag', VALUES.intakeTag))
@Check('CHK_intake_item_status', oneOf('status', VALUES.intakeStatus))
export class IntakeItemEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 6 }) channel!: IntakeItem['channel'];
  @Column({ type: 'varchar', length: 254 }) fromAddress!: string;
  @UuidColumn({ nullable: true }) matchedPracticeId!: string | null;
  @ManyToOne(() => PracticeEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'matched_practice_id' })
  matchedPractice!: PracticeEntity | null;
  @Column({ type: 'timestamptz' }) receivedAt!: Date;
  @Column({ type: 'int' }) pages!: number;
  @Column({ type: 'varchar', length: 300 }) subject!: string;
  @Column({ type: 'varchar', length: 12, default: 'other' })
  tag!: IntakeItem['tag'];
  @Column({ type: 'varchar', length: 20, default: 'new' })
  status!: IntakeItem['status'];
  @Column({ type: 'jsonb' }) extracted!: IntakeItem['extracted'];
  @UuidColumn({ nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity | null;
  @Column({ type: 'text', nullable: true }) deletedReason!: string | null;
  /** Original fax/email/EMR document in object storage. */
  @Column({ type: 'varchar', length: 300, nullable: true }) originalKey!:
    string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

/** A practice's invoice (billing is closed, D4). `number` is the readable code. */
@Entity('invoice')
@Check('CHK_invoice_status', oneOf('status', VALUES.invoiceStatus))
export class InvoiceEntity {
  @PrimaryUuid() id!: string;
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 40 })
  number!: string;
  @Index() @UuidColumn() companyId!: string;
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
  @DateColumn() periodStart!: string;
  @DateColumn() periodEnd!: string;
  @Column({ type: 'timestamptz', nullable: true }) issuedAt!: Date | null;
  @Column({ type: 'varchar', length: 16, default: 'draft' })
  status!: InvoiceStatus;
  @Column({ type: 'text', nullable: true }) settledNote!: string | null;
  @OneToMany(() => InvoiceLineEntity, (l) => l.invoice, { cascade: true })
  lines!: InvoiceLineEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
  @VersionColumn() version!: number;
}

@Entity('invoice_line')
export class InvoiceLineEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() invoiceId!: string;
  @ManyToOne(() => InvoiceEntity, (i) => i.lines, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'invoice_id' })
  invoice!: InvoiceEntity;
  @Column({ type: 'int' }) lineNo!: number;
  @Index() @UuidColumn() orderId!: string;
  @ManyToOne(() => OrderEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity;
  @Column({ type: 'varchar', length: 60 }) patientLabel!: string;
  @UuidColumn() testId!: string;
  @ManyToOne(() => TestTypeEntity, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'test_id' })
  test!: TestTypeEntity;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @DateColumn() serviceDate!: string;
  @Column({ type: 'int' }) amount!: number;
}

/**
 * Append-only audit trail (a trigger refuses UPDATE and DELETE). Deliberately no foreign keys:
 * the trail must outlive the users, companies and records it names. `entityId` may be any key.
 */
@Entity('audit_event')
@Index(['category', 'at'])
@Index('IDX_audit_event_company_at', ['companyId', 'at'])
@Check('CHK_audit_event_category', oneOf('category', VALUES.auditCategory))
export class AuditEventEntity {
  @PrimaryUuid() id!: string;
  @Index() @Column({ type: 'timestamptz' }) at!: Date;
  /** Null for platform events (Super Admin actions, sign-in system events). */
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @UuidColumn({ nullable: true }) actorUserId!: string | null;
  @Column({ type: 'varchar', length: 120 }) actorName!: string;
  @Column({ type: 'varchar', length: 60 }) actorRole!: string;
  @Column({ type: 'varchar', length: 16 }) category!: AuditCategory;
  @Column({ type: 'varchar', length: 120 }) action!: string;
  @Index() @Column({ type: 'varchar', length: 80, nullable: true }) entityId!:
    string | null;
  @Column({ type: 'text' }) detail!: string;
  @Column({ type: 'boolean', default: false }) sensitive!: boolean;
  @Column({ type: 'varchar', length: 64, nullable: true }) ipAddress!:
    string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) requestId!:
    string | null;
}

/** In-app notification. `companyId` null means a platform notification (Super Admins). */
@Entity('notification')
@Index('IDX_notification_company_at', ['companyId', 'at'])
export class NotificationEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  /** Role keys that see this notification, within its company. */
  @Column({ type: 'text', array: true }) audience!: string[];
  @UuidColumn({ nullable: true }) userId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity | null;
  @Column({ type: 'varchar', length: 200 }) title!: string;
  @Column({ type: 'text' }) body!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) route!:
    string | null;
  @UuidColumn({ nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity | null;
  @Index() @Column({ type: 'timestamptz' }) at!: Date;
  @OneToMany(() => NotificationReadEntity, (r) => r.notification)
  reads!: NotificationReadEntity[];
}

@Entity('notification_read')
export class NotificationReadEntity {
  @PrimaryColumn({ type: 'uuid' }) notificationId!: string;
  @PrimaryColumn({ type: 'uuid' }) userId!: string;
  @ManyToOne(() => NotificationEntity, (n) => n.reads, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'notification_id' })
  notification!: NotificationEntity;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  @CreateDateColumn({ type: 'timestamptz' }) readAt!: Date;
}

/** Work item (tasks are closed, D4). `companyId` null means a platform task. */
@Entity('task')
@Index(['done', 'due'])
@Index('IDX_task_company_done_due', ['companyId', 'done', 'due'])
export class TaskEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn({ nullable: true }) companyId!: string | null;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity | null;
  @Column({ type: 'text', array: true }) audience!: string[];
  @UuidColumn({ nullable: true }) assigneeId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'assignee_id' })
  assignee!: UserEntity | null;
  @Column({ type: 'varchar', length: 200 }) title!: string;
  @UuidColumn({ nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity | null;
  @Column({ type: 'varchar', length: 40, default: 'general' }) kind!: string;
  @DateColumn() due!: string;
  @Column({ type: 'boolean', default: false }) done!: boolean;
  @Column({ type: 'timestamptz', nullable: true }) completedAt!: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Message thread (messages are closed, D4). Each thread belongs to one company. */
@Entity('message_thread')
@Check(
  'CHK_message_thread_counterpart_kind',
  oneOf('counterpart_kind', VALUES.counterpartKind),
)
export class MessageThreadEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() companyId!: string;
  @ManyToOne(() => CompanyEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'company_id' })
  company!: CompanyEntity;
  @Column({ type: 'varchar', length: 200 }) subject!: string;
  @Column({ type: 'varchar', length: 160 }) counterpart!: string;
  @Column({ type: 'varchar', length: 10 })
  counterpartKind!: MessageThread['counterpartKind'];
  @UuidColumn({ nullable: true }) orderId!: string | null;
  @ManyToOne(() => OrderEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order!: OrderEntity | null;
  @Column({ type: 'text', array: true }) audience!: string[];
  @OneToMany(() => MessageItemEntity, (m) => m.thread, { cascade: true })
  messages!: MessageItemEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('message')
@Index(['threadId', 'at'])
export class MessageItemEntity {
  @PrimaryUuid() id!: string;
  @UuidColumn() threadId!: string;
  @ManyToOne(() => MessageThreadEntity, (t) => t.messages, {
    onDelete: 'CASCADE',
  })
  @JoinColumn({ name: 'thread_id' })
  thread!: MessageThreadEntity;
  @Column({ type: 'varchar', length: 120 }) fromName!: string;
  @UuidColumn({ nullable: true }) fromUserId!: string | null;
  @ManyToOne(() => UserEntity, { onDelete: 'SET NULL' })
  @JoinColumn({ name: 'from_user_id' })
  fromUser!: UserEntity | null;
  /** Role key of the sender; seeded messages use it to work out `mine`. */
  @Column({ type: 'varchar', length: 60, nullable: true }) fromRole!:
    string | null;
  @Column({ type: 'text' }) body!: string;
  @Column({ type: 'timestamptz' }) at!: Date;
}

@Entity('thread_read')
export class ThreadReadEntity {
  @PrimaryColumn({ type: 'uuid' }) threadId!: string;
  @PrimaryColumn({ type: 'uuid' }) userId!: string;
  @ManyToOne(() => MessageThreadEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'thread_id' })
  thread!: MessageThreadEntity;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  @Column({ type: 'timestamptz' }) lastReadAt!: Date;
}

/** Training course (closed, D4): platform content shared by every company. */
@Entity('course')
@Check('CHK_course_cover', oneOf('cover', VALUES.courseCover))
export class CourseEntity {
  @PrimaryUuid() id!: string;
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'varchar', length: 255 }) contentFile!: string;
  @Column({ type: 'varchar', length: 10, default: 'none' })
  cover!: Course['cover'];
  @Column({ type: 'text', array: true }) audience!: string[];
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('course_progress')
export class CourseProgressEntity {
  @PrimaryColumn({ type: 'uuid' }) courseId!: string;
  @PrimaryColumn({ type: 'uuid' }) userId!: string;
  @ManyToOne(() => CourseEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'course_id' })
  course!: CourseEntity;
  @ManyToOne(() => UserEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'user_id' })
  user!: UserEntity;
  @CreateDateColumn({ type: 'timestamptz' }) completedAt!: Date;
}

@Entity('slot_config')
@Check('CHK_slot_config_occurrence', oneOf('occurrence', VALUES.slotOccurrence))
export class SlotConfigEntity {
  @PrimaryUuid() id!: string;
  @Index() @UuidColumn() locationId!: string;
  @ManyToOne(() => DiagoneLocationEntity, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'location_id' })
  location!: DiagoneLocationEntity;
  @Column({ type: 'varchar', length: 10 })
  occurrence!: SlotConfig['occurrence'];
  @DateColumn() startDate!: string;
  @DateColumn() endDate!: string;
  @Column({ type: 'text', array: true }) windows!: string[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

/** Platform settings (holidays, decline reasons, CST options). Shared by every company; a company's own deadlines are in `company_deadline`. */
@Entity('app_setting')
export class AppSettingEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 }) key!: string;
  @Column({ type: 'jsonb' }) value!: unknown;
}

/**
 * Monotonic counters, incremented atomically. Keys are per company: `order:<companyId>`,
 * `mrn:<practiceId>`.
 */
@Entity('counter')
export class CounterEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 }) key!: string;
  @Column({ type: 'int' }) value!: number;
}

/** An uploaded file's bytes, kept in Postgres so they survive restarts and redeploys (B4). Read through StorageService only. */
@Entity('stored_file')
export class StoredFileEntity {
  @PrimaryColumn({ type: 'varchar', length: 300 }) key!: string;
  @Column({ type: 'bytea' }) data!: Buffer;
  @Column({ type: 'int' }) sizeBytes!: number;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}
