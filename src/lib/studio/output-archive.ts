import { lstat } from "node:fs/promises"

import { slideFileName, studioAbsolutePath, studioKeys } from "./storage"
import type { OutputAsset } from "./types"

export type OutputPngFile = {
  absolutePath: string
  fileName: string
  slide: number
}

export class OutputArchiveError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "OutputArchiveError"
  }
}

/**
 * فایل‌های PNG یک سری را برای ZIP آماده می‌کند.
 *
 * `set.json` روی دیسک است و نباید کورکورانه به نام فایل داخل آن اعتماد کرد.
 * نام هر عکس باید دقیقاً همان نامی باشد که سرور برای شمارهٔ اسلاید می‌سازد؛
 * این چک جلوی پیمایش مسیر، خواندن سری دیگر و نام تکراری داخل ZIP را می‌گیرد.
 */
export async function resolveOutputPngFiles(
  tenantId: string,
  outputId: string,
  slideCount: number,
  assets: readonly OutputAsset[],
): Promise<OutputPngFile[]> {
  const pngs = assets.filter((asset) => asset.kind === "png").sort((a, b) => a.slide - b.slide)
  const seenSlides = new Set<number>()

  return Promise.all(
    pngs.map(async (asset) => {
      const validSlide = Number.isInteger(asset.slide) && asset.slide >= 1 && asset.slide <= slideCount
      const expectedName = validSlide ? slideFileName(asset.slide, "png") : null
      if (!expectedName || asset.file !== expectedName || seenSlides.has(asset.slide)) {
        throw new OutputArchiveError("فهرست تصاویر خروجی نامعتبر است")
      }
      seenSlides.add(asset.slide)

      const absolutePath = studioAbsolutePath(
        `${studioKeys.outputDir(tenantId, outputId)}/${expectedName}`,
      )
      if (!absolutePath) throw new OutputArchiveError("مسیر تصویر خروجی نامعتبر است")

      const info = await lstat(absolutePath).catch(() => null)
      if (!info?.isFile() || info.isSymbolicLink()) {
        throw new OutputArchiveError("یکی از تصاویر خروجی روی دیسک پیدا نشد")
      }

      return { absolutePath, fileName: expectedName, slide: asset.slide }
    }),
  )
}
