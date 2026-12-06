// پل دیتابیسِ «ویزیت مراجع لاین» — جدا از `line-visit.ts` تا آن فایل کلاینت‌پذیر بماند.
import { and, eq } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { LINE_VISIT_SERVICE_NAME } from "./line-visit"

/** شناسهٔ خدمتِ صفرریالیِ لاین؛ نبود، همان‌جا ساخته می‌شود (داخل تراکنشِ صداکننده) */
export async function lineVisitServiceId(tx: Tx, tenantId: string, lineId: string): Promise<string> {
  const [existing] = await tx
    .select({ id: schema.serviceCatalog.id })
    .from(schema.serviceCatalog)
    .where(and(eq(schema.serviceCatalog.lineId, lineId), eq(schema.serviceCatalog.name, LINE_VISIT_SERVICE_NAME)))
    .limit(1)
  if (existing) return existing.id
  const [created] = await tx
    .insert(schema.serviceCatalog)
    .values({
      tenantId,
      lineId,
      name: LINE_VISIT_SERVICE_NAME,
      pricingModel: "fixed",
      defaultPrice: 0,
      active: true,
    })
    .returning({ id: schema.serviceCatalog.id })
  return created.id
}
