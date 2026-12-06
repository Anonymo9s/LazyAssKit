import { eq } from "drizzle-orm"
import { schema, type Tx } from "@/db"
import { HttpError } from "@/lib/api-utils"
import {
  PARTIAL_FILE_LOCK_CODE,
  PARTIAL_FILE_LOCK_MESSAGE,
  patientFileAllowsClinical,
  type PatientFileStatus,
} from "@/lib/patient-file"

/** قفل سخت اقدام بالینی/مالی — فقط مسیرهای سرور */
export function assertPatientFileAllowsClinical(
  row: { fileStatus?: PatientFileStatus | null },
): void {
  if (!patientFileAllowsClinical(row)) {
    throw new HttpError(409, PARTIAL_FILE_LOCK_MESSAGE, PARTIAL_FILE_LOCK_CODE)
  }
}

/** @deprecated نام قبلی */
export const assertPatientFileAllowsService = assertPatientFileAllowsClinical

/** بارگذاری وضعیت پرونده و قفل — برای مسیرهایی که فقط `patientId` دارند */
export async function assertPatientIdAllowsClinical(tx: Tx, patientId: string): Promise<void> {
  const [row] = await tx
    .select({ fileStatus: schema.patients.fileStatus })
    .from(schema.patients)
    .where(eq(schema.patients.id, patientId))
    .limit(1)
  if (!row) throw new HttpError(400, "بیمار پیدا نشد")
  assertPatientFileAllowsClinical(row)
}
