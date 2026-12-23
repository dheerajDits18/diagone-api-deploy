import type { EntityManager } from 'typeorm';
import type { Patient } from '../../contracts/domain';
import { newId } from '../../common/utils/ids';
import type { CounterService } from '../../core/counter.service';
import { PatientEntity, PracticeEntity } from '../../database/entities';
import type { CreatePatientDto } from './patient.dto';

export function patientDto(p: PatientEntity): Patient {
  return {
    id: p.id,
    practiceId: p.practiceId,
    mrn: p.mrn,
    firstName: p.firstName,
    lastName: p.lastName,
    dob: p.dob,
    sex: p.sex,
    phone: p.phone,
    email: p.email,
    language: p.language,
    address: p.address,
    insurance: p.insurance,
  };
}

/** Creates a patient with a practice-prefixed MRN (e.g. LKE-100601). */
export async function createPatientRow(
  m: EntityManager,
  counters: CounterService,
  practiceId: string,
  dto: Omit<CreatePatientDto, 'practiceId'>,
): Promise<PatientEntity> {
  const practice = await m
    .getRepository(PracticeEntity)
    .findOneByOrFail({ id: practiceId });
  const prefix =
    practice.name
      .replace(/[^A-Za-z]/g, '')
      .slice(0, 3)
      .toUpperCase() || 'PT';
  const seq = await counters.next(m, `mrn:${practiceId}`, 100600);
  const row = m.getRepository(PatientEntity).create({
    id: newId(),
    companyId: practice.companyId,
    practiceId,
    mrn: `${prefix}-${seq}`,
    firstName: dto.firstName,
    lastName: dto.lastName,
    dob: dto.dob,
    sex: dto.sex,
    phone: dto.phone,
    email: dto.email,
    language: dto.language,
    address: { ...dto.address },
    insurance: dto.insurance ? { ...dto.insurance } : null,
  });
  await m.getRepository(PatientEntity).insert(row);
  return row;
}
