import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, In } from 'typeorm';
import type { Practice, ReferringProvider } from '../../contracts/domain';
import {
  companyOf,
  hasPermission,
  type AuthUser,
} from '../../common/auth-user';
import type { PageQueryDto } from '../../common/dto/pagination.dto';
import { badRequest, conflict, forbidden, notFound } from '../../common/errors';
import { Paged } from '../../common/interceptors/response.interceptor';
import { NO_ID, newId } from '../../common/utils/ids';
import {
  AccessPolicyService,
  companyKey,
} from '../../core/access-policy.service';
import { AuditService } from '../../core/audit.service';
import { StorageService } from '../../core/storage.service';
import { TestCatalogService, visibleTo } from '../../core/test-catalog.service';
import {
  BundleRuleEntity,
  DocumentEntity,
  PanelEntryEntity,
  PracticeContactEntity,
  PracticeEntity,
  PracticeLocationEntity,
  ReferringProviderEntity,
  TestTypeEntity,
  type DocumentKind,
} from '../../database/entities';
import { documentDto } from '../orders/order.mapper';
import type {
  BundleDto,
  ContactDto,
  CreatePracticeDto,
  ListProvidersQueryDto,
  PanelEntryPatchDto,
  PracticeLocationDto,
  ProviderDto,
  UpdatePracticeDto,
} from './practice.dto';

const RELATIONS = {
  locations: true,
  contacts: true,
  panel: true,
  bundles: true,
  documents: true,
} as const;

export function practiceDto(
  p: PracticeEntity,
  tests: TestTypeEntity[],
): Practice {
  const order = new Map(tests.map((t, i) => [t.id, i]));
  return {
    id: p.id,
    name: p.name,
    specialty: p.specialty,
    phone: p.phone,
    fax: p.fax,
    reportEmail: p.reportEmail,
    ...(p.website ? { website: p.website } : {}),
    ...(p.ptan ? { ptan: p.ptan } : {}),
    ...(p.taxId ? { taxId: p.taxId } : {}),
    ...(p.billingAddress ? { billingAddress: p.billingAddress } : {}),
    color: p.color,
    ...(p.transactionId ? { transactionId: p.transactionId } : {}),
    status: p.status,
    billingType: p.billingType,
    requiresTwoFactor: p.requiresTwoFactor,
    workingHours: p.workingHours,
    locations: [...(p.locations ?? [])]
      .sort((a, b) => +a.createdAt - +b.createdAt)
      .map((l) => ({
        id: l.id,
        name: l.name,
        address: {
          line1: l.addressLine1,
          city: l.city,
          state: l.state,
          zip: l.postalCode,
        },
        geo: { lat: l.lat, lng: l.lng },
      })),
    customPanel: [...(p.panel ?? [])]
      .sort((a, b) => (order.get(a.testId) ?? 99) - (order.get(b.testId) ?? 99))
      .map((e) => ({
        testId: e.testId,
        price: e.price,
        inPanel: e.inPanel,
        defaultSelected: e.defaultSelected,
      })),
    bundles: (p.bundles ?? [])
      .filter((b) => b.isActive)
      .map((b) => ({
        id: b.id,
        whenCpts: b.whenCpts,
        billAsCpt: b.billAsCpt,
        name: b.name,
        price: b.price,
      })),
    contacts: [...(p.contacts ?? [])]
      .sort((a, b) => +a.createdAt - +b.createdAt)
      .map((c) => ({
        id: c.id,
        name: c.name,
        email: c.email,
        phone: c.phone,
        locationId: c.locationId,
        role: c.role,
        title: c.title,
        status: c.status,
        notify: c.notify,
      })),
    documents: [...(p.documents ?? [])]
      .sort((a, b) => +a.uploadedAt - +b.uploadedAt)
      .map(documentDto),
  };
}

export function providerDto(r: ReferringProviderEntity): ReferringProvider {
  return {
    id: r.id,
    practiceId: r.practiceId,
    name: r.name,
    npi: r.npi,
    title: r.title,
    ...(r.email ? { email: r.email } : {}),
    ...(r.phone ? { phone: r.phone } : {}),
    ...(r.providerType ? { providerType: r.providerType } : {}),
  };
}

