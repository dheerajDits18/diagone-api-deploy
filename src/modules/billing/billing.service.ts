import { randomBytes } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In, IsNull } from 'typeorm';
import type { Invoice, InvoiceStatus } from '../../contracts/domain';
import type { AuthUser } from '../../common/auth-user';
import { badRequest, conflict, notFound } from '../../common/errors';
import { newId } from '../../common/utils/ids';
import { AccessPolicyService } from '../../core/access-policy.service';
import { AuditService } from '../../core/audit.service';
import {
  BundleRuleEntity,
  InvoiceEntity,
  InvoiceLineEntity,
  OrderEntity,
  PanelEntryEntity,
  PatientEntity,
  PracticeEntity,
  TestTypeEntity,
} from '../../database/entities';
import { OrderStore } from '../orders/services/order-store.service';

export function invoiceDto(i: InvoiceEntity): Invoice {
  return {
    id: i.id,
    practiceId: i.practiceId,
    periodStart: i.periodStart,
    periodEnd: i.periodEnd,
    ...(i.issuedAt ? { issuedAt: i.issuedAt.toISOString() } : {}),
    status: i.status,
    lines: [...(i.lines ?? [])]
      .sort((a, b) => a.lineNo - b.lineNo)
      .map((l) => ({
        orderId: l.orderId,
        patientLabel: l.patientLabel,
        testId: l.testId,
        cpt: l.cpt,
        serviceDate: l.serviceDate,
        amount: l.amount,
      })),
    ...(i.settledNote ? { settledNote: i.settledNote } : {}),
  };
}

const patientLabel = (p: PatientEntity) => `${p.firstName[0]}. ${p.lastName}`;

const ALLOWED: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['issued', 'void'],
  issued: ['settled_offline', 'void'],
  settled_offline: [],
  void: [],
};

