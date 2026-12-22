import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, OneToMany, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import type { AuditCategory, Course, IntakeItem, InvoiceStatus, MessageThread, SlotConfig } from '../../contracts/domain';

@Entity('intake_item')
@Index(['status', 'receivedAt'])
export class IntakeItemEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 6 }) channel!: IntakeItem['channel'];
  @Column({ type: 'varchar', length: 254 }) fromAddress!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) matchedPracticeId!: string | null;
  @Column({ type: 'timestamptz' }) receivedAt!: Date;
  @Column({ type: 'int' }) pages!: number;
  @Column({ type: 'varchar', length: 300 }) subject!: string;
  @Column({ type: 'varchar', length: 12, default: 'other' }) tag!: IntakeItem['tag'];
  @Column({ type: 'varchar', length: 20, default: 'new' }) status!: IntakeItem['status'];
  @Column({ type: 'jsonb' }) extracted!: IntakeItem['extracted'];
  @Column({ type: 'varchar', length: 20, nullable: true }) orderId!: string | null;
  @Column({ type: 'text', nullable: true }) deletedReason!: string | null;
  /** Original fax/email/EMR document in object storage. */
  @Column({ type: 'varchar', length: 300, nullable: true }) originalKey!: string | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
  @UpdateDateColumn({ type: 'timestamptz' }) updatedAt!: Date;
}

@Entity('invoice')
export class InvoiceEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) practiceId!: string;
  @Column({ type: 'varchar', length: 10 }) periodStart!: string;
  @Column({ type: 'varchar', length: 10 }) periodEnd!: string;
  @Column({ type: 'timestamptz', nullable: true }) issuedAt!: Date | null;
  @Column({ type: 'varchar', length: 16, default: 'draft' }) status!: InvoiceStatus;
  @Column({ type: 'text', nullable: true }) settledNote!: string | null;
  @OneToMany(() => InvoiceLineEntity, (l) => l.invoice, { cascade: true }) lines!: InvoiceLineEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('invoice_line')
export class InvoiceLineEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'varchar', length: 40 }) invoiceId!: string;
  @ManyToOne(() => InvoiceEntity, (i) => i.lines, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'invoice_id' }) invoice!: InvoiceEntity;
  @Column({ type: 'int' }) lineNo!: number;
  @Column({ type: 'varchar', length: 20 }) orderId!: string;
  @Column({ type: 'varchar', length: 60 }) patientLabel!: string;
  @Column({ type: 'varchar', length: 40 }) testId!: string;
  @Column({ type: 'varchar', length: 10 }) cpt!: string;
  @Column({ type: 'varchar', length: 10 }) serviceDate!: string;
  @Column({ type: 'int' }) amount!: number;
}

/** Append-only audit trail. */
@Entity('audit_event')
@Index(['category', 'at'])
export class AuditEventEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Index() @Column({ type: 'timestamptz' }) at!: Date;
  /** Null for platform events (Super Admin actions, sign-in system events). */
  @Index('IDX_audit_event_company') @Column({ type: 'varchar', length: 40, nullable: true }) companyId!: string | null;
  @Column({ type: 'varchar', length: 40, nullable: true }) actorUserId!: string | null;
  @Column({ type: 'varchar', length: 120 }) actorName!: string;
  @Column({ type: 'varchar', length: 60 }) actorRole!: string;
  @Column({ type: 'varchar', length: 16 }) category!: AuditCategory;
  @Column({ type: 'varchar', length: 120 }) action!: string;
  @Index() @Column({ type: 'varchar', length: 40, nullable: true }) entityId!: string | null;
  @Column({ type: 'text' }) detail!: string;
  @Column({ type: 'boolean', default: false }) sensitive!: boolean;
  @Column({ type: 'varchar', length: 64, nullable: true }) ipAddress!: string | null;
  @Column({ type: 'varchar', length: 64, nullable: true }) requestId!: string | null;
}

@Entity('notification')
export class NotificationEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  /** Role keys that see this notification. */
  @Column({ type: 'text', array: true }) audience!: string[];
  @Column({ type: 'varchar', length: 40, nullable: true }) userId!: string | null;
  @Column({ type: 'varchar', length: 200 }) title!: string;
  @Column({ type: 'text' }) body!: string;
  @Column({ type: 'varchar', length: 120, nullable: true }) route!: string | null;
  @Column({ type: 'varchar', length: 20, nullable: true }) orderId!: string | null;
  @Index() @Column({ type: 'timestamptz' }) at!: Date;
  @OneToMany(() => NotificationReadEntity, (r) => r.notification) reads!: NotificationReadEntity[];
}