/** NPI check digit (Luhn over "80840" + first 9 digits). */
export function isValidNpi(npi: string): boolean {
  if (!/^\d{10}$/.test(npi)) return false;
  const digits = ('80840' + npi.slice(0, 9)).split('').map(Number);
  let sum = 0;
  for (let i = digits.length - 1, dbl = true; i >= 0; i--, dbl = !dbl) {
    let d = digits[i];
    if (dbl) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
  }
  return (10 - (sum % 10)) % 10 === Number(npi[9]);
}

@Injectable()
export class PracticesService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly access: AccessPolicyService,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
    private readonly catalog: TestCatalogService,
  ) {}

  private tests() {
    return this.ds
      .getRepository(TestTypeEntity)
      .find({ order: { createdAt: 'ASC' } });
  }

  async list(user: AuthUser, q: PageQueryDto): Promise<Paged<Practice>> {
    const company = companyKey(user);
    const where =
      user.scope === 'practice' && !user.isSuperAdmin
        ? { id: user.practiceId ?? NO_ID, companyId: company }
        : { companyId: company };
    const [[rows, total], tests] = await Promise.all([
      this.ds.getRepository(PracticeEntity).findAndCount({
        where,
        relations: RELATIONS,
        order: { name: 'ASC', id: 'ASC' },
        skip: q.offset,
        take: q.limit,
      }),
      this.tests(),
    ]);
    return new Paged(
      rows.map((p) => practiceDto(p, tests)),
      total,
      q.limit,
      q.offset,
    );
  }

  async get(user: AuthUser, id: string): Promise<Practice> {
    const p = this.access.assertPractice(
      user,
      await this.ds
        .getRepository(PracticeEntity)
        .findOne({ where: { id }, relations: RELATIONS }),
    );
    return practiceDto(p, await this.tests());
  }

  /** Practice admins edit their own practice; Diagone admins edit any. */
  private async assertCanEdit(
    user: AuthUser,
    practiceId: string,
  ): Promise<void> {
    this.access.assertPractice(
      user,
      await this.ds.getRepository(PracticeEntity).findOne({
        where: { id: practiceId },
        select: { id: true, companyId: true },
      }),
    );
    if (hasPermission(user, 'practice:admin')) return;
    if (
      hasPermission(user, 'practice:manage') &&
      user.practiceId === practiceId
    )
      return;
    throw forbidden('You cannot change this practice.');
  }

  async create(user: AuthUser, dto: CreatePracticeDto): Promise<Practice> {
    const id = newId();
    await this.ds.transaction(async (m) => {
      await m.getRepository(PracticeEntity).insert({
        id,
        companyId: companyOf(user),
        name: dto.name,
        specialty: dto.specialty,
        phone: dto.phone,
        fax: dto.fax,
        reportEmail: dto.reportEmail,
        website: dto.website ?? null,
        ptan: dto.ptan ?? null,
        taxId: dto.taxId ?? null,
        billingAddress: dto.billingAddress ?? null,
        color: dto.color ?? '#2563eb',
        transactionId: dto.transactionId ?? null,
        status: dto.status ?? 'onboarding',
        billingType: dto.billingType ?? 'by_test',
        requiresTwoFactor: dto.requiresTwoFactor ?? false,
        workingHours: dto.workingHours ?? {
          start: '08:00',
          end: '17:30',
          days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'],
        },
      });
      // The standard tests that are on start in the panel at list price 0 until pricing is set. The
      // company's own tests do not: the owner chooses the clinics for each one.
      const tests = (await this.catalog.list(m, companyOf(user)))
        .filter((t) => t.isOn && !t.test.companyId)
        .map((t) => t.test);
      if (tests.length)
        await m.getRepository(PanelEntryEntity).insert(
          tests.map((t) => ({
            id: newId(),
            practiceId: id,
            testId: t.id,
            price: 0,
            inPanel: true,
            defaultSelected: false,
          })),
        );
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Practice added',
          detail: dto.name,
          entityId: id,
        },
        m,
      );
    });
    return this.get(user, id);
  }

  async update(
    user: AuthUser,
    id: string,
    dto: UpdatePracticeDto,
  ): Promise<Practice> {
    await this.assertCanEdit(user, id);
    await this.ds.transaction(async (m) => {
      const p = await m
        .getRepository(PracticeEntity)
        .findOne({ where: { id }, lock: { mode: 'pessimistic_write' } });
      if (!p) throw notFound('Practice');
      if (dto.version !== undefined && dto.version !== p.version)
        throw conflict(
          'VERSION_CONFLICT',
          'Someone else changed this practice. Reload and try again.',
        );
      if (
        (dto.status || dto.billingType || dto.transactionId) &&
        !hasPermission(user, 'practice:admin')
      )
        throw forbidden('Only Diagone can change status and billing settings.');
      const { version: _v, ...patch } = dto;
      void _v;
      Object.assign(p, patch);
      await m.getRepository(PracticeEntity).save(p);
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Practice updated',
          detail: `${p.name}: ${Object.keys(patch).join(', ')}.`,
          entityId: id,
        },
        m,
      );
    });
    return this.get(user, id);
  }

  async addLocation(
    user: AuthUser,
    practiceId: string,
    dto: PracticeLocationDto,
  ): Promise<Practice> {
    await this.assertCanEdit(user, practiceId);
    await this.ds.transaction(async (m) => {
      await m.getRepository(PracticeLocationEntity).insert({
        id: newId(),
        practiceId,
        name: dto.name,
        addressLine1: dto.address.line1,
        city: dto.address.city,
        state: dto.address.state,
        postalCode: dto.address.zip,
        lat: dto.geo.lat,
        lng: dto.geo.lng,
      });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Location added',
          detail: dto.name,
          entityId: practiceId,
        },
        m,
      );
    });
    return this.get(user, practiceId);
  }

  async upsertContact(
    user: AuthUser,
    practiceId: string,
    dto: ContactDto,
  ): Promise<Practice> {
    await this.assertCanEdit(user, practiceId);
    await this.ds.transaction(async (m) => {
      if (
        !(await m
          .getRepository(PracticeLocationEntity)
          .exists({ where: { id: dto.locationId, practiceId } }))
      )
        throw notFound('Practice location');
      const repo = m.getRepository(PracticeContactEntity);
      const existing = dto.id
        ? await repo.findOne({ where: { id: dto.id, practiceId } })
        : null;
      if (dto.id && !existing) throw notFound('Contact');
      await repo.save({
        id: existing?.id ?? newId(),
        practiceId,
        name: dto.name,
        email: dto.email,
        phone: dto.phone,
        locationId: dto.locationId,
        role: dto.role,
        title: dto.title,
        status: dto.status ?? 'active',
        notify: dto.notify,
      });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: existing ? 'Contact updated' : 'Contact added',
          detail: `${dto.name} (${dto.role})`,
          entityId: practiceId,
        },
        m,
      );
    });
    return this.get(user, practiceId);
  }

  async updatePanelEntry(
    user: AuthUser,
    practiceId: string,
    testId: string,
    dto: PanelEntryPatchDto,
  ): Promise<Practice> {
    if (!hasPermission(user, 'practice:admin'))
      throw forbidden('Only Diagone sets panel pricing.');
    await this.ds.transaction(async (m) => {
      if (
        !(await m
          .getRepository(PracticeEntity)
          .exists({ where: { id: practiceId, companyId: companyKey(user) } }))
      )
        throw notFound('Practice');
      const repo = m.getRepository(PanelEntryEntity);
      const e = await repo.findOne({ where: { practiceId, testId } });
      const test = await m.getRepository(TestTypeEntity).findOne({
        where: visibleTo(companyKey(user)).map((w) => ({ ...w, id: testId })),
      });
      if (!test) throw notFound('Test');
      if (e) await repo.update(e.id, dto);
      else
        await repo.insert({
          id: newId(),
          practiceId,
          testId,
          price: dto.price ?? 0,
          inPanel: dto.inPanel ?? true,
          defaultSelected: dto.defaultSelected ?? false,
        });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Pricing updated',
          detail: `${test.cpt} updated.`,
          entityId: practiceId,
        },
        m,
      );
    });
    return this.get(user, practiceId);
  }

  async addBundle(
    user: AuthUser,
    practiceId: string,
    dto: BundleDto,
  ): Promise<Practice> {
    if (!hasPermission(user, 'practice:admin'))
      throw forbidden('Only Diagone configures billing bundles.');
    await this.ds.transaction(async (m) => {
      if (
        !(await m
          .getRepository(PracticeEntity)
          .exists({ where: { id: practiceId, companyId: companyKey(user) } }))
      )
        throw notFound('Practice');
      await m
        .getRepository(BundleRuleEntity)
        .insert({ id: newId(), practiceId, ...dto, isActive: true });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Bundle configured',
          detail: `${dto.whenCpts.join(' + ')} billed as ${dto.billAsCpt}.`,
          entityId: practiceId,
        },
        m,
      );
    });
    return this.get(user, practiceId);
  }

  async removeBundle(
    user: AuthUser,
    practiceId: string,
    bundleId: string,
  ): Promise<Practice> {
    if (!hasPermission(user, 'practice:admin')) throw forbidden();
    if (
      !(await this.ds
        .getRepository(PracticeEntity)
        .exists({ where: { id: practiceId, companyId: companyKey(user) } }))
    )
      throw notFound('Practice');
    const res = await this.ds
      .getRepository(BundleRuleEntity)
      .update({ id: bundleId, practiceId }, { isActive: false });
    if (!res.affected) throw notFound('Bundle');
    await this.audit.log(user, {
      category: 'admin',
      action: 'Bundle removed',
      detail: bundleId,
      entityId: practiceId,
    });
    return this.get(user, practiceId);
  }

  async addDocument(
    user: AuthUser,
    practiceId: string,
    kind: DocumentKind,
    file: Express.Multer.File,
  ): Promise<Practice> {
    await this.assertCanEdit(user, practiceId);
    const stored = await this.storage.put(
      `practices/${practiceId}`,
      file.originalname,
      file.buffer,
    );
    await this.ds.transaction(async (m) => {
      await m.getRepository(DocumentEntity).insert({
        id: newId(),
        orderId: null,
        practiceId,
        kind,
        fileName: file.originalname.slice(0, 255),
        sizeKb: stored.sizeKb,
        storageKey: stored.storageKey,
        sha256: stored.sha256,
        uploadedAt: new Date(),
        uploadedBy: user.name,
        uploadedById: user.id,
        locked: false,
        version: null,
      });
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Practice document uploaded',
          detail: file.originalname,
          entityId: practiceId,
        },
        m,
      );
    });
    return this.get(user, practiceId);
  }

  /** Opens for the people who may edit the practice. A missing file is "not found", never a server error. */
  async downloadDocument(
    user: AuthUser,
    practiceId: string,
    docId: string,
  ): Promise<{ fileName: string; data: Buffer }> {
    await this.assertCanEdit(user, practiceId);
    const doc = await this.ds
      .getRepository(DocumentEntity)
      .findOne({ where: { id: docId, practiceId } });
    if (!doc) throw notFound('Document');
    if (!doc.storageKey) throw notFound('File');
    let data: Buffer;
    try {
      data = await this.storage.get(doc.storageKey);
    } catch {
      throw notFound('File');
    }
    await this.audit.log(user, {
      category: 'admin',
      action: 'Practice document downloaded',
      detail: doc.fileName,
      entityId: practiceId,
    });
    return { fileName: doc.fileName, data };
  }

  async listProviders(
    user: AuthUser,
    q: ListProvidersQueryDto,
  ): Promise<Paged<ReferringProvider>> {
    const scoped =
      user.scope === 'practice' && !user.isSuperAdmin
        ? (user.practiceId ?? NO_ID)
        : q.practiceId;
    const company = companyKey(user);
    const [rows, total] = await this.ds
      .getRepository(ReferringProviderEntity)
      .findAndCount({
        where: scoped
          ? { practiceId: scoped, companyId: company }
          : { companyId: company },
        order: { name: 'ASC', id: 'ASC' },
        skip: q.offset,
        take: q.limit,
      });
    return new Paged(rows.map(providerDto), total, q.limit, q.offset);
  }

  async addProvider(
    user: AuthUser,
    dto: ProviderDto,
  ): Promise<ReferringProvider> {
    await this.assertCanEdit(user, dto.practiceId);
    if (!isValidNpi(dto.npi))
      throw badRequest(
        'VALIDATION_FAILED',
        'That NPI fails the check-digit test.',
      );
    const row = this.ds.getRepository(ReferringProviderEntity).create({
      id: newId(),
      companyId: companyOf(user),
      ...dto,
      email: dto.email ?? null,
      phone: dto.phone ?? null,
      providerType: dto.providerType ?? null,
    });
    await this.ds.transaction(async (m) => {
      await m.getRepository(ReferringProviderEntity).insert(row);
      await this.audit.log(
        user,
        {
          category: 'admin',
          action: 'Provider added',
          detail: `${dto.name}, NPI ${dto.npi}`,
          entityId: dto.practiceId,
        },
        m,
      );
    });
    return providerDto(row);
  }

  /** Practice locations by id across practices (used by lookups). */
  async locationsByIds(ids: string[]) {
    return this.ds
      .getRepository(PracticeLocationEntity)
      .find({ where: { id: In(ids) } });
  }
}
