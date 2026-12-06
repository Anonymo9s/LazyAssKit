"use client";

import { useRouter } from "next/navigation";
import { LogOut } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * فقط آیکون: ردیف پای سایدبار در طرح `4b` جای دکمهٔ متنی ندارد (آواتار بعلاوهٔ
 * نام و نقش، همین). دکمهٔ متنی از عرض سایدبار می‌زد بیرون.
 */
export function LogoutButton() {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-label="خروج از حساب"
      title="خروج از حساب"
      className="flex-none text-muted-foreground"
      onClick={async () => {
        await fetch("/api/v1/auth/logout", { method: "POST" });
        router.replace("/login");
      }}
    >
      <LogOut className="size-4" strokeWidth={1.5} />
    </Button>
  );
}