@Entity('notification_read')
export class NotificationReadEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) notificationId!: string;
  @PrimaryColumn({ type: 'varchar', length: 40 }) userId!: string;
  @ManyToOne(() => NotificationEntity, (n) => n.reads, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'notification_id' }) notification!: NotificationEntity;
  @CreateDateColumn({ type: 'timestamptz' }) readAt!: Date;
}

@Entity('task')
@Index(['done', 'due'])
export class TaskEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'text', array: true }) audience!: string[];
  @Column({ type: 'varchar', length: 40, nullable: true }) assigneeId!: string | null;
  @Column({ type: 'varchar', length: 200 }) title!: string;
  @Column({ type: 'varchar', length: 20, nullable: true }) orderId!: string | null;
  @Column({ type: 'varchar', length: 40, default: 'general' }) kind!: string;
  @Column({ type: 'varchar', length: 10 }) due!: string;
  @Column({ type: 'boolean', default: false }) done!: boolean;
  @Column({ type: 'timestamptz', nullable: true }) completedAt!: Date | null;
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('message_thread')
export class MessageThreadEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 200 }) subject!: string;
  @Column({ type: 'varchar', length: 160 }) counterpart!: string;
  @Column({ type: 'varchar', length: 10 }) counterpartKind!: MessageThread['counterpartKind'];
  @Column({ type: 'varchar', length: 20, nullable: true }) orderId!: string | null;
  @Column({ type: 'text', array: true }) audience!: string[];
  @OneToMany(() => MessageItemEntity, (m) => m.thread, { cascade: true }) messages!: MessageItemEntity[];
  @CreateDateColumn({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('message')
@Index(['threadId', 'at'])
export class MessageItemEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 40 }) threadId!: string;
  @ManyToOne(() => MessageThreadEntity, (t) => t.messages, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'thread_id' }) thread!: MessageThreadEntity;
  @Column({ type: 'varchar', length: 120 }) fromName!: string;
  @Column({ type: 'varchar', length: 40, nullable: true }) fromUserId!: string | null;
  /** Role key of the sender; seeded messages use it to work out `mine`. */
  @Column({ type: 'varchar', length: 60, nullable: true }) fromRole!: string | null;
  @Column({ type: 'text' }) body!: string;
  @Column({ type: 'timestamptz' }) at!: Date;
}

@Entity('thread_read')
export class ThreadReadEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) threadId!: string;
  @PrimaryColumn({ type: 'varchar', length: 40 }) userId!: string;
  @Column({ type: 'timestamptz' }) lastReadAt!: Date;
}

@Entity('course')
export class CourseEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 200 }) name!: string;
  @Column({ type: 'text' }) description!: string;
  @Column({ type: 'varchar', length: 255 }) contentFile!: string;
  @Column({ type: 'varchar', length: 10, default: 'none' }) cover!: Course['cover'];
  @Column({ type: 'text', array: true }) audience!: string[];
  @Column({ type: 'boolean', default: true }) isActive!: boolean;
  @Column({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('course_progress')
export class CourseProgressEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) courseId!: string;
  @PrimaryColumn({ type: 'varchar', length: 40 }) userId!: string;
  @CreateDateColumn({ type: 'timestamptz' }) completedAt!: Date;
}

@Entity('slot_config')
export class SlotConfigEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) id!: string;
  @Column({ type: 'varchar', length: 40 }) locationId!: string;
  @Column({ type: 'varchar', length: 10 }) occurrence!: SlotConfig['occurrence'];
  @Column({ type: 'varchar', length: 10 }) startDate!: string;
  @Column({ type: 'varchar', length: 10 }) endDate!: string;
  @Column({ type: 'text', array: true }) windows!: string[];
  @Column({ type: 'timestamptz' }) createdAt!: Date;
}

@Entity('app_setting')
export class AppSettingEntity {
  @PrimaryColumn({ type: 'varchar', length: 80 }) key!: string;
  @Column({ type: 'jsonb' }) value!: unknown;
}

/** Monotonic counters (order numbers, MRNs), incremented atomically. */
@Entity('counter')
export class CounterEntity {
  @PrimaryColumn({ type: 'varchar', length: 40 }) key!: string;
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
