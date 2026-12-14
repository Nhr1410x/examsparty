import { useLayoutEffect, useRef, useState } from "react";
import { Flag, X, Send, CheckCircle2, BookOpen } from "lucide-react";
import { api } from "./api";
import { ErrorMessage } from "./components";
import { REPORT_REASONS, type Question } from "./types";

export interface QuestionReportContext {
  examId?: string;
  examTitle?: string;
  questionId?: string;
  question?: Question;
  questionLabel?: string; // e.g. "Câu 3"
  questionPromptText?: string;
  currentAnswer?: string;
}

export function getPromptPlainText(blocks?: unknown): string {
  if (!Array.isArray(blocks)) return "";
  return blocks
    .map((b) => (b && typeof b === "object" && "value" in b ? String(b.value || "") : ""))
    .join(" ")
    .trim();
}

export function QuestionReportModal({
  isOpen,
  onClose,
  context,
}: {
  isOpen: boolean;
  onClose: () => void;
  context: QuestionReportContext;
}) {
  if (!isOpen) return null;
  return (
    <ReportDialog
      key={context.questionId || context.question?.client_id || context.questionLabel}
      context={context}
      onClose={onClose}
    />
  );
}

function ReportDialog({
  context,
  onClose,
}: {
  context: QuestionReportContext;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeTimer = useRef<number | undefined>(undefined);
  const [reason, setReason] = useState<(typeof REPORT_REASONS)[number]["value"]>("wrong_answer");
  const [errorDetail, setErrorDetail] = useState("");
  const [wrongOptionIds, setWrongOptionIds] = useState<string[]>([]);
  const [suggestedAnswer, setSuggestedAnswer] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<unknown>(null);
  const [success, setSuccess] = useState(false);

  const duplicate = reason === "duplicate_question";
  const question = context.question;
  const trueFalse = question?.type === "true_false";
  const options = trueFalse ? question.statements : question?.options;

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal?.();
    return () => {
      window.clearTimeout(closeTimer.current);
      element.close?.();
    };
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setIssue(null);
    setBusy(true);

    try {
      await api("/reports", "POST", {
        exam_id: context.examId || null,
        question_id: context.questionId || null,
        question_label: context.questionLabel || "",
        question_content: context.questionPromptText?.slice(0, 3000) || "",
        reason,
        suggested_answer: duplicate ? "" : suggestedAnswer.trim(),
        message: duplicate ? "" : message.trim(),
        details: {
          exam_title: context.examTitle || "",
          current_answer: context.currentAnswer || "",
          client_id: question?.client_id,
          option_order: options?.map(({ id }) => id),
          error_detail: errorDetail.trim(),
          wrong_option_ids: duplicate ? [] : wrongOptionIds,
        },
      });

      setSuccess(true);
      closeTimer.current = window.setTimeout(onClose, 1800);
    } catch (err) {
      setIssue(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="report-modal-backdrop"
      aria-modal="true"
      aria-labelledby="report-modal-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) onClose();
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && !busy) onClose();
      }}
    >
      <div className="report-modal-card">
        {/* Header */}
        <div className="report-modal-header">
          <div className="report-header-title-group">
            <span className="report-icon-badge" aria-hidden="true">
              <Flag size={18} />
            </span>
            <div>
              <h3 id="report-modal-title" className="report-title">
                Báo lỗi câu hỏi
              </h3>
              <p className="report-subtitle">
                {context.questionLabel || "Câu hỏi"}
                {context.examTitle ? ` • ${context.examTitle}` : ""}
              </p>
            </div>
          </div>
          <button
            type="button"
            className="icon-button report-close-btn"
            onClick={onClose}
            disabled={busy}
            aria-label="Đóng cửa sổ báo lỗi"
          >
            <X size={18} />
          </button>
        </div>

        {success ? (
          <div className="report-success-state" role="status">
            <CheckCircle2 size={40} className="report-success-icon" />
            <h4>Đã gửi phản ánh thành công!</h4>
            <p className="muted small">
              Cảm ơn bạn đã đóng góp! Ban biên tập sẽ đối chiếu và cập nhật lại câu hỏi
              trong thời gian sớm nhất.
            </p>
          </div>
        ) : (
          <form className="report-form" onSubmit={handleSubmit}>
            <div className="report-form-body">
              {context.questionPromptText && (
                <div className="report-question-preview">
                  <span className="preview-label">
                    <BookOpen size={13} /> Nội dung câu hỏi
                  </span>
                  <p className="preview-text">{context.questionPromptText}</p>
                </div>
              )}

              <fieldset disabled={busy}>
                <legend className="report-field-label">
                  Vấn đề gặp phải <span className="required-star">*</span>
                </legend>
                <div className="report-reasons-grid">
                  {REPORT_REASONS.map(({ value, label, desc }) => (
                    <label
                      key={value}
                      className={`report-reason-chip${reason === value ? " active" : ""}`}
                      title={desc}
                    >
                      <input
                        type="radio"
                        name="report-reason"
                        value={value}
                        checked={reason === value}
                        onChange={() => setReason(value)}
                        required
                      />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>

              <div className="report-field-group">
                <label className="report-field-label" htmlFor="report-error-detail">
                  {duplicate ? "Câu hỏi bị trùng" : "Nội dung bị sai"}
                  <span className="optional-tag">(tùy chọn)</span>
                </label>
                <textarea
                  id="report-error-detail"
                  className="report-textarea"
                  rows={2}
                  placeholder={duplicate
                    ? "Ghi số câu hoặc nội dung của câu trùng với câu này."
                    : "Ghi lại phần bị sai hoặc mô tả lỗi bạn thấy."}
                  maxLength={3000}
                  value={errorDetail}
                  onChange={(e) => setErrorDetail(e.target.value)}
                  disabled={busy}
                />
              </div>

              {!duplicate && options && options.length > 0 && (
                <fieldset disabled={busy}>
                  <legend className="report-field-label">
                    {trueFalse ? "Nhận định có lỗi" : "Phương án có lỗi"}
                    <span className="optional-tag">(nếu có, chọn một hoặc nhiều)</span>
                  </legend>
                  <div className="report-options-grid">
                    {options.map(({ id, content }, index) => {
                      const preview = getPromptPlainText(content) || content[0]?.alt || "Hình ảnh";
                      const checked = wrongOptionIds.includes(id);
                      return (
                        <label key={id} className="report-option" title={preview}>
                          <input
                            type="checkbox"
                            value={id}
                            checked={checked}
                            onChange={() => setWrongOptionIds(checked
                              ? wrongOptionIds.filter((item) => item !== id)
                              : [...wrongOptionIds, id])}
                          />
                          <strong>{trueFalse ? `Ý ${index + 1}` : String.fromCharCode(65 + index)}</strong>
                          <span>{preview}</span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {!duplicate && (
                <>
                  <div className="report-field-group">
                    <label className="report-field-label" htmlFor="report-suggested-answer">
                      Đáp án đúng theo bạn <span className="optional-tag">(tùy chọn)</span>
                    </label>
                    <input
                      id="report-suggested-answer"
                      type="text"
                      className="report-text-input"
                      placeholder={trueFalse ? "Ví dụ, ý 1 đúng, ý 2 sai" : "Nhập đáp án bạn cho là đúng"}
                      maxLength={500}
                      value={suggestedAnswer}
                      onChange={(e) => setSuggestedAnswer(e.target.value)}
                      disabled={busy}
                    />
                  </div>
                  <div className="report-field-group">
                    <label className="report-field-label" htmlFor="report-message-text">
                      Lời giải đề xuất <span className="optional-tag">(tùy chọn)</span>
                    </label>
                    <textarea
                      id="report-message-text"
                      className="report-textarea"
                      rows={2}
                      placeholder="Viết lời giải đúng để ban biên tập đối chiếu."
                      maxLength={2000}
                      value={message}
                      onChange={(e) => setMessage(e.target.value)}
                      disabled={busy}
                    />
                  </div>
                </>
              )}
            </div>

            <ErrorMessage error={issue} />

            {/* Footer action bar */}
            <div className="report-modal-footer">
              <button
                type="button"
                className="button secondary button-step-press"
                onClick={onClose}
                disabled={busy}
              >
                Hủy bỏ
              </button>
              <button
                type="submit"
                className="button primary button-step-press report-submit-btn"
                disabled={busy}
              >
                <Send size={15} />
                {busy ? "Đang gửi…" : "Gửi báo lỗi"}
              </button>
            </div>
          </form>
        )}
      </div>
    </dialog>
  );
}

export function QuestionReportButton({
  context,
  compact = false,
  className = "",
}: {
  context: QuestionReportContext;
  compact?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        className={`question-report-trigger-btn ${compact ? "compact" : ""} ${className}`}
        onClick={() => setOpen(true)}
        title="Báo lỗi câu hỏi này (sai đáp án, giải thích chưa hợp lý...)"
        aria-label="Báo lỗi câu hỏi này"
      >
        <Flag size={13} className="report-btn-flag" />
        {!compact && <span>Báo lỗi</span>}
      </button>

      <QuestionReportModal
        isOpen={open}
        onClose={() => setOpen(false)}
        context={context}
      />
    </>
  );
}
