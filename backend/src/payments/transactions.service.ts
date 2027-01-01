import { Injectable } from '@nestjs/common';
import { AppError } from '../common/errors';
import { PrismaService } from '../prisma/prisma.service';
import { PAYMENT_INCLUDE } from './checkout.service';
import type { InPersonPaymentView } from './in-person.service';
import { toView, type ManualTransactionView } from './manual-transactions.service';
import { withPayer } from './payer-view';

export interface PersonTransactionsView {
  payments: Array<InPersonPaymentView & { paidOn: string | null }>;
  manual: ManualTransactionView[];
}

const include = { student: true, transactionBy: true } as const;
const order = [{ transactionDate: 'desc' }, { id: 'desc' }] as const;
const notFound = (what: string): AppError => new AppError(404, 'NOT_FOUND', `${what} not found`);

@Injectable()
export class TransactionsService {
  constructor(private readonly prisma: PrismaService) {}

  /** The paid registration payments covering this student, and the transactions entered by hand for them. */
  async forStudent(personId: number): Promise<PersonTransactionsView> {
    if (!(await this.prisma.person.findUnique({ where: { id: personId }, select: { id: true } }))) throw notFound('Person');
    const payments = await this.prisma.registrationPayment.findMany({
      where: { paid: true, studentFeePayments: { some: { studentId: personId } } },
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      include: { ...PAYMENT_INCLUDE, paidBy: true },
    });
    const manual = await this.prisma.manualTransaction.findMany({ where: { studentId: personId }, orderBy: [...order], include });
    return {
      payments: payments.map((p) => ({ ...withPayer(p), paidOn: (p.paidAt ?? p.updatedAt)?.toISOString() ?? null })),
      manual: manual.map(toView),
    };
  }

  async payment(id: number): Promise<InPersonPaymentView> {
    const p = await this.prisma.registrationPayment.findFirst({ where: { id, paid: true }, include: { ...PAYMENT_INCLUDE, paidBy: true } });
    if (!p) throw notFound('Payment');
    return withPayer(p);
  }

  async paidBy(personId: number | null): Promise<ManualTransactionView[]> {
    if (personId === null) return [];
    return (await this.prisma.manualTransaction.findMany({ where: { transactionById: personId }, orderBy: [...order], include })).map(toView);
  }

  /** "Not yours" and "does not exist" are the same 404. */
  async paidByOne(personId: number | null, id: number): Promise<ManualTransactionView> {
    const row = personId === null ? null : await this.prisma.manualTransaction.findFirst({ where: { id, transactionById: personId }, include });
    if (!row) throw notFound('Transaction');
    return toView(row);
  }
}
