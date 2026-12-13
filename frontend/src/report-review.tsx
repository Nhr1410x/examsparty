import { useEffect, useRef, useState } from "react";
import { ArrowLeft, CheckCircle2, Pencil, Save } from "lucide-react";
import { api, useLoad } from "./api";
import { Blocks, ErrorMessage, Loading, Notice, QuestionEditor } from "./components";
import { getPromptPlainText } from "./report-modal";
import { typeLabels, type Question, type ReportItem } from "./types";

interface ReviewData {
  target: { id: string; version: number };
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
  onAccepted: () => void;
}) {
  const { data, error, loading, setData } = useLoad<ReviewData>(`/admin/reports/${report.id}/question`);
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), []);
  return (
    <div className="report-review">
      <button type="button" className="button secondary button-step-press" onClick={onBack}>
        <ArrowLeft size={16} /> Danh sách báo cáo
      </button>
      <header>
        <h2 ref={heading} tabIndex={-1}>{report.details?.question_label || "Câu hỏi được báo lỗi"}</h2>
        {report.exam_title && <p className="muted">{report.exam_title}</p>}
      </header>
      <ErrorMessage error={error} />
      {loading ? <Loading /> : data && (
        <ReportQuestion
          key={report.id}
          reportId={report.id}
          data={data}
          onAccepted={onAccepted}
          onSaved={(saved) => setData({ ...data, ...saved })}
        />
      )}
      {!loading && error && report.details?.question_content && (
        <section className="panel report-review-section">
          <h3>Nội dung trong báo cáo</h3>
          <p>{report.details.question_content}</p>
          {report.suggested_answer && <p className="report-proposal">{report.suggested_answer}</p>}
          <p>{report.message}</p>
        </section>
      )}
    </div>
  );
}

function ReportQuestion({ reportId, data, onAccepted, onSaved }: {
  reportId: string;
  data: ReviewData;
  onAccepted: () => void;
  onSaved: (saved: SavedQuestion) => void;
}) {
  const { question: q, suggested_answer: proposal, suggested_explanation: explanation } = data;
  const [optionIds, setOptionIds] = useState(() => proposedOptions(data));
  const [statements, setStatements] = useState(() => proposedStatements(data));
  const [draft, setDraft] = useState<Question | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState<unknown>(null);
  const editorHeading = useRef<HTMLHeadingElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const editing = draft !== null;
  const choices = q.type === "single_choice" || q.type === "multiple_choice";
  const trueFalse = q.type === "true_false";
  const editable = !editing && data.status === "open" && Boolean(proposal);
  const needsOptions = Boolean(proposal && choices && !optionIds.length);
  const needsStatements = Boolean(proposal && trueFalse && !Object.keys(statements).length);

  useEffect(() => {
    if (editing) editorHeading.current?.focus();
    if (saved) editButton.current?.focus();
  }, [editing, saved]);

  function startEditing(fromProposal = false) {
    const next = { ...q };
    if (fromProposal) {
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
    }
    if (!next.explanation.length) next.explanation = [{ type: "text", value: "" }];
    setSaved(false);
    setIssue(null);
    setDraft(next);
  }

  async function save() {
    if (!draft) return;
    setBusy(true);
    setIssue(null);
    const { answer, options, statements, explanation, rubric } = draft;
    try {
      const result = await api<SavedQuestion>(`/admin/reports/${reportId}/question`, "PUT", {
        target: data.target,
        changes: {
          answer: answer?.accepted
            ? { ...answer, accepted: answer.accepted.map((value) => value.trim()).filter(Boolean) }
            : answer,
          options,
          statements,
          explanation,
          rubric,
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
      onAccepted();
    } catch (err) {
      setIssue(err);
    } finally {
      setBusy(false);
    }
  }

  const reference = (
    <>
      <section className="panel report-review-section">
        <h3>Nội dung câu hỏi <span className="badge">{typeLabels[q.type]}</span></h3>
        <Blocks blocks={q.prompt} />
        <div className="row between wrap report-review-heading">
          <h3>Đáp án</h3>
          {!editing && (
            <button
              ref={editButton}
              type="button"
              className="button small secondary button-step-press"
              disabled={busy}
              onClick={() => startEditing()}
            >
              <Pencil size={15} /> Chỉnh sửa đáp án và lời giải
            </button>
          )}
        </div>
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
            <div className={`report-review-answer${selected ? " report-proposal" : ""}`} key={option.id}>
              {editable && (
                <input
                  type={q.type === "single_choice" ? "radio" : "checkbox"}
                  name="report-proposed-option"
                  aria-label={`Chọn phương án ${String.fromCharCode(65 + index)}`}
                  checked={selected}
                  disabled={busy}
                  onChange={() => setOptionIds((ids) => q.type === "single_choice"
                    ? [option.id]
                    : selected ? ids.filter((id) => id !== option.id) : [...ids, option.id])}
                />
              )}
              <strong>{String.fromCharCode(65 + index)}</strong>
              <div className="report-review-answer-content">
                <Blocks blocks={option.content} />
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
                <span className="small muted">Đáp án hiện tại · {statement.answer ? "Đúng" : "Sai"}</span>
                {value !== undefined && <span className="small">Đề xuất · {value ? "Đúng" : "Sai"}</span>}
              </div>
              {editable && (
                <select
                  aria-label={`Đề xuất cho nhận định ${index + 1}`}
                  value={value === undefined ? "" : String(value)}
                  disabled={busy}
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
      </section>
    </>
  );

  return (
    <>
      {saved && <Notice>Đã lưu đáp án và lời giải.</Notice>}
      {draft ? (
        <div className="report-review-workspace">
          <div className="report-review-reference">{reference}</div>
          <form
            className="panel report-review-section"
            onSubmit={(event) => {
              event.preventDefault();
              void save();
            }}
          >
            <h3 ref={editorHeading} tabIndex={-1}>Chỉnh sửa đáp án và lời giải</h3>
            <fieldset className="report-review-fields" disabled={busy}>
              <QuestionEditor q={draft} onChange={setDraft} answersOnly />
            </fieldset>
            <ErrorMessage error={issue} />
            <div className="row wrap report-review-actions">
              <button type="submit" className="button primary button-step-press" disabled={busy}>
                <Save size={16} /> {busy ? "Đang lưu…" : "Lưu chỉnh sửa"}
              </button>
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => {
                  setDraft(null);
                  setIssue(null);
                }}
              >
                Hủy chỉnh sửa
              </button>
            </div>
          </form>
        </div>
      ) : (
        <>
          {reference}
          <ErrorMessage error={issue} />
          {data.status === "open" && (proposal || explanation) && (
            <div className="row wrap report-review-actions">
              <button
                type="button"
                className="button primary button-step-press"
                disabled={busy || needsOptions || needsStatements}
                onClick={accept}
              >
                <CheckCircle2 size={16} /> {busy ? "Đang lưu…" : "Chấp nhận đề xuất"}
              </button>
              <button
                type="button"
                className="button secondary button-step-press"
                disabled={busy}
                onClick={() => startEditing(true)}
              >
                <Pencil size={16} /> Chỉnh sửa đề xuất
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}
