/**
 * Seeds a development database with the same records the Diagone web app
 * mockup uses (practices, patients, 17 orders across every stage, intake,
 * invoices, users...), plus the dynamic RBAC catalog and one login per role.
 *
 *   npm run seed            # migrate, then seed an empty database
 *   npm run seed -- --reset # drop everything, migrate, seed
 *
 * Accounts get no usable password. Give each person a one-time set-password link with
 * `npm run invite -- <email>`. For a local database only, SEED_PASSWORD may be set to give
 * every account that password; it is refused for any other database.
 */
import 'reflect-metadata';
import * as bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import {
  IsNull,
  type EntityManager,
  type ObjectLiteral,
  type Repository,
} from 'typeorm';
import type { Order, Signature } from '../contracts/domain';
import { newId, seedId } from '../common/utils/ids';
import { emptyProfile } from '../core/test-catalog.service';
import { PIN_ORDERS_SQL } from './migrations/1799300000000-TestBuilder';
import { syncCatalog } from '../modules/rbac/catalog';
import { parseDateTime } from '../common/utils/dates';
import dataSource from './data-source';
import * as E from './entities';
import { seedAudit, seedNotifications, seedTasks } from './seed-data/activity';
import { seedInvoices } from './seed-data/billing';
import { seedCourses, seedSlotConfigs, seedThreads } from './seed-data/content';
import { seedIntake } from './seed-data/intake';
import { diagoneLocations } from './seed-data/locations';
import { seedOrders } from './seed-data/orders';
import { patients } from './seed-data/patients';
import { practices, referringProviders } from './seed-data/practices';
import { technicianLeave, technicians } from './seed-data/staff';
import {
  cstOptions,
  declineReasons,
  icd10Library,
  medicalHistorySet,
  testCatalog,
} from './seed-data/tests';
import { seedUsers } from './seed-data/users';
import { seedSecondCompany, SECOND_COMPANY } from './seed-data/second-company';

/** Every existing record belongs to the default company. */
export const DEFAULT_COMPANY = { id: 'co_default', name: 'Demo operator' };
const CO = DEFAULT_COMPANY.id;

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);

