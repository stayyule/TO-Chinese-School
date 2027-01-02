import type { Prisma } from '@prisma/client';

const nonBlank = (s: string | null | undefined): string | null => (s && s.trim() !== '' ? s.trim() : null);

type Db = Pick<Prisma.TransactionClient, 'family' | 'person'>;

/**
 * Person#personal_email_address: a person with an own address uses that address's email (blank = none); otherwise the
 * first family, as parent then as child, each by id, whose address has a non-blank email. `own` is the person's address
 * when the caller already loaded it (null = the person has none); leave it undefined to have it loaded here.
 */
export async function personalEmailAddress(db: Db, personId: number, own?: { email: string | null } | null): Promise<string | null> {
  let address = own;
  if (address === undefined) {
    address = (await db.person.findUnique({ where: { id: personId }, select: { address: { select: { email: true } } } }))?.address ?? null;
  }
  if (address) return nonBlank(address.email);
  const select = { address: { select: { email: true } } } as const;
  const asParent = await db.family.findMany({ where: { OR: [{ parentOneId: personId }, { parentTwoId: personId }] }, orderBy: { id: 'asc' }, select });
  const asChild = await db.family.findMany({ where: { familiesChildren: { some: { childId: personId } } }, orderBy: { id: 'asc' }, select });
  for (const f of [...asParent, ...asChild]) {
    const email = nonBlank(f.address?.email);
    if (email) return email;
  }
  return null;
}
