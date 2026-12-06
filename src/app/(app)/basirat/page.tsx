import { requirePageRole } from "@/lib/current-user"
import { BasiratView } from "./basirat-view"

/** داشبورد بازاریابی — جذب و کمپین برای management و sales */
export default async function BasiratPage() {
  await requirePageRole("management", "sales")
  return <BasiratView />
}
