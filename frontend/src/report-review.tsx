import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Flag, Pencil, Save, Trash2 } from "lucide-react";
import { api, useLoad } from "./api";
import { Blocks, ErrorMessage, Loading, Notice, QuestionEditor } from "./components";
import { getPromptPlainText } from "./report-modal";
import { REPORT_REASONS, type Question, type ReportItem } from "./types";

interface ReviewData {
  target: { id: string; version: number; exam_version?: number };
  can_delete?: boolean;
  delete_hint?: string;
  question: Question;
  suggested_answer: string | null;
  suggested_explanation: string;
  option_order?: string[];
  status: ReportItem["status"];
}
type SavedQuestion = Pick<ReviewData, "question" | "target">;

function proposedOptions({ question, suggested_answer, option_order }: ReviewData) {
  if (!suggested_answer || !question.options) return [];
  const options = question.options;
  const normalize = (text: string) => text.trim().normalize("NFC").toLocaleLowerCase("vi");
  const text = normalize(suggested_answer);
  const letters = text.match(/^(?:(?:phương án|đáp án|chọn)\s+)?([a-t](?:\s*(?:[,;/&+]|và)\s*[a-t])*)(?:\s*\(([^()]+)\))?\.?$/u);
  if (letters && Array.isArray(option_order)) {
    const ids = [...new Set(letters[1].split(/\s*(?:[,;/&+]|và)\s*/u).map(
      (letter) => option_order[letter.charCodeAt(0) - 97],
    ))];
    if (ids.length && ids.every((id) => options.some((option) => option.id === id)))
      return ids;
  }
  if (letters && !letters[2]) return [];
  const matching = options.filter((option) =>
    normalize(getPromptPlainText(option.content)) === normalize(letters?.[2] || text),
  );
  return matching.length === 1 ? [matching[0].id] : [];
}

function proposedStatements({ question, suggested_answer }: ReviewData) {
  const answers: Record<string, boolean> = {};
  if (!suggested_answer || !question.statements) return answers;
  const parts = suggested_answer.trim().normalize("NFC").split(/\s*[,;\n]\s*/);
  for (const [index, part] of parts.entries()) {
    const match = part.match(/^(?:(?:ý\s+)?([a-t]|\d{1,2})[).:\s]+)?(đúng|sai)\.?$/iu);
    if (!match || (!match[1] && parts.length !== question.statements.length)) return {};
    const label = match[1]?.toLowerCase();
    const position = label ? (/^\d/.test(label) ? Number(label) - 1 : label.charCodeAt(0) - 97) : index;
    const statement = question.statements[position];
    if (!statement || Object.hasOwn(answers, statement.id)) return {};
    answers[statement.id] = match[2].toLocaleLowerCase("vi") === "đúng";
  }
  return answers;
}

export function ReportQuestionReview({ report, onBack, onAccepted }: {
  report: ReportItem;
  onBack: () => void;
  onAccepted: (action: "accepted" | "deleted") => void;
}) {
  const { data, error, loading, setData } = useLoad<ReviewData>(`/admin/reports/${report.id}/question`);
  const heading = useRef<HTMLHeadingElement>(null);
  const [draft, setDraft] = useState<Question | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => heading.current?.focus(), []);
  const reason = REPORT_REASONS.find((r) => r.value === report.reason)?.label || "Báo lỗi";
  return (
    <div className="report-review container">
      <div className="row between wrap">
        <button
          type="button"
          className="button secondary small button-step-press"
          disabled={busy}
          onClick={() => {
            if (!draft || window.confirm("Bỏ các chỉnh sửa chưa lưu và quay lại danh sách?")) onBack();
          }}
        >
          <ArrowLeft size={16} /> Danh sách báo cáo
        </button>
        <span className="report-reason-pill tone-amber"><Flag size={14} /> {reason}</span>
      </div>
      <header>
        <h2 ref={heading} tabIndex={-1}>{report.details?.question_label || "Câu hỏi được báo lỗi"}</h2>
        {report.exam_title && <p className="muted">{report.exam_title}</p>}
      </header>
      <ErrorMessage error={error} />
      {loading ? <Loading /> : data && (
        <ReportQuestion
          key={report.id}
          report={report}
          data={data}
          draft={draft}
          setDraft={setDraft}
          busy={busy}
          setBusy={setBusy}
          onAccepted={onAccepted}
          onSaved={(saved) => setData({ ...data, ...saved })}
        />
      )}
      {!loading && error && (
        <section className="panel report-review-section">
          <h3>Nội dung trong báo cáo</h3>
          <p>{report.details?.question_content}</p>
          {report.details?.error_detail && <p>{report.details.error_detail}</p>}
          {report.suggested_answer && <p className="report-proposal">{report.suggested_answer}</p>}
          <p>{report.message}</p>
        </section>
      )}
    </div>
  );
}

