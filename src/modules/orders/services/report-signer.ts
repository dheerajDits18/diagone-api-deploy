import { HttpStatus } from '@nestjs/common';
import type {
  ReportSigner,
  SignerCheck,
  SignerLicence,
} from '../../../contracts/domain';
import { hasPermission, type AuthUser } from '../../../common/auth-user';
import { AppException, conflict } from '../../../common/errors';
import { usDate } from '../../../common/utils/dates';

/** Who may sign a report, and with what licence (L1 to L4). Pure, so the rules are tested alone. */

/** The licence on a user record, or null while any part is missing. */
export function licenceOf(u: {
  licenceProfession: SignerLicence['profession'] | null;
  licenceNumber: string | null;
  licenceState: string | null;
  licenceExpiresOn: string | null;
}): SignerLicence | null {
  if (
    !u.licenceProfession ||
    !u.licenceNumber?.trim() ||
    !u.licenceState?.trim() ||
    !u.licenceExpiresOn
  )
    return null;
  return {
    profession: u.licenceProfession,
    number: u.licenceNumber.trim(),
    state: u.licenceState.trim().toUpperCase(),
    expiresOn: u.licenceExpiresOn,
  };
}

/** Why a licence cannot sign today (a `YYYY-MM-DD` UTC date), or null when it can. */
export function licenceProblem(
  licence: SignerLicence | null,
  today: string,
): string | null {
  if (!licence)
    return 'Your licence details are missing. Ask an administrator to add your profession, licence number, state and expiry date before you sign.';
  if (licence.expiresOn < today)
    return `Your licence expired on ${usDate(licence.expiresOn)}. Ask an administrator to update it before you sign.`;
  return null;
}

/**
 * True when the caller ran this order's tests: they submitted the results, or the session was booked
 * with their technician profile.
 */
export function ranTheTest(
  user: Pick<AuthUser, 'id' | 'technicianId'>,
  order: {
    resultsSubmittedById: string | null;
    appointment?: { technicianId: string | null } | null;
  },
): boolean {
  if (order.resultsSubmittedById && order.resultsSubmittedById === user.id)
    return true;
  return (
    !!user.technicianId && order.appointment?.technicianId === user.technicianId
  );
}

const refuse = (message: string) =>
  new AppException('SIGNER_NOT_ALLOWED', message, HttpStatus.FORBIDDEN);

/**
 * Checks that the caller may write or sign this report.
 * - Referring doctor reports (the default): only someone holding `report:diagnose`.
 * - Lab specialist reports: only someone holding `report:sign_lab`; to sign (not to save a draft)
 *   they also need a valid licence, and someone who ran the test may sign only as an audiologist.
 */
export function assertMaySign(
  user: AuthUser,
  kind: ReportSigner,
  opts: {
    signing: boolean;
    ranTest: boolean;
    licence: SignerLicence | null;
    today: string;
  },
): void {
  if (kind === 'referring_doctor') {
    if (!hasPermission(user, 'report:diagnose'))
      throw refuse(
        'The referring doctor signs the reports of orders at this location.',
      );
    return;
  }
  if (!hasPermission(user, 'report:sign_lab'))
    throw refuse(
      "The lab's specialist signs the reports of orders at this location. You can add your own diagnosis once the report is signed.",
    );
  if (opts.ranTest && opts.licence?.profession !== 'audiologist')
    throw refuse(
      'You ran this test, so another specialist must sign the report. Only an audiologist may sign a test they ran.',
    );
  if (!opts.signing) return;
  const problem = licenceProblem(opts.licence, opts.today);
  if (problem)
    throw conflict('LICENCE_INVALID', problem, { fields: ['licence'] });
}

/**
 * The same rules as `assertMaySign` when signing, as data for the screen: why the caller cannot write
 * or sign this report, or null when they may sign.
 */
export function signerCheck(
  user: AuthUser,
  kind: ReportSigner,
  opts: { ranTest: boolean; licence: SignerLicence | null; today: string },
): SignerCheck | null {
  try {
    assertMaySign(user, kind, { ...opts, signing: true });
    return null;
  } catch (e) {
    if (
      e instanceof AppException &&
      (e.code === 'SIGNER_NOT_ALLOWED' || e.code === 'LICENCE_INVALID')
    )
      return { code: e.code, message: e.message };
    throw e;
  }
}
