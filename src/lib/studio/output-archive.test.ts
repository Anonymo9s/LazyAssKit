import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

import { OutputArchiveError, resolveOutputPngFiles } from "./output-archive"
import { studioAbsolutePath, studioKeys } from "./storage"
import type { OutputAsset } from "./types"

const TENANT = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
const OUTPUT = "dddddddd-dddd-4ddd-8ddd-dddddddddddd"

let root = ""
let previous: string | undefined

beforeEach(async () => {
  previous = process.env.STUDIO_STORAGE_DIR
  root = await mkdtemp(path.join(tmpdir(), "studio-archive-test-"))
  process.env.STUDIO_STORAGE_DIR = root
})

afterEach(async () => {
  process.env.STUDIO_STORAGE_DIR = previous
  await rm(root, { recursive: true, force: true })
})

async function put(name: string): Promise<void> {
  const dir = studioAbsolutePath(studioKeys.outputDir(TENANT, OUTPUT))!
  await mkdir(dir, { recursive: true })
  await writeFile(path.join(dir, name), new Uint8Array([0x89, 0x50, 0x4e, 0x47]))
}

function asset(slide: number, file = `slide-${String(slide).padStart(2, "0")}.png`): OutputAsset {
  return { slide, kind: "png", file, byteSize: 4, updatedAt: "2026-09-12T00:00:00.000Z" }
}

describe("فایل‌های ZIP خروجی استودیو", () => {
  it("فقط PNGها را با ترتیب شمارهٔ اسلاید برمی‌گرداند", async () => {
    await put("slide-01.png")
    await put("slide-02.png")
    const video: OutputAsset = {
      slide: 1,
      kind: "mp4",
      file: "slide-01.mp4",
      byteSize: 4,
      updatedAt: "2026-09-12T00:00:00.000Z",
    }

    const files = await resolveOutputPngFiles(TENANT, OUTPUT, 2, [asset(2), video, asset(1)])

    expect(files.map((file) => file.fileName)).toEqual(["slide-01.png", "slide-02.png"])
  })

  it("نام دستکاری‌شده یا تکراری را رد می‌کند", async () => {
    await expect(
      resolveOutputPngFiles(TENANT, OUTPUT, 2, [asset(1, "../other/slide-01.png")]),
    ).rejects.toBeInstanceOf(OutputArchiveError)
    await expect(resolveOutputPngFiles(TENANT, OUTPUT, 2, [asset(1), asset(1)])).rejects.toBeInstanceOf(
      OutputArchiveError,
    )
  })

  it("برای فایل گمشده ZIP ناقص تحویل نمی‌دهد", async () => {
    await expect(resolveOutputPngFiles(TENANT, OUTPUT, 1, [asset(1)])).rejects.toThrow(
      "یکی از تصاویر خروجی روی دیسک پیدا نشد",
    )
  })
})