function ReportQuestion({ report, data, draft, setDraft, busy, setBusy, onAccepted, onSaved }: {
  report: ReportItem;
  data: ReviewData;
  draft: Question | null;
  setDraft: (value: Question | null) => void;
  busy: boolean;
  setBusy: (value: boolean) => void;
  onAccepted: (action: "accepted" | "deleted") => void;
  onSaved: (saved: SavedQuestion) => void;
}) {
  const reportId = report.id;
  const { question: q, suggested_answer: proposal, suggested_explanation: explanation } = data;
  const [optionIds, setOptionIds] = useState(() => proposedOptions(data));
  const [statements, setStatements] = useState(() => proposedStatements(data));
  const [saved, setSaved] = useState(false);
  const [issue, setIssue] = useState<unknown>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const deletion = useRef<HTMLDialogElement>(null);
  const choices = q.type === "single_choice" || q.type === "multiple_choice";
  const trueFalse = q.type === "true_false";
  const editable = data.status === "open" && Boolean(proposal);
  const needsOptions = Boolean(proposal && choices && !optionIds.length);
  const needsStatements = Boolean(proposal && trueFalse && !Object.keys(statements).length);
  const flagged = new Set(Array.isArray(report.details?.wrong_option_ids) ? report.details.wrong_option_ids : []);
  const initial = q.explanation.length ? q : { ...q, explanation: [{ type: "text" as const, value: "" }] };

  function change(next: Question | null) {
    setSaved(false);
    setIssue(null);
    setDraft(next);
  }

  function showEditor() {
    const heading = editorHeading.current;
    heading?.focus({ preventScroll: true });
    heading?.closest("form")?.scrollIntoView?.({ block: "start" });
  }

  function editProposal() {
    const next = { ...initial };
    if (explanation) next.explanation = [{ type: "text", value: explanation }];
    if (proposal && choices && optionIds.length)
      next.answer = { ...q.answer, correct_option_ids: optionIds };
    if (proposal && trueFalse)
      next.statements = q.statements?.map((statement) => ({
        ...statement,
        answer: statements[statement.id] ?? statement.answer,
      }));
    if (proposal && q.type === "short_answer") {
      next.answer = { ...q.answer, accepted: [proposal] };
      if (!Number.isFinite(Number(proposal.replace(",", "."))))
        delete next.answer.numeric_tolerance;
    }
    if (proposal && q.type === "essay")
      next.explanation = [{ type: "text", value: proposal }, ...next.explanation];
    change(next);
    showEditor();
  }

  async function removeQuestion() {
    setBusy(true);
    setIssue(null);
    try {
      await api(`/admin/reports/${reportId}/question`, "DELETE", { target: data.target });
      onAccepted("deleted");
    } catch (err) {
      setIssue(err);
    } finally {
      deletion.current?.close();
      setBusy(false);
    }
  }

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setIssue(null);
    const { answer } = draft;
    try {
      const result = await api<SavedQuestion>(`/admin/reports/${reportId}/question`, "PUT", {
        target: data.target,
        question: {
          ...draft,
          tags: draft.tags.map((tag) => tag.trim()).filter(Boolean),
          answer: answer?.accepted
            ? { ...answer, accepted: answer.accepted.map((value) => value.trim()).filter(Boolean) }
            : answer,
        },
      });
      onSaved(result);
      const updated = { ...data, ...result };
      setOptionIds(proposedOptions(updated));
      setStatements(proposedStatements(updated));
      setDraft(null);
      setSaved(true);
    } catch (err) {
      setIssue(err);
    } finally {
      setBusy(false);
    }
  }

  async function accept() {
    setBusy(true);
    setIssue(null);
    try {
      await api(`/admin/reports/${reportId}/accept`, "POST", {
        target: data.target,
        correct_option_ids: proposal && choices ? optionIds : undefined,
        statement_answers: proposal && trueFalse ? statements : undefined,
      });
      onAccepted("accepted");
    } catch (err) {
      setIssue(err);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="report-review-workspace">
      <aside className="report-review-reference" aria-label="Đối chiếu báo cáo">
        <section className="panel report-review-section">
          <div className="row between wrap">
            <h3>Câu hỏi hiện tại</h3>
            <button type="button" className="button small secondary report-edit-jump"
              onClick={showEditor}>
              <Pencil size={14} /> Sửa câu hỏi
            </button>
          </div>
          <Blocks blocks={q.prompt} />
          {report.details?.error_detail && (
            <div className="report-error-detail">
              <strong>{report.reason === "duplicate_question" ? "Thông tin câu trùng" : "Nội dung bị sai"}</strong>
              <p>{report.details.error_detail}</p>
            </div>
          )}
          {proposal && (
            <div className="report-proposal">
              <strong>Đáp án người học đề xuất</strong>
              <p>{proposal}</p>
            </div>
          )}
          {editable && needsOptions && <p className="small muted">Chọn phương án tương ứng với đề xuất trước khi lưu.</p>}
          {editable && needsStatements && <p className="small muted">Chọn Đúng hoặc Sai cho các nhận định được đề xuất sửa.</p>}
          {choices && q.options?.map((option, index) => {
            const selected = optionIds.includes(option.id);
            const reportedPosition = data.option_order?.indexOf(option.id) ?? -1;
            return (
              <div className={`report-review-answer${selected ? " report-proposal" : ""}${q.answer?.correct_option_ids?.includes(option.id) ? " report-current" : ""}`} key={option.id}>
                {editable && (
                  <input
                    type={q.type === "single_choice" ? "radio" : "checkbox"}
                    name="report-proposed-option"
                    aria-label={`Chọn phương án ${String.fromCharCode(65 + index)}`}
                    checked={selected}
                    disabled={busy || !!draft}
                    onChange={() => setOptionIds((ids) => q.type === "single_choice"
                      ? [option.id]
                      : selected ? ids.filter((id) => id !== option.id) : [...ids, option.id])}
                  />
                )}
                <strong>{String.fromCharCode(65 + index)}</strong>
                <div className="report-review-answer-content">
                  <Blocks blocks={option.content} />
                  {flagged.has(option.id) && <span className="small report-flagged"><Flag size={12} /> Bị báo sai</span>}
                  {selected && (
                    <span className="small">
                      {reportedPosition >= 0 && reportedPosition !== index
                        ? `Đề xuất · phương án ${String.fromCharCode(65 + reportedPosition)} khi làm bài`
                        : "Phương án đề xuất"}
                    </span>
                  )}
                  {q.answer?.correct_option_ids?.includes(option.id) && <span className="small muted">Đáp án hiện tại</span>}
                </div>
              </div>
            );
          })}
          {trueFalse && q.statements?.map((statement, index) => {
            const value = statements[statement.id];
            return (
              <div className={`report-review-answer${value !== undefined ? " report-proposal" : ""}`} key={statement.id}>
                <strong>{index + 1}</strong>
                <div className="report-review-answer-content">
                  <Blocks blocks={statement.content} />
                  {flagged.has(statement.id) && <span className="small report-flagged"><Flag size={12} /> Bị báo sai</span>}
                  <span className="small muted">Đáp án hiện tại · {statement.answer ? "Đúng" : "Sai"}</span>
                  {value !== undefined && <span className="small">Đề xuất · {value ? "Đúng" : "Sai"}</span>}
                </div>
                {editable && (
                  <select
                    aria-label={`Đề xuất cho nhận định ${index + 1}`}
                    value={value === undefined ? "" : String(value)}
                    disabled={busy || !!draft}
                    onChange={(event) => {
                      const next = { ...statements };
                      if (event.target.value === "") delete next[statement.id];
                      else next[statement.id] = event.target.value === "true";
                      setStatements(next);
                    }}
                  >
                    <option value="">Giữ đáp án</option>
                    <option value="true">Đúng</option>
                    <option value="false">Sai</option>
                  </select>
                )}
              </div>
            );
          })}
          {q.type === "short_answer" && <p>Đáp án hiện tại · {q.answer?.accepted?.join(" · ")}</p>}
          {q.type === "essay" && q.rubric && <p>{q.rubric}</p>}
        </section>
        <section className="panel report-review-section">
          <h3>Lời giải hiện tại</h3>
          {q.explanation?.length ? <Blocks blocks={q.explanation} /> : <p className="muted">Chưa có lời giải.</p>}
          {explanation && (
            <div className="report-proposal">
              <strong>Lời giải người học đề xuất</strong>
              <p>{explanation}</p>
            </div>
          )}
          {data.status === "open" && (proposal || explanation) && (
            <div className="row wrap report-review-actions">
              <button
                type="button"
                className="button primary small button-step-press"
                disabled={busy || !!draft || needsOptions || needsStatements}
                onClick={accept}
              >
                <CheckCircle2 size={16} /> Chấp nhận đề xuất
              </button>
              <button
                type="button"
                className="button secondary small button-step-press"
                disabled={busy || !!draft}
                onClick={editProposal}
              >
                <Pencil size={16} /> Chỉnh sửa đề xuất
              </button>
            </div>
          )}
        </section>
      </aside>
      <form
        className="panel report-review-section report-editor"
        onSubmit={(event) => {
          event.preventDefault();
          void save();
        }}
      >
        <div className="report-editor-toolbar">
          <div className="row between wrap">
            <h3 ref={editorHeading} tabIndex={-1}>Sửa câu hỏi gốc</h3>
            <div className="row wrap report-review-actions">
              {data.can_delete && !draft && (
                <button type="button" className="button secondary small danger-text" disabled={busy}
                  onClick={() => deletion.current?.showModal()}>
                  <Trash2 size={16} /> Xóa câu trùng
                </button>
              )}
              {draft && (
                <button type="button" className="button secondary small" disabled={busy} onClick={() => change(null)}>
                  Hủy chỉnh sửa
                </button>
              )}
              <button type="submit" className="button primary small button-step-press" disabled={busy || !draft}>
                <Save size={16} /> Lưu chỉnh sửa
              </button>
            </div>
          </div>
          {saved && <Notice>Đã lưu thay đổi vào câu hỏi gốc.</Notice>}
          <ErrorMessage error={issue} />
          {draft && <p className="muted small">Còn thay đổi chưa lưu{data.target.exam_version
            ? " · Khi lưu, các đề dùng chung câu hỏi này cũng sẽ được cập nhật."
            : ""}</p>}
          {data.delete_hint && report.reason === "duplicate_question" && <p className="small muted">{data.delete_hint}</p>}
        </div>
        <fieldset className="report-review-fields" disabled={busy}>
          <QuestionEditor q={draft ?? initial} onChange={change} embedded />
        </fieldset>
      </form>
      {data.can_delete && (
        <dialog className="report-delete-dialog" ref={deletion} aria-labelledby="confirm-delete-title"
          onCancel={(event) => { if (busy) event.preventDefault(); }}>
          <h3 id="confirm-delete-title">Xóa câu trùng khỏi đề?</h3>
          <p><strong>{report.details?.question_label || "Câu hỏi đang duyệt"}</strong>{report.exam_title && ` · ${report.exam_title}`}</p>
          <div className="report-delete-preview"><Blocks blocks={q.prompt} /></div>
          <p>Thao tác này xóa câu trên khỏi đề và đánh dấu báo cáo đã giải quyết. Các đề khác và bài đã làm được giữ nguyên.</p>
          <div className="row wrap report-review-actions">
            <button type="button" className="button secondary" disabled={busy} onClick={() => deletion.current?.close()}>
              Hủy
            </button>
            <button type="button" className="button danger" disabled={busy} onClick={removeQuestion}>
              <Trash2 size={16} /> Xác nhận xóa
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}