/** True when the connection string points at a database on this machine. */
export function isLocalDatabase(url: string | undefined): boolean {
  if (!url) return false;
  try {
    return LOCAL_HOSTS.has(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** SEED_PASSWORD, only for a local database. Returns null when accounts should get no usable password. */
export function seedPassword(
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const password = env.SEED_PASSWORD;
  if (!password) return null;
  // data-source.ts falls back to localhost when DATABASE_URL is unset.
  if (!isLocalDatabase(env.DATABASE_URL ?? 'postgres://localhost')) {
    throw new Error(
      'SEED_PASSWORD is only allowed for a local database. Unset it and use `npm run invite -- <email>`.',
    );
  }
  return password;
}
const dt = (v: string) => parseDateTime(v);

/**
 * The permission catalog and the built-in roles (shared by every company, written by
 * `syncCatalog` as on every start), then the two demo companies. Returns the built-in role ids by key.
 */
async function seedRbac(m: EntityManager): Promise<Map<string, string>> {
  await syncCatalog(m, (key) =>
    seedId(key === 'superadmin' ? 'role_superadmin' : `rt_${key}`),
  );
  const builtIns = await m
    .getRepository(E.RoleEntity)
    .find({ where: { companyId: IsNull() } });
  await m.getRepository(E.CompanyEntity).insert([
    {
      id: CO,
      name: DEFAULT_COMPANY.name,
      nameKey: DEFAULT_COMPANY.name.toLowerCase(),
      status: 'active',
      createdBy: null,
      phone: '(512) 555-0140',
      fax: '(512) 555-0141',
      email: 'support@diagone.example',
      website: 'www.diagone.example',
    },
    {
      id: SECOND_COMPANY.id,
      name: SECOND_COMPANY.name,
      nameKey: SECOND_COMPANY.name.toLowerCase(),
      status: 'active',
      createdBy: null,
      phone: '(405) 555-0170',
      fax: '',
      email: 'office@northwind-balance.example',
      website: '',
    },
  ]);
  return new Map(builtIns.map((r) => [r.key, r.id]));
}

async function seedCatalog(m: EntityManager) {
  await m.getRepository(E.TestTypeEntity).insert(
    testCatalog.map((t, i) => ({
      ...t,
      isActive: true,
      createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
    })),
  );
  await m.getRepository(E.QuestionSetEntity).insert({
    id: medicalHistorySet.id,
    name: medicalHistorySet.name,
    version: medicalHistorySet.version,
    scope: medicalHistorySet.scope,
    testId: null,
    questions: medicalHistorySet.questions,
    publishedAt: new Date('2026-09-01T00:00:00Z'),
  });
  await m.getRepository(E.TestVersionEntity).insert(
    testCatalog.map((t) => ({
      id: `tv_${t.id}_1`,
      testId: t.id,
      companyId: null,
      versionNo: 1,
      status: 'published' as const,
      name: t.name,
      cpt: t.cpt,
      description: t.description,
      testingPrompt: t.testingPrompt,
      profile: emptyProfile(
        t.name,
        medicalHistorySet.questions.map((q) => q.id),
      ) as never,
      publishedAt: new Date('2026-09-01T00:00:00Z'),
      publishedBy: 'Diagone',
    })),
  );
  await m.getRepository(E.IcdCodeEntity).insert(
    icd10Library.map((c) => ({
      code: c.code,
      description: c.description,
      custom: false,
    })),
  );
  await m.getRepository(E.AppSettingEntity).insert([
    { key: 'declineReasons', value: declineReasons },
    { key: 'cstOptions', value: cstOptions },
    {
      key: 'holidays',
      value: [
        '2026-12-25',
        '2027-01-01',
        '2027-05-31',
        '2027-07-05',
        '2027-09-06',
        '2027-11-25',
        '2027-12-24',
      ],
    },
  ]);
  const regions: Record<string, string> = {
    dl_austin_s: 'Central Texas',
    dl_austin_n: 'Central Texas',
    dl_houston: 'Gulf Coast',
    dl_dallas: 'North Texas',
    dl_okc: 'Oklahoma',
  };
  await m.getRepository(E.DiagoneLocationEntity).insert(
    diagoneLocations.map((l) => ({
      id: l.id,
      companyId: CO,
      name: l.name,
      addressLine1: l.address.line1,
      city: l.address.city,
      state: l.address.state,
      postalCode: l.address.zip,
      lat: l.geo.lat,
      lng: l.geo.lng,
      phone: l.phone,
      region: regions[l.id] ?? '',
      reportSigner: l.reportSigner,
    })),
  );
  await m.getRepository(E.TechnicianEntity).insert(
    technicians.map((t) => ({
      id: t.id,
      companyId: CO,
      name: t.name,
      locationId: t.locationId,
      skills: t.skills,
    })),
  );
  await m
    .getRepository(E.TechnicianLeaveEntity)
    .insert(technicianLeave.map((l) => ({ id: newId(), ...l })));
}

async function seedPractices(m: EntityManager) {
  for (const p of practices) {
    await m.getRepository(E.PracticeEntity).insert({
      id: p.id,
      companyId: CO,
      name: p.name,
      specialty: p.specialty,
      phone: p.phone,
      fax: p.fax,
      reportEmail: p.reportEmail,
      website: p.website ?? null,
      ptan: p.ptan ?? null,
      taxId: p.taxId ?? null,
      billingAddress: p.billingAddress ?? null,
      color: p.color,
      transactionId: p.transactionId ?? null,
      status: p.status,
      billingType: p.billingType,
      requiresTwoFactor: p.requiresTwoFactor,
      workingHours: p.workingHours,
    });
    for (const [i, l] of p.locations.entries()) {
      await m.getRepository(E.PracticeLocationEntity).insert({
        id: l.id,
        practiceId: p.id,
        name: l.name,
        addressLine1: l.address.line1,
        city: l.address.city,
        state: l.address.state,
        postalCode: l.address.zip,
        lat: l.geo.lat,
        lng: l.geo.lng,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      });
    }
    for (const [i, c] of p.contacts.entries())
      await m.getRepository(E.PracticeContactEntity).insert({
        ...c,
        practiceId: p.id,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, i)),
      });
    if (p.customPanel.length)
      await m.getRepository(E.PanelEntryEntity).insert(
        p.customPanel.map((e) => ({
          id: newId(),
          practiceId: p.id,
          ...e,
        })),
      );
    if (p.bundles.length)
      await m
        .getRepository(E.BundleRuleEntity)
        .insert(
          p.bundles.map((b) => ({ ...b, practiceId: p.id, isActive: true })),
        );
    for (const d of p.documents) {
      await m.getRepository(E.DocumentEntity).insert({
        id: d.id,
        orderId: null,
        practiceId: p.id,
        kind: d.kind,
        fileName: d.fileName,
        sizeKb: d.sizeKb,
        storageKey: null,
        sha256: null,
        uploadedAt: dt(d.uploadedAt),
        uploadedBy: d.uploadedBy,
        locked: !!d.locked,
        version: d.version ?? null,
      });
    }
  }
  await m.getRepository(E.ReferringProviderEntity).insert(
    referringProviders.map((r) => ({
      ...r,
      companyId: CO,
      email: r.email ?? null,
      phone: r.phone ?? null,
      providerType: r.providerType ?? null,
    })),
  );
  await m.getRepository(E.PatientEntity).insert(
    patients.map((p) => ({
      ...p,
      companyId: CO,
      insurance: p.insurance ?? null,
    })),
  );
}

async function seedOrdersData(m: EntityManager) {
  const usedSig = new Set<string>();
  const usedDoc = new Set<string>();
  const sigRow = (
    orderId: string,
    s: Signature,
    purpose: E.SignaturePurpose,
    locked: boolean,
    orderTestId: string | null = null,
  ) => {
    const id = usedSig.has(s.id) ? newId() : s.id;
    usedSig.add(id);
    return {
      id,
      orderId,
      orderTestId,
      purpose,
      signerName: s.signerName,
      signerRole: s.signerRole,
      image: s.image,
      signedAt: dt(s.signedAt),
      device: s.device,
      contentHash: s.contentHash,
      capturedById: null,
      ipAddress: null,
      locked,
    };
  };

  for (const o of seedOrders as Omit<Order, 'orderNumber'>[]) {
    await m.getRepository(E.OrderEntity).insert({
      id: o.id,
      orderNumber: o.id,
      companyId: CO,
      source: o.source,
      status: o.status,
      practiceId: o.practiceId,
      practiceLocationId: o.practiceLocationId,
      referringProviderId: o.referringProviderId,
      patientId: o.patientId,
      createdBy: o.createdBy,
      createdById: null,
      createdAt: dt(o.createdAt),
      submittedAt: o.submittedAt ? dt(o.submittedAt) : null,
      diagoneLocationId: o.diagoneLocationId,
      diagnosisCodes: o.diagnosisCodes,
      clinicalNote: o.clinicalNote,
      technicianNote: o.technicianNote,
      insurancePaymentType: o.insurancePaymentType,
      patientCallConfirmed: o.patientCallConfirmed,
      // Linked once the intake items and invoices exist (seedOps).
      intakeItemId: null,
      insuranceProvider: o.insuranceProvider ?? null,
      testCode: o.testCode ?? null,
      medicalHistoryDraft: o.medicalHistoryDraft ?? null,
      resultsSubmittedAt: o.results?.submittedAt
        ? dt(o.results.submittedAt)
        : null,
      resultsSubmittedBy: o.results?.submittedBy || null,
      resultsMedicalHistory: o.results?.medicalHistory ?? null,
      reportDueDate: o.results?.dueDate || null,
      invoiceId: null,
      cancelReason: o.cancelReason ?? null,
      missingInfo: o.missingInfo ?? null,
    });
    for (const [i, t] of o.tests.entries()) {
      await m.getRepository(E.OrderTestEntity).insert({
        id: t.id,
        orderId: o.id,
        testId: t.testId,
        position: i,
        status: t.status,
        notes: t.notes,
        priorAuthRequired: t.insurance.priorAuthRequired,
        priorAuthNote: t.insurance.priorAuthNote,
        insuranceResult: t.insurance.result,
        amountOwed: t.insurance.amountOwed,
        verifiedBy: t.insurance.verifiedBy ?? null,
        verifiedAt: t.insurance.verifiedAt ? dt(t.insurance.verifiedAt) : null,
        declineReason: t.declination?.reason ?? null,
        declineExplanation: t.declination?.explanation ?? null,
        resolvedAt:
          t.status === 'pending'
            ? null
            : dt(o.results?.submittedAt ?? o.createdAt),
      });
      for (const f of t.resultFiles)
        await m.getRepository(E.ResultFileEntity).insert({
          id: f.id,
          orderTestId: t.id,
          fileName: f.fileName,
          sizeKb: f.sizeKb,
          contentType: 'application/pdf',
          storageKey: null,
          sha256: null,
          uploadedAt: dt(f.uploadedAt),
          uploadedBy: f.uploadedBy,
        });
      if (t.declination)
        await m
          .getRepository(E.SignatureEntity)
          .insert(
            sigRow(
              o.id,
              t.declination.signature,
              'declination',
              !!o.results?.submittedAt,
              t.id,
            ),
          );
    }
    if (o.appointment) {
      const a = o.appointment;
      await m.getRepository(E.AppointmentEntity).insert({
        id: a.id,
        orderId: o.id,
        date: a.date,
        windowId: a.windowId,
        technicianId: a.technicianId ?? null,
        status: a.status,
        startedAt: a.startedAt ? dt(a.startedAt) : null,
      });
    }
    if (o.hold) {
      const h = o.hold;
      await m.getRepository(E.BookingHoldEntity).insert({
        id: newId(),
        orderId: o.id,
        status: h.status,
        placedAt: dt(h.placedAt),
        verifyBy: dt(h.verifyBy),
        decisionDeadline: dt(h.decisionDeadline),
        releaseAt: dt(h.releaseAt),
      });
    }
    for (const h of o.appointmentHistory ?? [])
      await m
        .getRepository(E.AppointmentRecordEntity)
        .insert({ ...h, orderId: o.id, editedAt: dt(h.editedAt) });
    for (const n of o.notes ?? [])
      await m
        .getRepository(E.OrderNoteEntity)
        .insert({ ...n, orderId: o.id, authorId: null, at: dt(n.at) });
    for (const d of o.documents) {
      const id = usedDoc.has(d.id) ? newId() : d.id;
      usedDoc.add(id);
      await m.getRepository(E.DocumentEntity).insert({
        id,
        orderId: o.id,
        practiceId: null,
        kind: d.kind,
        fileName: d.fileName,
        sizeKb: d.sizeKb,
        storageKey: null,
        sha256: null,
        uploadedAt: dt(d.uploadedAt),
        uploadedBy: d.uploadedBy,
        locked: !!d.locked,
        version: d.version ?? null,
      });
    }
    for (const s of o.historySignatures ?? [])
      await m
        .getRepository(E.SignatureEntity)
        .insert(sigRow(o.id, s, 'medical_history', !!o.results?.submittedAt));
    for (const s of o.testingSignatures ?? [])
      await m
        .getRepository(E.SignatureEntity)
        .insert(sigRow(o.id, s, 'testing_information', false));
    for (const s of o.results?.testingInfoSignatures ?? [])
      await m
        .getRepository(E.SignatureEntity)
        .insert(sigRow(o.id, s, 'testing_information', true));
    if (o.report) {
      const {
        version,
        attested,
        savedAt,
        finalizedAt,
        finalizedBy,
        signature,
        deliveries,
        ...form
      } = o.report;
      let signatureId: string | null = null;
      if (signature) {
        const row = sigRow(o.id, signature, 'final_report', true);
        await m.getRepository(E.SignatureEntity).insert(row);
        signatureId = row.id;
      }
      const reportId = newId();
      await m.getRepository(E.ReportEntity).insert({
        id: reportId,
        orderId: o.id,
        reportVersion: version,
        // As on submit: the location's setting decides who signs (L1).
        signerKind:
          diagoneLocations.find((l) => l.id === o.diagoneLocationId)
            ?.reportSigner ?? 'referring_doctor',
        form: form as E.DiagnosisForm,
        attested,
        savedAt: savedAt ? dt(savedAt) : null,
        finalizedAt: finalizedAt ? dt(finalizedAt) : null,
        finalizedBy: finalizedBy ?? null,
        signatureId,
      });
      for (const d of deliveries)
        await m.getRepository(E.ReportDeliveryEntity).insert({
          id: d.id,
          reportId,
          channel: d.channel,
          destination: d.destination,
          status: d.status,
          attemptNo: 1,
          attemptedAt: dt(d.attemptedAt),
          error: d.error ?? null,
        });
    }
  }
  const max = Math.max(
    24200,
    ...seedOrders.map((o) => Number(o.id.split('-')[1]) || 0),
  );
  await m
    .getRepository(E.CounterEntity)
    .insert({ key: `order:${seedId(CO)}`, value: max });
  for (const p of practices) {
    const mrns = patients
      .filter((x) => x.practiceId === p.id)
      .map((x) => Number(x.mrn.split('-')[1]) || 0);
    await m.getRepository(E.CounterEntity).insert({
      key: `mrn:${seedId(p.id)}`,
      value: Math.max(100600, ...mrns),
    });
  }
}

async function seedOps(m: EntityManager) {
  await m.getRepository(E.IntakeItemEntity).insert(
    seedIntake.map((i) => ({
      id: i.id,
      companyId: CO,
      channel: i.channel,
      fromAddress: i.from,
      matchedPracticeId: i.matchedPracticeId ?? null,
      receivedAt: dt(i.receivedAt),
      pages: i.pages,
      subject: i.subject,
      tag: i.tag,
      status: i.status,
      extracted: i.extracted,
      orderId: i.orderId ?? null,
      deletedReason: null,
      originalKey: null,
    })),
  );
  for (const i of seedIntake) {
    if (i.channel === 'fax' && i.matchedPracticeId)
      await m.getRepository(E.CallerIdEntity).upsert(
        {
          id: `cid_${i.from}`,
          companyId: CO,
          faxNumber: i.from,
          practiceId: i.matchedPracticeId,
          assignedBy: null,
        },
        ['companyId', 'faxNumber'],
      );
  }
  for (const inv of seedInvoices) {
    await m.getRepository(E.InvoiceEntity).insert({
      id: inv.id,
      number: inv.id,
      companyId: CO,
      practiceId: inv.practiceId,
      periodStart: inv.periodStart,
      periodEnd: inv.periodEnd,
      issuedAt: inv.issuedAt ? dt(inv.issuedAt) : null,
      status: inv.status,
      settledNote: inv.settledNote ?? null,
    });
    await m.getRepository(E.InvoiceLineEntity).insert(
      inv.lines.map((l, i) => ({
        id: newId(),
        invoiceId: inv.id,
        lineNo: i + 1,
        ...l,
      })),
    );
  }
  await m.getRepository(E.AuditEventEntity).insert(
    seedAudit.map((a) => ({
      id: a.id,
      companyId: CO,
      at: dt(a.at),
      actorUserId: null,
      actorName: a.actorName,
      actorRole: a.actorRole,
      category: a.category,
      action: a.action,
      entityId: a.entityId ? seedId(a.entityId) : null,
      detail: a.detail,
      sensitive: a.sensitive,
      ipAddress: null,
      requestId: null,
    })),
  );
  await m.getRepository(E.NotificationEntity).insert(
    seedNotifications.map((n) => ({
      id: n.id,
      companyId: CO,
      audience: n.audience,
      userId: null,
      title: n.title,
      body: n.body,
      route: n.route ?? null,
      orderId: n.route?.match(/DG-\d+/)?.[0] ?? null,
      at: dt(n.at),
    })),
  );
  await m.getRepository(E.TaskEntity).insert(
    seedTasks.map((t) => ({
      id: t.id,
      companyId: CO,
      audience: t.audience,
      assigneeId: null,
      title: t.title,
      orderId: t.orderId ?? null,
      kind: t.title.startsWith('Verify insurance')
        ? 'verify_insurance'
        : 'general',
      due: t.due,
      done: t.done,
      completedAt: t.done ? new Date() : null,
    })),
  );
  const roleOfName: Record<string, string> = {
    'Priya Natarajan': 'operations',
    Diagone: 'operations',
    'Ana Torres': 'clinic',
    'Dr. Maya Patel': 'doctor',
    'Jordan Lee': 'technician',
  };
  for (const t of seedThreads) {
    await m.getRepository(E.MessageThreadEntity).insert({
      id: t.id,
      companyId: CO,
      subject: t.subject,
      counterpart: t.counterpart,
      counterpartKind: t.counterpartKind,
      orderId: t.orderId ?? null,
      audience: t.audience,
    });
    await m.getRepository(E.MessageItemEntity).insert(
      t.messages.map((x) => ({
        id: `${t.id}_${x.id}`,
        threadId: t.id,
        fromName: x.from,
        fromUserId: null,
        fromRole: roleOfName[x.from] ?? null,
        body: x.body,
        at: dt(x.at),
      })),
    );
  }
  await m.getRepository(E.CourseEntity).insert(
    seedCourses.map((c) => ({
      ...c,
      isActive: true,
      createdAt: dt(c.createdAt),
    })),
  );
  await m
    .getRepository(E.SlotConfigEntity)
    .insert(seedSlotConfigs.map((c) => ({ ...c, createdAt: dt(c.createdAt) })));
  // The order links skipped in seedOrdersData, now that both sides exist.
  for (const o of seedOrders as Omit<Order, 'orderNumber'>[]) {
    if (o.intakeItemId || o.invoiceId)
      await m.getRepository(E.OrderEntity).update(seedId(o.id), {
        intakeItemId: o.intakeItemId ? seedId(o.intakeItemId) : null,
        invoiceId: o.invoiceId ? seedId(o.invoiceId) : null,
      });
  }
}

async function seedUsersData(m: EntityManager, roleIds: Map<string, string>) {
  const password = seedPassword();
  const hash = await bcrypt.hash(
    password ?? randomBytes(32).toString('base64url'),
    12,
  );
  const portalRole = (r: string, technicianId?: string) =>
    r === 'Doctor' ? 'doctor' : technicianId ? 'technician' : 'operations';
  const locations = (
    userId: string,
    companyId: string,
    ids: string[],
    primary?: string,
  ) =>
    ids.length
      ? m.getRepository(E.UserLocationEntity).insert(
          ids.map((locationId) => ({
            userId,
            locationId,
            companyId,
            isPrimary: locationId === primary,
          })),
        )
      : undefined;
  const providers: Record<string, string> = {
    us_patel: 'rp_patel',
    us_okafor: 'rp_okafor',
  };
  for (const u of seedUsers) {
    const key = portalRole(u.jobRole, u.technicianId);
    await m.getRepository(E.UserEntity).insert({
      id: u.id,
      companyId: CO,
      email: u.email,
      passwordHash: hash,
      firstName: u.firstName,
      lastName: u.lastName,
      phone: u.phone,
      officePhone: u.officePhone,
      officeExt: u.officeExt,
      roleId: roleIds.get(key)!,
      title: u.title,
      state: u.state,
      city: u.city,
      status: u.status,
      practiceId: key === 'doctor' ? 'pr_lakeside' : null,
      referringProviderId: providers[u.id] ?? null,
      technicianId: u.technicianId ?? null,
      mfaRequired: true,
    });
    await locations(u.id, CO, u.locationIds, u.primaryLocationId);
  }
  // Practice-side and Super Admin logins.
  const extra = [
    {
      id: 'us_ana',
      email: 'ana.torres@lakeside-ent.example',
      firstName: 'Ana',
      lastName: 'Torres',
      title: 'Front desk lead',
      role: 'clinic',
      practiceId: 'pr_lakeside',
    },
    {
      id: 'us_dee',
      email: 'dee@hillcountry-ear.example',
      firstName: 'Dee',
      lastName: 'Alvarado',
      title: 'Office manager',
      role: 'clinic',
      practiceId: 'pr_hillcountry',
    },
    {
      id: 'us_brandt',
      email: 'ebrandt@hillcountry-ear.example',
      firstName: 'Elise',
      lastName: 'Brandt',
      title: 'Neurotologist',
      role: 'doctor',
      practiceId: 'pr_hillcountry',
      referringProviderId: 'rp_brandt',
    },
    {
      id: 'us_owner',
      email: 'owner@diagone.example',
      firstName: 'Casey',
      lastName: 'Morgan',
      title: 'Company owner',
      role: 'company_owner',
      practiceId: null,
    },
    {
      id: 'us_super',
      email: 'superadmin@diagone.example',
      firstName: 'Sam',
      lastName: 'Okoye',
      title: 'Platform owner',
      role: 'superadmin',
      practiceId: null,
    },
  ];
  for (const u of extra) {
    await m.getRepository(E.UserEntity).insert({
      id: u.id,
      companyId: u.role === 'superadmin' ? null : CO,
      email: u.email,
      passwordHash: hash,
      firstName: u.firstName,
      lastName: u.lastName,
      phone: '',
      officePhone: '',
      officeExt: '',
      roleId: roleIds.get(u.role)!,
      title: u.title,
      state: 'TX',
      city: 'Austin',
      status: 'active',
      practiceId: u.practiceId,
      referringProviderId: u.referringProviderId ?? null,
      technicianId: null,
      mfaRequired: u.role === 'superadmin',
    });
  }
  // The lab's own specialist at Austin North (L2, L3): an audiologist with a valid, made-up licence.
  await m.getRepository(E.UserEntity).insert({
    id: 'us_stein',
    companyId: CO,
    email: 'rachel.stein@diagone.example',
    passwordHash: hash,
    firstName: 'Rachel',
    lastName: 'Stein',
    phone: '',
    officePhone: '(512) 555-0188',
    officeExt: '',
    roleId: roleIds.get('lab_specialist')!,
    title: 'Clinical audiologist',
    state: 'TX',
    city: 'Austin',
    status: 'active',
    practiceId: null,
    referringProviderId: null,
    technicianId: null,
    mfaRequired: true,
    licenceProfession: 'audiologist',
    licenceNumber: 'AUD-0000-DEMO',
    licenceState: 'TX',
    licenceExpiresOn: '2028-06-30',
  });
  await locations('us_stein', CO, ['dl_austin_n'], 'dl_austin_n');
}

export async function seed(opts: { reset?: boolean } = {}): Promise<void> {
  const local = seedPassword() !== null; // Fails before anything is dropped if SEED_PASSWORD is misused.
  const ds = dataSource.isInitialized
    ? dataSource
    : await dataSource.initialize();
  if (opts.reset) {
    await ds.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  }
  await ds.runMigrations({ transaction: 'all' });
  const already = await ds.getRepository(E.RoleEntity).count();
  if (already > 0) {
    console.log('Database already seeded. Use --reset to start over.');
    return;
  }
  await ds.transaction(async (tx) => {
    const m = withSeedIds(tx);
    const roles = await seedRbac(m);
    await seedCatalog(m);
    await seedPractices(m);
    await seedOrdersData(m);
    await seedOps(m);
    await seedUsersData(m, roles);
    await seedSecondCompany(
      m,
      roles,
      await bcrypt.hash(
        seedPassword() ?? randomBytes(32).toString('base64url'),
        12,
      ),
    );
    for (const sql of PIN_ORDERS_SQL) await tx.query(sql);
  });
  console.log(
    local
      ? 'Seeded. Accounts use the SEED_PASSWORD from your environment.'
      : 'Seeded. Accounts have no password yet: run `npm run invite -- <email>` for each person.',
  );
}

/**
 * Seed data keeps readable ids (`us_mei`, `pr_lakeside`, `DG-24117`); the database stores UUIDs.
 * Every row the seed writes passes through here: each UUID column (and UUID array) gets
 * `seedId(value)`, the same fixed UUID each time, so tests can find a record with `seedId('us_mei')`.
 */
export function withSeedIds(m: EntityManager): EntityManager {
  return new Proxy(m, {
    get(target, prop, receiver) {
      if (prop === 'getRepository')
        return (entity: Parameters<EntityManager['getRepository']>[0]) =>
          seedRepository(target.getRepository(entity));
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function seedRepository<T extends ObjectLiteral>(
  repo: Repository<T>,
): Repository<T> {
  const uuidColumns = repo.metadata.columns.filter((c) => c.type === 'uuid');
  const one = (row: unknown): unknown => {
    if (!row || typeof row !== 'object') return row;
    const out = { ...(row as Record<string, unknown>) };
    for (const c of uuidColumns) {
      const v = out[c.propertyName];
      if (typeof v === 'string') out[c.propertyName] = seedId(v);
      else if (Array.isArray(v))
        out[c.propertyName] = v.map((x: unknown) =>
          typeof x === 'string' ? seedId(x) : x,
        );
    }
    return out;
  };
  const map = (v: unknown) => (Array.isArray(v) ? v.map(one) : one(v));
  return new Proxy(repo, {
    get(target, prop, receiver) {
      if (prop === 'insert' || prop === 'upsert' || prop === 'save')
        return (value: unknown, ...rest: unknown[]) =>
          (target[prop] as (...a: unknown[]) => unknown).call(
            target,
            map(value),
            ...rest,
          );
      const value: unknown = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}
