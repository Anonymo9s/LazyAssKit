import { redirect } from "next/navigation"

/** استودیوی محتوا از محصول برداشته شد — لینک‌های قدیمی به بازاریابی می‌روند. */
export default function StudioPage() {
  redirect("/marketing")
}
