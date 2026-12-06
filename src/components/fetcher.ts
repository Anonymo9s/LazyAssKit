// کلاینت fetch مشترک UI — خطای فارسی سرور را throw می‌کند و روی 401 به /login می‌فرستد.
type ApiFetchOptions = Omit<RequestInit, "body"> & { body?: unknown }

/** خطای `apiFetch` — `code` اختیاری از بدنهٔ سرور می‌آید، برای رفتار پایدار به‌جای مچ‌کردن پیام */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message)
    this.name = "ApiError"
  }
}

export async function apiFetch<T = unknown>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const { body, headers, ...rest } = opts
  const response = await fetch(path, {
    ...rest,
    headers: {
      ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })

  if (response.status === 401) {
    // بارگذاری کامل عمدی است: وضعیت کلاینتِ نشستِ منقضی نباید بماند
    window.location.assign(new URL("/login", window.location.origin))
    throw new Error("ابتدا وارد حساب کاربری شوید")
  }

  if (!response.ok) {
    const data = (await response.json().catch(() => null)) as { error?: string; code?: string } | null
    throw new ApiError(data?.error ?? "خطایی رخ داد", data?.code)
  }

  if (response.status === 204) return undefined as T
  return response.json() as Promise<T>
}
