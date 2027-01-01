-- AlterTable: when the payment was received (reports date by it); null on rows paid before this column existed. Old Rails ignores it.
ALTER TABLE "registration_payments" ADD COLUMN IF NOT EXISTS "paid_at" TIMESTAMP(6);
