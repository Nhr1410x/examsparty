import { api, download } from "./api";
import { normalizeExamPayload, type ExamContent } from "./types";

export const jsonFiles =
  "application/json,.json,image/png,image/jpeg,image/webp";
const maxBytes = 12 * 1024 * 1024;

function* images(exam: ExamContent) {
  for (const q of exam.questions) {
    for (const blocks of [
      q.prompt,
      q.explanation,
      ...(q.options ?? []).map((o) => o.content),
      ...(q.statements ?? []).map((s) => s.content),
    ]) {
      for (const block of blocks) if (block.type === "image") yield block;
    }
  }
}

function dataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Không đọc được tệp ảnh."));
    reader.readAsDataURL(blob);
  });
}

export async function readExamFiles(files: File[], batch = false) {
  const json = files.filter(
    (file) => /\.json$/i.test(file.name) || file.type === "application/json",
  );
  if (json.length !== 1)
    throw new Error("Chọn một tệp JSON và các ảnh đi kèm nếu có.");
  if (files.reduce((sum, file) => sum + file.size, 0) > maxBytes)
    throw new Error("Tổng dữ liệu nhập tối đa 12 MB.");
  let parsed: unknown;
  try {
    parsed = JSON.parse(await json[0].text());
  } catch {
    throw new Error("Tệp JSON không đúng cú pháp.");
  }
  const items = Array.isArray(parsed) ? parsed : [parsed];
  if (!items.length) throw new Error("Tệp JSON không chứa đề thi nào.");
  if (!batch && items.length !== 1)
    throw new Error("Hãy chọn JSON chứa một đề thi.");
  const exams = items.map(normalizeExamPayload);
  const byName = new Map<string, File>();
  for (const file of files) {
    if (file === json[0]) continue;
    if (byName.has(file.name))
      throw new Error("Trùng tên tệp ảnh " + file.name);
    byName.set(file.name, file);
  }
  const cache = new Map<File, string>();
  for (const exam of exams) {
    for (const image of images(exam)) {
      const source = image.value || image.asset_id;
      if (typeof source !== "string" || !source.trim())
        throw new Error("Ảnh thiếu dữ liệu hoặc tên tệp.");
      if (/^https?:\/\//i.test(source))
        throw new Error("Hãy dùng ảnh Base64 hoặc chọn tệp ảnh cùng JSON.");
      if (source.startsWith("data:")) continue;
      const name = source.split(/[\\/]/).pop()!;
      const file = byName.get(name);
      if (file) {
        if (file.size > 2 * 1024 * 1024)
          throw new Error("Ảnh " + name + " vượt quá 2 MB.");
        if (!cache.has(file)) {
          const encoded = await dataUrl(file);
          cache.set(file, file.type ? encoded : encoded.split(",")[1]);
        }
        image.value = cache.get(file);
        delete image.asset_id;
      } else if (/\.(png|jpe?g|webp)$/i.test(name)) {
        throw new Error("Hãy chọn thêm ảnh " + name + " cùng tệp JSON.");
      }
    }
  }
  if (new Blob([JSON.stringify(exams)]).size > maxBytes)
    throw new Error("Dữ liệu sau khi nhúng ảnh vượt quá 12 MB.");
  return exams;
}

export function hasInlineImages(exam: ExamContent) {
  return Array.from(images(exam)).some((image) => image.value);
}

export async function preparePreview(exam: ExamContent) {
  if (!hasInlineImages(exam)) return exam;
  const result = await api<{ content: ExamContent }>(
    "/contributions/import",
    "POST",
    [exam],
  );
  return result.content;
}

export async function downloadExam(exam: ExamContent) {
  const copy = structuredClone(exam);
  const cache = new Map<string, string>();
  for (const image of images(copy)) {
    if (!image.asset_id) continue;
    if (!cache.has(image.asset_id)) {
      const response = await fetch("/api/assets/" + image.asset_id);
      if (!response.ok) throw new Error("Không tải được ảnh để lưu vào JSON.");
      cache.set(image.asset_id, await dataUrl(await response.blob()));
    }
    image.value = cache.get(image.asset_id);
    delete image.asset_id;
  }
  if (new Blob([JSON.stringify(copy, null, 2)]).size > maxBytes)
    throw new Error("Đề có ảnh vượt quá giới hạn JSON 12 MB.");
  download((copy.title || "de-thi") + ".json", copy);
}
