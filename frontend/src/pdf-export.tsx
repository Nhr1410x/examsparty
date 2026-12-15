import { useId, useRef, useState } from "react";
import { FileDown, Printer, X } from "lucide-react";
import { api } from "./api";
import type { ExamContent, Question } from "./types";

const modes = [
  ["questions", "Chỉ đề thi", "In đề để làm bài, không kèm đáp án."],
  ["end", "Đáp án cuối đề", "Bảng đáp án và lời giải bắt đầu ở trang mới."],
  ["inline", "Đáp án dưới từng câu", "Xem ngay đáp án và lời giải khi ôn tập."],
] as const;
export type PdfMode = (typeof modes)[number][0];
export type Paper = Pick<
  ExamContent,
  "title" | "subject" | "grade" | "questions"
> &
  Partial<Pick<ExamContent, "settings">>;
type Bank = {
  url: string;
  subject?: string;
  selected?: string[];
  total?: number;
};
type Source = { exam: Paper; bank?: never } | { bank: Bank; exam?: never };

export async function loadBank(bank: Bank): Promise<Paper> {
  const limit = 100;
  const selected = new Set(bank.selected);
  const questions = new Map<string, Question>();
  type Row = { id: string } & (Question | { content: Question });
  for (let page = 1; ; page++) {
    const { items, total } = await api<{ items: Row[]; total?: number }>(
      `${bank.url}&page=${page}&limit=${limit}`,
    );
    for (const row of items) {
      if (!selected.size || selected.has(row.id))
        questions.set(row.id, "content" in row ? row.content : row);
    }
    if (
      items.length < limit ||
      (total !== undefined && page * limit >= total) ||
      (selected.size && questions.size === selected.size)
    )
      break;
  }
  const expected = selected.size || bank.total;
  if (expected && questions.size !== expected)
    throw new Error(
      "Ngân hàng đã thay đổi. Hãy tải lại danh sách rồi xuất lại.",
    );
  return {
    title: "Ngân hàng câu hỏi",
    subject: bank.subject || "",
    grade: "",
    questions: [...questions.values()],
  };
}

export function PdfExport({
  exam,
  bank,
  questionsOnly,
  small,
}: Source & { questionsOnly?: boolean; small?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [mode, setMode] = useState<PdfMode>("end");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function print() {
    setBusy(true);
    setError("");
    try {
      const paper = exam ?? (await loadBank(bank));
      if (!paper.questions.length) throw new Error("Chưa có câu hỏi để xuất.");
      const { printPaper } = await import("./print-paper");
      if (!dialog.current?.open) return;
      await printPaper(paper, questionsOnly ? "questions" : mode);
      dialog.current?.close();
    } catch (cause) {
      setError(
        cause instanceof Error
          ? cause.message
          : "Không thể tạo bản in. Vui lòng thử lại.",
      );
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <button
        type="button"
        className={`button secondary${small ? " small" : ""}`}
        onClick={() => {
          setError("");
          dialog.current?.showModal();
        }}
      >
        <FileDown size={16} /> Xuất PDF
      </button>
      <dialog
        ref={dialog}
        className="pdf-dialog"
        aria-labelledby={id}
        onCancel={(event) => {
          if (busy) event.preventDefault();
        }}
      >
        <div className="row between">
          <h2 id={id}>Xuất PDF</h2>
          <button
            type="button"
            className="icon-button"
            aria-label="Đóng"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            <X size={18} />
          </button>
        </div>
        <p className="muted small">
          {exam
            ? `${exam.title} · ${exam.questions.length} câu`
            : bank.selected?.length
              ? `${bank.selected.length} câu đã chọn`
              : `Tất cả câu hỏi theo bộ lọc${bank.total ? " (" + bank.total + " câu)" : ""}`}
          {" · A4"}
        </p>
        {questionsOnly ? (
          <p>
            Chỉ xuất đề thi.{" "}
            {exam &&
              "Bạn có thể xuất kèm đáp án ở trang kết quả sau khi nộp bài."}
          </p>
        ) : (
          <div role="radiogroup" aria-label="Vị trí đáp án">
            {modes.map(([value, label, hint]) => (
              <label key={value}>
                <input
                  type="radio"
                  name={id}
                  value={value}
                  disabled={busy}
                  checked={mode === value}
                  onChange={() => setMode(value)}
                />
                <span>
                  <strong>{label}</strong>
                  <span className="muted small">{hint}</span>
                </span>
              </label>
            ))}
          </div>
        )}
        <p className="small">
          Trong hộp thoại in, chọn <strong>Lưu dưới dạng PDF</strong> rồi nhấn{" "}
          <strong>Lưu</strong>.
        </p>
        {error && (
          <p className="notice error" role="alert">
            {error}
          </p>
        )}
        <button
          type="button"
          className="button"
          disabled={busy}
          onClick={() => void print()}
        >
          <Printer size={16} />
          {busy ? "Đang tạo bản in…" : "In / Lưu PDF"}
        </button>
      </dialog>
    </>
  );
}
