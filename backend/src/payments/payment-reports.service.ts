import { Injectable } from '@nestjs/common';
import { AppError } from '../common/errors';
import { pacificDate, pacificDayToUtcRange } from '../common/pacific-date';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_INCLUDE } from './checkout.service';
import type { InPersonPaymentView } from './in-person.service';
import { withPayer } from './payer-view';

export interface ChargesCollectedView {
  schoolYearId: number;
  registrationFee: number;
  tuition: number;
  electiveClassFee: number;
  bookCharge: number;
  pvaDue: number;
  cccaDue: number;
}

/** Accounting reports over registration payments (old Accounting::RegistrationReportController). Manual transactions are not included. */
@Injectable()
export class PaymentReportsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Paid payments received (rows from before `paid_at` existed: last updated) on that Pacific day (the day mapped to a half-open UTC range), newest first. */
  async paymentsByDate(date: string): Promise<InPersonPaymentView[]> {
    let day;
    try {
      day = pacificDate(date);
    } catch {
      throw new AppError(422, 'VALIDATION_ERROR', 'Validation failed', { date: 'INVALID' });
    }
    const { start, end } = pacificDayToUtcRange(day);
    const rows = await this.prisma.registrationPayment.findMany({
      where: { paid: true, OR: [{ paidAt: { gte: start, lt: end } }, { paidAt: null, updatedAt: { gte: start, lt: end } }] },
      orderBy: [{ paidAt: { sort: 'desc', nulls: 'last' } }, { updatedAt: 'desc' }, { id: 'desc' }],
      include: { ...PAYMENT_INCLUDE, paidBy: true },
    });
    return rows.map(withPayer);
  }

  async chargesCollected(schoolYearId: number): Promise<ChargesCollectedView> {
    if (!(await this.prisma.schoolYear.findUnique({ where: { id: schoolYearId }, select: { id: true } }))) throw new AppError(404, 'SCHOOL_YEAR_NOT_FOUND', 'School year not found');
    const paid = { paid: true, schoolYearId };
    const fees = await this.prisma.studentFeePayment.aggregate({
      where: { registrationPayment: paid },
      _sum: { registrationFeeInCents: true, tuitionInCents: true, electiveClassFeeInCents: true, bookChargeInCents: true },
    });
    const dues = await this.prisma.registrationPayment.aggregate({ where: paid, _sum: { pvaDueInCents: true, cccaDueInCents: true } });
    return {
      schoolYearId,
      registrationFee: fees._sum.registrationFeeInCents ?? 0,
      tuition: fees._sum.tuitionInCents ?? 0,
      electiveClassFee: fees._sum.electiveClassFeeInCents ?? 0,
      bookCharge: fees._sum.bookChargeInCents ?? 0,
      pvaDue: dues._sum.pvaDueInCents ?? 0,
      cccaDue: dues._sum.cccaDueInCents ?? 0,
    };
  }
}
