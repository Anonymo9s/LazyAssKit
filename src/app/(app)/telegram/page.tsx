import { redirect } from "next/navigation"
import { currentUser } from "@/lib/current-user"
import { TelegramPairingView } from "./telegram-pairing-view"

export default async function TelegramPage() {
  const user = await currentUser()
  if (!user.owner || user.role !== "management") redirect("/")
  return <TelegramPairingView />
}