/** Superbills and invoices (FR-17). Payments are settled offline. */
@Injectable()
export class BillingService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly audit: AuditService,
    private readonly access: AccessPolicyService,
  ) {}

  async list(practiceId?: string): Promise<Invoice[]> {
    const rows = await this.ds
      .getRepository(InvoiceEntity)
      .find({
        where: practiceId ? { practiceId } : {},
        relations: { lines: true },
        order: { periodStart: 'DESC', id: 'ASC' },
      });
    return rows.map(invoiceDto);
  }

  async get(id: string): Promise<Invoice> {
    const row = await this.ds
      .getRepository(InvoiceEntity)
      .findOne({ where: { id }, relations: { lines: true } });
    if (!row) throw notFound('Invoice');
    return invoiceDto(row);
  }

  /** One line per performed test on not-yet-invoiced orders with a visit in the period. */
  async generate(
    user: AuthUser,
    practiceId: string,
    periodStart: string,
    periodEnd: string,
  ): Promise<Invoice> {
    if (periodEnd < periodStart)
      throw badRequest(
        'VALIDATION_FAILED',
        'periodEnd must be on or after periodStart.',
      );
    const id = await this.ds.transaction(async (m) => {
      const practice = await m
        .getRepository(PracticeEntity)
        .findOne({ where: { id: practiceId } });
      if (!practice) throw notFound('Practice');
      const orders = await m
        .getRepository(OrderEntity)
        .createQueryBuilder('o')
        .innerJoinAndSelect('o.appointment', 'a')
        .innerJoinAndSelect('o.tests', 't')
        .setLock('pessimistic_write', undefined, ['o'])
        .where('o.practiceId = :practiceId', { practiceId })
        .andWhere('o.invoiceId IS NULL')
        .andWhere('a.date BETWEEN :from AND :to', {
          from: periodStart,
          to: periodEnd,
        })
        .andWhere("t.status = 'performed'")
        .getMany();
      if (!orders.length)
        throw conflict(
          'ORDER_INVALID_STATE',
          'No performed tests to invoice in that period.',
        );
      const [patients, panel, tests] = await Promise.all([
        m
          .getRepository(PatientEntity)
          .find({ where: { id: In(orders.map((o) => o.patientId)) } }),
        m.getRepository(PanelEntryEntity).find({ where: { practiceId } }),
        m.getRepository(TestTypeEntity).find(),
      ]);
      const invId = newId();
      const invNumber = `INV-${periodStart.slice(0, 7)}-${practice.name
        .replace(/[^A-Za-z]/g, '')
        .slice(0, 3)
        .toUpperCase()}-${randomBytes(2).toString('hex').toUpperCase()}`;
      const lines: Partial<InvoiceLineEntity>[] = [];
      for (const o of orders) {
        const p = patients.find((x) => x.id === o.patientId)!;
        for (const t of o.tests
          .filter((x) => x.status === 'performed')
          .sort((a, b) => a.position - b.position)) {
          lines.push({
            id: newId(),
            invoiceId: invId,
            lineNo: lines.length + 1,
            orderId: o.id,
            patientLabel: patientLabel(p),
            testId: t.testId,
            cpt: tests.find((x) => x.id === t.testId)?.cpt ?? '',
            serviceDate: o.appointment!.date,
            amount: panel.find((x) => x.testId === t.testId)?.price ?? 0,
          });
        }
      }
      await m
        .getRepository(InvoiceEntity)
        .insert({
          id: invId,
          number: invNumber,
          companyId: practice.companyId,
          practiceId,
          periodStart,
          periodEnd,
          status: 'draft',
          issuedAt: null,
          settledNote: null,
        });
      await m.getRepository(InvoiceLineEntity).insert(lines);
      for (const o of orders)
        await m
          .getRepository(OrderEntity)
          .update(o.id, {
            invoiceId: invId,
            ...(o.status === 'delivered' ? { status: 'closed' as const } : {}),
          });
      await this.audit.log(
        user,
        {
          category: 'billing',
          action: 'Invoice generated',
          detail: `${invNumber} for ${practice.name}: ${lines.length} line(s).`,
          entityId: invId,
        },
        m,
      );
      return invId;
    });
    return this.get(id);
  }

  async setStatus(
    user: AuthUser,
    id: string,
    status: InvoiceStatus,
    note?: string,
  ): Promise<Invoice> {
    const inv = await this.ds
      .getRepository(InvoiceEntity)
      .findOne({ where: { id } });
    if (!inv) throw notFound('Invoice');
    if (!ALLOWED[inv.status].includes(status))
      throw conflict(
        'ORDER_INVALID_STATE',
        `An invoice that is ${inv.status} cannot become ${status}.`,
      );
    await this.ds.transaction(async (m) => {
      await m
        .getRepository(InvoiceEntity)
        .update(id, {
          status,
          ...(status === 'issued' ? { issuedAt: new Date() } : {}),
          ...(note ? { settledNote: note } : {}),
        });
      if (status === 'void')
        await m
          .getRepository(OrderEntity)
          .update({ invoiceId: id }, { invoiceId: null });
      await this.audit.log(
        user,
        {
          category: 'billing',
          action: `Invoice ${status.replace('_', ' ')}`,
          detail: note ?? id,
          entityId: id,
        },
        m,
      );
    });
    return this.get(id);
  }

  async exportCsv(id: string): Promise<string> {
    const inv = await this.get(id);
    const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const rows = [
      [
        'Invoice',
        'Order',
        'Patient',
        'Test',
        'CPT',
        'Service date',
        'Amount (USD)',
      ],
      ...inv.lines.map((l) => [
        inv.id,
        l.orderId,
        l.patientLabel,
        l.testId,
        l.cpt,
        l.serviceDate,
        (l.amount / 100).toFixed(2),
      ]),
    ];
    const total = inv.lines.reduce((s, l) => s + l.amount, 0);
    rows.push(['', '', '', '', '', 'Total', (total / 100).toFixed(2)]);
    return rows.map((r) => r.map(esc).join(',')).join('\r\n');
  }

  /** Superbill: performed tests priced from the practice panel, with bundle rules applied. */
  async superbill(user: AuthUser, store: OrderStore, orderId: string) {
    const o = await store.load(this.ds.manager, user, orderId);
    const [panel, bundles, tests] = await Promise.all([
      this.ds
        .getRepository(PanelEntryEntity)
        .find({ where: { practiceId: o.practiceId } }),
      this.ds
        .getRepository(BundleRuleEntity)
        .find({ where: { practiceId: o.practiceId, isActive: true } }),
      this.ds.getRepository(TestTypeEntity).find(),
    ]);
    const performed = o.tests.filter((t) => t.status === 'performed');
    const cptOf = (testId: string) =>
      tests.find((t) => t.id === testId)?.cpt ?? '';
    let remaining = performed.map((t) => ({
      orderTestId: t.id,
      testId: t.testId,
      cpt: cptOf(t.testId),
      amount: panel.find((p) => p.testId === t.testId)?.price ?? 0,
    }));
    const lines: {
      cpts: string[];
      billAs: string;
      description: string;
      amount: number;
      orderTestIds: string[];
      bundleId?: string;
    }[] = [];
    for (const b of bundles) {
      if (b.whenCpts.every((c) => remaining.some((r) => r.cpt === c))) {
        const used = b.whenCpts.map((c) => remaining.find((r) => r.cpt === c)!);
        remaining = remaining.filter((r) => !used.includes(r));
        lines.push({
          cpts: b.whenCpts,
          billAs: b.billAsCpt,
          description: b.name,
          amount: b.price,
          orderTestIds: used.map((u) => u.orderTestId),
          bundleId: b.id,
        });
      }
    }
    for (const r of remaining)
      lines.push({
        cpts: [r.cpt],
        billAs: r.cpt,
        description: tests.find((t) => t.id === r.testId)?.name ?? r.testId,
        amount: r.amount,
        orderTestIds: [r.orderTestId],
      });
    return {
      orderId: o.id,
      icd10: o.diagnosisCodes,
      serviceDate: o.appointment?.date ?? null,
      lines,
      total: lines.reduce((s, l) => s + l.amount, 0),
    };
  }

  hasOrders(practiceId: string) {
    return this.ds
      .getRepository(OrderEntity)
      .exists({ where: { practiceId, invoiceId: IsNull() } });
  }
}
