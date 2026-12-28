import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import type { AuthUser } from '../../../common/auth-user';
import { conflict } from '../../../common/errors';
import { TIME_WINDOWS } from '../../../common/utils/scheduling';
import { AuditService } from '../../../core/audit.service';
import { StorageService } from '../../../core/storage.service';
import {
  CompanyEntity,
  DiagoneLocationEntity,
  PatientEntity,
} from '../../../database/entities';
import { hasPreparation } from '../order-state';
import { OrderStore } from './order-store.service';
import { buildPreparationPdf } from './preparation-pdf';

/** The preparation sheet a patient gets before the visit. Made each time, so it shows the current booking. */
@Injectable()
export class PreparationService {
  constructor(
    @InjectDataSource() private readonly ds: DataSource,
    private readonly store: OrderStore,
    private readonly audit: AuditService,
    private readonly storage: StorageService,
  ) {}

  async sheet(
    user: AuthUser,
    id: string,
  ): Promise<{ fileName: string; data: Buffer }> {
    const m = this.ds.manager;
    const o = await this.store.load(m, user, id);
    const window = TIME_WINDOWS.find((w) => w.id === o.appointment?.windowId);
    if (!hasPreparation(o) || !o.appointment || !window)
      throw conflict(
        'ORDER_INVALID_STATE',
        'There is a preparation sheet only for a booked visit, when a test on the order has instructions.',
        { from: o.status },
      );
    const [patient, location, company] = await Promise.all([
      m.getRepository(PatientEntity).findOneByOrFail({ id: o.patientId }),
      m
        .getRepository(DiagoneLocationEntity)
        .findOneByOrFail({ id: o.diagoneLocationId }),
      m.getRepository(CompanyEntity).findOneByOrFail({ id: o.companyId }),
    ]);
    const data = await buildPreparationPdf({
      company: {
        name: company.name,
        phone: company.phone,
        fax: company.fax,
        email: company.email,
        website: company.website,
        // Without its logo file the sheet shows the mark instead.
        logo: company.logoKey
          ? await this.storage.get(company.logoKey).catch(() => null)
          : null,
      },
      orderNumber: o.orderNumber,
      patientName: `${patient.firstName} ${patient.lastName}`,
      visit: {
        date: o.appointment.date,
        start: window.start,
        end: window.end,
        isConfirmed: o.status === 'scheduled',
        locationName: location.name,
        address: `${location.addressLine1}, ${location.city}, ${location.state} ${location.postalCode}`,
        phone: location.phone,
      },
      tests: [...o.tests]
        .sort((a, b) => a.position - b.position)
        .map(({ testVersion }) => ({
          name: testVersion!.name,
          preparation: testVersion!.profile.preparation,
        })),
    });
    await this.audit.log(user, {
      category: 'phi_access',
      action: 'Preparation sheet opened',
      detail: `${o.tests.length} test(s).`,
      entityId: o.id,
      sensitive: true,
    });
    return { fileName: `Preparation_${o.orderNumber}.pdf`, data };
  }
}
