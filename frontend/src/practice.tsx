import { useState, useEffect, useRef, type ReactNode } from "react";
import {
  Link,
  Routes,
  Route,
  useParams,
  useNavigate,
  useMatch,
} from "react-router-dom";
import {
  ClipboardList,
  Copy,
  FileText,
  Plus,
  Trash2,
  ArrowLeft,
  LockKeyhole,
  Check,
  ChevronLeft,
  ChevronRight,
} from "lucide-react";
import { api, date, useLoad } from "./api";
import type { User } from "./types";
import "./practice.css";

const base = "/practice";
const manage = base + "/manage";
const types = {
  single_choice: "Chọn một",
  multiple_choice: "Chọn nhiều",
  true_false: "Đúng / sai",
  short_answer: "Trả lời ngắn",
  essay: "Tự luận",
};
type Kind = keyof typeof types;
type Question = {
  type: Kind;
  points: number;
  answer: string;
  prompt: string;
  criteria: { label: string; points: number }[];
  partial: boolean;
  tolerance: number | null;
};
type Sheet = {
  title: string;
  instructions: string;
  minutes: number | null;
  deadline: string | null;
  requireCode: boolean;
  reveal: string;
  ai: boolean;
  questions: Question[];
  paperName: string;
  keyName: string;
};
type Exam = {
  id: string;
  version: number;
  content: Sheet;
  code: string | null;
  aiAvailable: boolean;
};
type Grade = {
  status: string;
  awarded: number | null;
  reason?: string;
  criteria?: { id: number; points: number; reason: string }[];
};
type ResponseValue = string | string[] | Record<string, boolean>;
type Row = {
  id: string;
  learner: string;
  learner_code: string;
  started_at: string;
  submitted_at: string | null;
  score: number | null;
  grades: Grade[] | null;
  version: number;
};
type Attempt = Row & {
  serverTime: number;
  content: Sheet;
  expires_at: string | null;
  responses: Record<string, ResponseValue>;
  revision: number;
  answers?: string[];
  history: { question: number; grade: Grade; actor: string; at: string }[];
};
type List = {
  aiAvailable: boolean;
  items: {
    id: string;
    title: string;
    count: number;
    open: boolean;
    deadline: string | null;
  }[];
};
const status = (row: Row) =>
  !row.submitted_at
    ? "Đang làm"
    : row.grades?.some((g) => g.status === "review")
      ? "Cần chấm"
      : row.score === null
        ? "Đang chấm"
        : "Đã chấm";
const total = (qs: Question[]) =>
  Number(qs.reduce((sum, q) => sum + q.points, 0).toFixed(2));
const when = (s: Sheet) =>
  s.reveal === "after"
    ? "Sau khi chấm xong"
    : s.reveal === "deadline"
      ? "Sau hạn nộp"
      : "Không công bố";
const newQuestion = (type: Kind = "single_choice"): Question => ({
  type,
  answer: "",
  points: 1,
  prompt: "",
  criteria: type === "essay" ? [{ label: "", points: 1 }] : [],
  partial: false,
  tolerance: null,
});
function Back({ to = "/organize" }: { to?: string }) {
  return (
    <Link className="row pr-back" to={to}>
      <ArrowLeft size={16} />
      Quay lại
    </Link>
  );
}
function Intro({ sheet }: { sheet: Sheet }) {
  return (
    <section className="pr-stack">
      <h1>{sheet.title}</h1>
      <div className="row wrap muted">
        {sheet.questions.length} câu ·{" "}
        {sheet.minutes ? sheet.minutes + " phút" : "Không giới hạn thời lượng"}
        {sheet.deadline && " · Hạn nộp " + date(sheet.deadline)}
      </div>
      <p className="pr-text">{sheet.instructions}</p>
      <span>Điểm có khi chấm xong. Đáp án {when(sheet).toLowerCase()}.</span>
    </section>
  );
}
function Join() {
  const { code } = useParams();
  const navigate = useNavigate();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const path = base + "/join/" + code;
  return (
    <Loaded<{ content: Sheet; attempts: Row[] }> path={path}>
      {({ content, attempts }) => {
        const active = attempts.find((a) => !a.submitted_at);
        return (
          <section className="panel pr-login pr-stack">
            <Intro sheet={content} />
            <p>
              Hãy dùng cùng trình duyệt để tiếp tục bài và xem kết quả. Đề có
              thể làm lại khi còn mở.
            </p>
            {active ? (
              <Link className="button" to={"/practice/" + active.id}>
                Tiếp tục bài đang làm
              </Link>
            ) : (
              <form
                className="pr-stack"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    const { id } = await api<{ id: string }>(
                      path,
                      "POST",
                      Object.fromEntries(new FormData(e.currentTarget)),
                    );
                    navigate("/practice/" + id);
                  } catch (err) {
                    setError((err as Error).message);
                    setBusy(false);
                  }
                }}
              >
                <label>
                  Họ và tên
                  <input name="learner" maxLength={100} required />
                </label>
                <label>
                  Mã học viên {!content.requireCode && "(tùy chọn)"}
                  <input
                    name="code"
                    maxLength={60}
                    required={content.requireCode}
                  />
                </label>
                <Notice message={error} />
                <button className="button" disabled={busy}>
                  Bắt đầu
                </button>
              </form>
            )}
            {attempts
              .filter((a) => a.submitted_at)
              .map((a) => (
                <Link key={a.id} className="pr-back" to={"/practice/" + a.id}>
                  Xem bài đã nộp · {date(a.submitted_at!)}
                </Link>
              ))}
          </section>
        );
      }}
    </Loaded>
  );
}
function Paper({ url }: { url: string }) {
  const [pdf, setPdf] = useState<import("pdfjs-dist").PDFDocumentProxy>();
  const [page, setPage] = useState(1);
  const [error, setError] = useState("");
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let cancelled = false;
    let task: import("pdfjs-dist").PDFDocumentLoadingTask | undefined;
    async function load() {
      const [viewer, worker] = await Promise.all([
        import("pdfjs-dist"),
        import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
      ]);
      if (cancelled) return;
      viewer.GlobalWorkerOptions.workerSrc = worker.default;
      task = viewer.getDocument({
        url,
        isEvalSupported: false,
        enableXfa: false,
      });
      const doc = await task.promise;
      if (!cancelled) setPdf(doc);
    }
    load().catch(() => {
      if (!cancelled) setError("Không thể hiển thị PDF. Hãy tải tệp để đọc.");
    });
    return () => {
      cancelled = true;
      void task?.destroy();
    };
  }, [url]);
  useEffect(() => {
    if (!pdf) return;
    let cancelled = false;
    let rendering: import("pdfjs-dist").RenderTask | undefined;
    pdf
      .getPage(page)
      .then((p) => {
        if (cancelled || !canvas.current) return;
        const size = p.getViewport({ scale: 1 });
        const viewport = p.getViewport({
          scale: Math.min(1600 / size.width, 2400 / size.height),
        });
        canvas.current.width = viewport.width;
        canvas.current.height = viewport.height;
        rendering = p.render({ canvas: canvas.current, viewport });
        return rendering.promise;
      })
      .catch(() => {
        if (!cancelled) setError("Không thể đọc trang này.");
      });
    return () => {
      cancelled = true;
      rendering?.cancel();
    };
  }, [pdf, page]);
  return (
    <section className="panel pr-paper">
      <div className="row between wrap">
        <a className="pr-back row" href={url}>
          <FileText size={16} />
          Tải PDF
        </a>
        {pdf && (
          <div className="row">
            <button
              className="icon-button"
              aria-label="Trang trước"
              disabled={page <= 1}
              onClick={() => setPage(page - 1)}
            >
              <ChevronLeft size={18} />
            </button>
            {page} / {pdf.numPages}
            <button
              className="icon-button"
              aria-label="Trang sau"
              disabled={page >= pdf.numPages}
              onClick={() => setPage(page + 1)}
            >
              <ChevronRight size={18} />
            </button>
          </div>
        )}
      </div>
      <Notice message={error} />
      {!pdf && !error && <p>Đang tải đề…</p>}
      <canvas ref={canvas} aria-label={"Đề thi trang " + page} />
    </section>
  );
}
function ResponseField({
  q,
  value,
  change,
}: {
  q: Question;
  value?: ResponseValue;
  change: (v: ResponseValue) => void;
}) {
  if (q.type === "essay" || q.type === "short_answer") {
    return q.type === "essay" ? (
      <textarea
        rows={5}
        aria-label="Bài làm"
        maxLength={20000}
        value={String(value ?? "")}
        onChange={(e) => change(e.target.value)}
      />
    ) : (
      <input
        aria-label="Câu trả lời"
        maxLength={2000}
        value={String(value ?? "")}
        onChange={(e) => change(e.target.value)}
      />
    );
  }
  if (q.type === "true_false") {
    const selected = (value || {}) as Record<string, boolean>;
    return (
      <div className="pr-stack">
        {Array.from(
          {
            length:
              (q as Question & { count?: number }).count ?? q.answer.length,
          },
          (_, i) => (
            <div key={i} className="row">
              Ý {i + 1}
              {[true, false].map((v) => (
                <button
                  key={String(v)}
                  aria-pressed={selected[i + 1] === v}
                  className="button secondary small"
                  onClick={() => change({ ...selected, [i + 1]: v })}
                >
                  {v ? "Đúng" : "Sai"}
                </button>
              ))}
            </div>
          ),
        )}
      </div>
    );
  }
  const chosen = Array.isArray(value) ? value : [value];
  return (
    <div className="row wrap">
      {[..."ABCD"].map((v) => (
        <button
          key={v}
          className="button secondary"
          aria-pressed={chosen.includes(v)}
          onClick={() => {
            if (q.type === "single_choice") change(value === v ? "" : v);
            else {
              const current = Array.isArray(value) ? value : [];
              change(
                current.includes(v)
                  ? current.filter((a) => a !== v)
                  : [...current, v],
              );
            }
          }}
        >
          {v}
        </button>
      ))}
    </div>
  );
}
function Workspace({
  sheet,
  url,
  attempt,
  finished,
}: {
  sheet: Sheet;
  url: string;
  attempt?: Attempt;
  finished?: (a: Attempt) => void;
}) {
  const [answers, setAnswers] = useState(attempt?.responses ?? {});
  const [tab, setTab] = useState("paper");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const revision = useRef(attempt?.revision ?? 0);
  const saved = useRef(answers);
  const running = useRef<Promise<void> | null>(null);
  const blank = sheet.questions.filter((_, i) => {
    const v = answers[i + 1];
    return typeof v === "string" ? !v.trim() : !v || !Object.keys(v).length;
  }).length;
  async function save(finish: boolean) {
    if (!attempt || !finished) return;
    if (running.current) await running.current;
    if (!finish && answers === saved.current) return;
    setSaving(true);
    setMessage("");
    const pending = api<Attempt>(base + "/attempts/" + attempt.id, "PUT", {
      revision: revision.current,
      responses: answers,
      finish,
    })
      .then((data) => {
        revision.current = data.revision;
        saved.current = answers;
        if (data.submitted_at) finished(data);
      })
      .catch((err) => {
        setMessage(err.message);
        setSubmitting(false);
      })
      .finally(() => {
        setSaving(false);
        running.current = null;
      });
    running.current = pending;
    await pending;
  }
  useEffect(() => {
    if (
      !attempt ||
      submitting ||
      saving ||
      answers === saved.current ||
      message
    )
      return;
    const timer = setTimeout(() => void save(false), 600);
    return () => clearTimeout(timer);
  }, [answers, saving, submitting, message]);
  useEffect(() => {
    if (!attempt?.expires_at) return;
    const end =
      performance.now() + Date.parse(attempt.expires_at) - attempt.serverTime;
    const tick = () =>
      setRemaining(Math.max(0, Math.ceil((end - performance.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [attempt?.expires_at]);
  useEffect(() => {
    if (remaining === 0 && !submitting && !message) {
      setSubmitting(true);
      void save(true);
    }
  }, [remaining, submitting, message]);
  return (
    <>
      {attempt && (
        <div className="row wrap between">
          <h1>{sheet.title}</h1>
          <strong>{attempt.learner}</strong>
        </div>
      )}
      <div className="pr-mobile row">
        <button
          className="button secondary grow"
          aria-pressed={tab === "paper"}
          onClick={() => setTab("paper")}
        >
          Đọc đề
        </button>
        <button
          className="button secondary grow"
          aria-pressed={tab === "sheet"}
          onClick={() => setTab("sheet")}
        >
          Trả lời
        </button>
      </div>
      <div className={"pr-workspace pr-" + tab}>
        <div className="pr-document">
          <Paper url={url} />
        </div>
        <section className="panel pr-stack pr-sheet">
          <h2>Phiếu trả lời</h2>
          <fieldset disabled={submitting} className="pr-stack">
            {sheet.questions.map((q, i) => (
              <div className="pr-question pr-stack" key={i}>
                <strong>
                  Câu {i + 1} · {types[q.type]} · {q.points} điểm
                </strong>
                <ResponseField
                  q={q}
                  value={answers[i + 1]}
                  change={(v) => {
                    setMessage("");
                    setAnswers({ ...answers, [i + 1]: v });
                  }}
                />
              </div>
            ))}
          </fieldset>
        </section>
      </div>
      <div className="pr-actions pr-stack">
        <Notice message={message} />
        <div className="row wrap between">
          <span>
            Đã trả lời {sheet.questions.length - blank}/{sheet.questions.length}
          </span>
          {remaining !== null && (
            <strong>
              {Math.floor(remaining / 60)}:
              {String(remaining % 60).padStart(2, "0")}
            </strong>
          )}
          {attempt && (
            <>
              <span role="status">
                {saving
                  ? "Đang lưu…"
                  : answers === saved.current
                    ? "Đã lưu"
                    : "Chưa lưu"}
              </span>
              {message && (
                <button
                  className="button secondary small"
                  onClick={() => save(remaining === 0)}
                >
                  Thử lại
                </button>
              )}
              <button
                className="button"
                disabled={submitting}
                onClick={() => {
                  if (confirm("Còn " + blank + " câu trống. Nộp bài ngay?")) {
                    setSubmitting(true);
                    void save(true);
                  }
                }}
              >
                Nộp bài
              </button>
            </>
          )}
        </div>
      </div>
    </>
  );
}
function Player() {
  const { attempt } = useParams();
  const path = base + "/attempts/" + attempt;
  const { data, setData, error } = useLoad<Attempt>(path);
  useEffect(() => {
    if (
      !data?.submitted_at ||
      (data.score !== null && (data.answers || data.content.reveal === "never"))
    )
      return;
    const timer = setInterval(
      () =>
        api<Attempt>(path)
          .then(setData)
          .catch(() => {}),
      10000,
    );
    return () => clearInterval(timer);
  }, [data, path, setData]);
  if (error) return <Notice message={error} />;
  if (!data) return <p>Đang tải…</p>;
  if (!data.submitted_at)
    return (
      <Workspace
        key={data.id}
        sheet={data.content}
        url={"/api" + path + "/file"}
        attempt={data}
        finished={setData}
      />
    );
  return (
    <div className="panel pr-stack">
      <h1>{data.content.title}</h1>
      <div className="row">
        <Check size={20} />
        Đã nộp · {date(data.submitted_at)}
      </div>
      <small>Mã lượt {data.id}</small>
      <h2>{data.score === null ? status(data) : data.score + "/10 điểm"}</h2>
      {data.grades?.map((grade, i) => (
        <div className="pr-question pr-stack" key={i}>
          <strong>
            Câu {i + 1} · {grade.awarded ?? "Chờ chấm"} /{" "}
            {data.content.questions[i].points} điểm
          </strong>
          <span className="pr-text">{display(data.responses[i + 1])}</span>
          {data.answers?.[i] && <div>Đáp án tham khảo · {data.answers[i]}</div>}
          <Feedback grade={grade} />
        </div>
      ))}
    </div>
  );
}
function display(value?: ResponseValue) {
  if (!value) return "Bỏ trống";
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.join(", ") || "Bỏ trống";
  return (
    Object.entries(value)
      .map(([id, v]) => id + ". " + (v ? "Đúng" : "Sai"))
      .join(" · ") || "Bỏ trống"
  );
}
function Feedback({ grade }: { grade: Grade }) {
  return (
    <>
      {grade.reason && <p>{grade.reason}</p>}
      {grade.criteria?.map((c) => (
        <p key={c.id}>
          Tiêu chí {c.id} · {c.points} điểm · {c.reason}
        </p>
      ))}
    </>
  );
}
function Grades() {
  const { id } = useParams();
  const [filter, setFilter] = useState("");
  const [search, setSearch] = useState("");
  const [revision, setRevision] = useState(0);
  return (
    <Loaded<{ items: Row[]; aiCalls: number }>
      path={manage + "/" + id + "/grades"}
      revision={revision}
    >
      {({ items, aiCalls }) => {
        const states = ["Đang làm", "Đang chấm", "Cần chấm", "Đã chấm"];
        const shown = items.filter(
          (row) =>
            (!filter || status(row) === filter) &&
            (row.learner + " " + row.learner_code)
              .toLowerCase()
              .includes(search.trim().toLowerCase()),
        );
        return (
          <>
            <Back to={"/organize/" + id} />
            <div className="row between wrap">
              <h1>Bài nộp và điểm</h1>
              <button
                className="button secondary small"
                onClick={() => setRevision(revision + 1)}
              >
                Cập nhật
              </button>
            </div>
            <div className="row wrap">
              <strong>
                Đã nộp {items.filter((row) => row.submitted_at).length}
              </strong>
              {states.map((s) => (
                <span key={s}>
                  {s} · {items.filter((row) => status(row) === s).length}
                </span>
              ))}
            </div>
            {aiCalls > 0 && (
              <small>Đã gọi Gemini {aiCalls} lần cho đề này.</small>
            )}
            <div className="pr-grid">
              <input
                aria-label="Tìm học viên"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Tên hoặc mã học viên"
              />
              <select
                aria-label="Trạng thái"
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
              >
                <option value="">Mọi trạng thái</option>
                {states.map((s) => (
                  <option key={s}>{s}</option>
                ))}
              </select>
            </div>
            <div className="panel pr-table">
              <table>
                <thead>
                  <tr>
                    <th>Người làm</th>
                    <th>Mã học viên</th>
                    <th>Lượt</th>
                    <th>Bắt đầu</th>
                    <th>Nộp lúc</th>
                    <th>Điểm / 10</th>
                    <th>Trạng thái</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.map((row) => (
                    <tr key={row.id}>
                      <td>
                        <Link className="pr-back" to={row.id}>
                          {row.learner}
                        </Link>
                      </td>
                      <td>{row.learner_code || "—"}</td>
                      <td>{row.id.slice(0, 8)}</td>
                      <td>{date(row.started_at)}</td>
                      <td>{row.submitted_at ? date(row.submitted_at) : "—"}</td>
                      <td>{row.score ?? "—"}</td>
                      <td>{status(row)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {!shown.length && <p>Chưa có lượt làm phù hợp.</p>}
            </div>
          </>
        );
      }}
    </Loaded>
  );
}
function Review() {
  const { id, attempt } = useParams();
  const path = manage + "/" + id + "/grades/" + attempt;
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  return (
    <Loaded<Attempt> path={path} revision={revision}>
      {(row) => (
        <>
          <Back to={"/organize/" + id + "/grades"} />
          <h1>
            {row.learner} ·{" "}
            {row.score === null ? status(row) : row.score + "/10"}
          </h1>
          <div className="row wrap">
            <strong>
              {row.content.title} · Bản {row.version}
            </strong>
            <a
              className="pr-back"
              href={
                "/api" +
                manage +
                "/" +
                id +
                "/file/paper?version=" +
                row.version
              }
            >
              Tải đề đã làm
            </a>
          </div>
          <Notice message={message} />
          {row.content.questions.map((q, i) => {
            const grade = row.grades?.[i];
            return (
              <div className="panel pr-stack" key={i}>
                <strong>
                  Câu {i + 1} · {grade?.awarded ?? "Chờ chấm"} / {q.points} điểm
                </strong>
                {q.prompt && <div className="pr-text">{q.prompt}</div>}
                <div className="pr-text">
                  Bài làm · {display(row.responses[i + 1])}
                </div>
                {q.answer && <div>Đáp án · {q.answer}</div>}
                {q.criteria.map((c, j) => (
                  <span key={j}>
                    {j + 1}. {c.label} · {c.points} điểm
                  </span>
                ))}
                {grade && (
                  <>
                    <Feedback grade={grade} />
                    <form
                      className="row wrap"
                      onSubmit={async (e) => {
                        e.preventDefault();
                        const values = new FormData(e.currentTarget);
                        try {
                          await api(path, "PUT", {
                            index: i,
                            awarded: Number(values.get("score")),
                            reason: values.get("reason"),
                            revision: row.history.length,
                          });
                          setRevision(revision + 1);
                          setMessage("");
                        } catch (err) {
                          setMessage((err as Error).message);
                        }
                      }}
                    >
                      <input
                        required
                        name="score"
                        type="number"
                        step="0.01"
                        min="0"
                        max={q.points}
                        className="pr-points"
                        aria-label="Điểm"
                        placeholder="Điểm"
                      />
                      <input
                        required
                        name="reason"
                        maxLength={1000}
                        className="grow"
                        aria-label="Lý do"
                        placeholder="Nhận xét hoặc lý do chỉnh điểm"
                      />
                      <button className="button small">Lưu điểm</button>
                    </form>
                  </>
                )}
                {row.history
                  .filter((h) => h.question === i)
                  .map((h, j) => (
                    <small key={j}>
                      {date(h.at)} · {h.actor} ·{" "}
                      {h.grade.awarded ?? "Cần xem lại"} · {h.grade.reason}
                    </small>
                  ))}
              </div>
            );
          })}
        </>
      )}
    </Loaded>
  );
}
function History() {
  return (
    <Loaded<{ items: (Row & { title: string })[] }> path={base + "/recent"}>
      {({ items }) => (
        <>
          <Back to="/recent" />
          <h1>Bài làm qua liên kết</h1>
          {!items.length && <p>Chưa có bài làm trên trình duyệt này.</p>}
          {items.map((row) => (
            <Link
              key={row.id}
              className="panel row between wrap"
              to={"/practice/" + row.id}
            >
              <div className="pr-stack">
                <strong>{row.title}</strong>
                <span>
                  {row.learner} · {date(row.started_at)}
                </span>
              </div>
              <strong>
                {row.score !== null
                  ? row.score + "/10"
                  : row.submitted_at
                    ? "Chờ chấm"
                    : "Tiếp tục"}
              </strong>
            </Link>
          ))}
        </>
      )}
    </Loaded>
  );
}
export default function Practice() {
  const { attempt, code } = useParams();
  const history = useMatch("/practice-history");
  return (
    <div className="pr-root pr-stack">
      {attempt ? (
        <Player key={attempt} />
      ) : code ? (
        <Join />
      ) : history ? (
        <History />
      ) : (
        <Organizer />
      )}
    </div>
  );
}
function Notice({ message }: { message: string }) {
  return message ? (
    <div className="notice error" role="alert">
      {message}
    </div>
  ) : null;
}
function Loaded<T>({
  path,
  children,
  revision = 0,
}: {
  path: string;
  children: (data: T) => ReactNode;
  revision?: number;
}) {
  const { data, error } = useLoad<T>(path, revision);
  if (error) return <Notice message={error} />;
  return data ? children(data) : <p role="status">Đang tải…</p>;
}
function Organizer() {
  const { data, error } = useLoad<{ user: User | null }>("/session");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  if (!data) return <Notice message={error} />;
  if (!data.user)
    return (
      <form
        className="panel pr-login pr-stack"
        onSubmit={async (e) => {
          e.preventDefault();
          const fields = new FormData(e.currentTarget);
          setBusy(true);
          try {
            await api("/auth/login", "POST", Object.fromEntries(fields));
            location.reload();
          } catch (err) {
            setMessage((err as Error).message);
            setBusy(false);
          }
        }}
      >
        <LockKeyhole size={30} />
        <h1>Đề tôi tổ chức</h1>
        <p>
          Đăng nhập bằng tài khoản do quản trị viên cấp để tạo đề và xem bài
          nộp.
        </p>
        <label>
          Email
          <input required name="email" type="email" autoComplete="username" />
        </label>
        <label>
          Mật khẩu
          <input
            required
            name="password"
            type="password"
            autoComplete="current-password"
          />
        </label>
        <label>
          Mã xác thực hai bước (nếu có)
          <input name="otp" autoComplete="one-time-code" />
        </label>
        <Notice message={message} />
        <button className="button" disabled={busy}>
          Đăng nhập
        </button>
      </form>
    );
  return (
    <>
      <div className="row between wrap pr-account">
        <span>{data.user.email}</span>
        <button
          className="button secondary small"
          onClick={async () => {
            try {
              await api("/auth/logout", "POST");
              location.assign("/organize");
            } catch (err) {
              setMessage((err as Error).message);
            }
          }}
        >
          Đăng xuất
        </button>
      </div>
      <Notice message={message} />
      <Routes>
        <Route index element={<Library />} />
        <Route path=":id" element={<EditRoute />} />
        <Route path=":id/grades" element={<Grades />} />
        <Route path=":id/grades/:attempt" element={<Review />} />
      </Routes>
    </>
  );
}
function Library() {
  return (
    <Loaded<List> path={manage}>
      {(data) => (
        <>
          <div className="row between wrap">
            <h1>Đề tôi tổ chức</h1>
            <Link className="button" to="new">
              <Plus size={18} />
              Tạo đề qua liên kết
            </Link>
          </div>
          {!data.items.length && (
            <div className="panel pr-empty">
              <ClipboardList size={34} />
              <h2>Bạn chưa tạo đề nào</h2>
              <p>
                Tải đề PDF lên, nhập đáp án rồi gửi liên kết cho người làm bài.
              </p>
            </div>
          )}
          {data.items.map((item) => (
            <article key={item.id} className="panel row wrap between">
              <div className="pr-stack grow">
                <strong>{item.title}</strong>
                <div className="row wrap muted">
                  <span className={item.open ? "pr-open" : "badge"}>
                    {item.deadline && Date.parse(item.deadline) <= Date.now()
                      ? "Hết hạn"
                      : item.open
                        ? "Đang mở"
                        : "Chưa mở"}
                  </span>
                  {item.count} câu{" "}
                  {item.deadline && "· Hạn nộp " + date(item.deadline)}
                </div>
              </div>
              <div className="row wrap">
                <Link className="button secondary small" to={item.id}>
                  Quản lý đề
                </Link>
                <Link
                  className="button secondary small"
                  to={item.id + "/grades"}
                >
                  Bài nộp và điểm
                </Link>
              </div>
            </article>
          ))}
        </>
      )}
    </Loaded>
  );
}
function EditRoute() {
  const { id } = useParams();
  if (id === "new")
    return (
      <Loaded<List> path={manage}>
        {(data) => (
          <Editor
            initial={{
              id,
              version: 0,
              code: null,
              aiAvailable: data.aiAvailable,
              content: {
                title: "",
                instructions: "",
                minutes: 45,
                deadline: null,
                requireCode: false,
                reveal: "never",
                ai: false,
                questions: [],
                paperName: "",
                keyName: "",
              },
            }}
          />
        )}
      </Loaded>
    );
  return (
    <Loaded<Exam> path={manage + "/" + id}>
      {(data) => <Editor key={data.id} initial={data} />}
    </Loaded>
  );
}
function Editor({ initial }: { initial: Exam }) {
  const [exam, setExam] = useState(initial);
  const [sheet, setSheet] = useState(initial.content);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState(false);
  const [batch, setBatch] = useState("");
  const [paper, setPaper] = useState<File>();
  const [keyFile, setKeyFile] = useState<File>();
  const navigate = useNavigate();
  const form = useRef<HTMLFormElement>(null);
  const url = manage + "/" + exam.id;
  const link = location.origin + "/join/" + exam.code;
  const dirty = sheet !== exam.content || !!paper || !!keyFile;
  const update = (patch: Partial<Sheet>) => setSheet({ ...sheet, ...patch });
  const edit = (i: number, q: Question) =>
    update({ questions: sheet.questions.map((v, j) => (j === i ? q : v)) });
  const fileUrl = "/api" + url + "/file/paper?version=" + exam.version;
  async function action(command: string) {
    setMessage("");
    setBusy(true);
    try {
      let result: Exam;
      if (command === "save") {
        const data = new FormData();
        const { paperName, keyName, ...fields } = sheet;
        data.set("data", JSON.stringify({ ...fields, version: exam.version }));
        if (paper) data.set("paper", paper);
        if (keyFile) data.set("key", keyFile);
        result = await api<Exam>(url, "POST", data);
        if (exam.id === "new") {
          navigate("/organize/" + result.id, { replace: true });
          return;
        }
        setPaper(undefined);
        setKeyFile(undefined);
        form.current
          ?.querySelectorAll<HTMLInputElement>('input[type="file"]')
          .forEach((input) => (input.value = ""));
      } else {
        result = await api<Exam>(url + "/share", "POST", {
          action: command,
          version: exam.version,
        });
      }
      setExam(result);
      setSheet(result.content);
      setMessage(command === "save" ? "Đã lưu bản nháp." : "");
      window.scrollTo(0, 0);
    } catch (err) {
      setMessage((err as Error).message);
      window.scrollTo(0, 0);
    } finally {
      setBusy(false);
    }
  }
  if (preview)
    return (
      <>
        <div className="row between wrap">
          <button
            className="button secondary"
            onClick={() => setPreview(false)}
          >
            Trở về soạn đề
          </button>
          <span>Chế độ làm thử · Không lưu điểm</span>
        </div>
        <Intro sheet={sheet} />
        <Workspace sheet={sheet} url={fileUrl} />
      </>
    );
  return (
    <>
      <div className="row between wrap">
        <Back />
        {exam.version > 0 && (
          <Link className="button secondary small" to={"grades"}>
            Bài nộp và điểm
          </Link>
        )}
      </div>
      <h1>{exam.version ? "Quản lý đề" : "Tạo đề qua liên kết"}</h1>
      {message && (
        <div
          role="status"
          className={message.startsWith("Đã") ? "notice" : "notice error"}
        >
          {message}
        </div>
      )}
      {exam.code && (
        <section className="panel pr-stack">
          <h2>Liên kết tham gia</h2>
          <p>Ai có liên kết đều có thể làm bài khi đề đang mở.</p>
          <div className="row wrap">
            <input
              className="grow"
              aria-label="Liên kết tham gia"
              value={link}
              readOnly
              onFocus={(e) => e.target.select()}
            />
            <button
              className="button"
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(link);
                  setMessage("Đã sao chép liên kết.");
                } catch {
                  setMessage("Chọn liên kết và sao chép thủ công.");
                }
              }}
            >
              <Copy size={16} />
              Sao chép
            </button>
          </div>
          <div className="row wrap">
            <button
              className="button secondary"
              disabled={busy}
              onClick={() =>
                confirm("Liên kết cũ sẽ ngừng nhận lượt mới. Tiếp tục?") &&
                action("rotate")
              }
            >
              Đổi liên kết
            </button>
            <button
              className="button secondary"
              disabled={busy}
              onClick={() => action("close")}
            >
              Đóng đề để sửa
            </button>
          </div>
        </section>
      )}
      <form
        ref={form}
        className="pr-stack"
        onSubmit={(e) => {
          e.preventDefault();
          void action("save");
        }}
      >
        <fieldset disabled={!!exam.code || busy} className="pr-stack">
          <section className="panel pr-stack">
            <h2>Thông tin đề</h2>
            <label>
              Tên đề
              <input
                maxLength={200}
                required
                value={sheet.title}
                onChange={(e) => update({ title: e.target.value })}
              />
            </label>
            <label>
              Hướng dẫn
              <textarea
                rows={2}
                maxLength={5000}
                value={sheet.instructions}
                onChange={(e) => update({ instructions: e.target.value })}
              />
            </label>
            <div className="pr-grid">
              <label>
                Thời lượng (phút)
                <input
                  min={1}
                  max={300}
                  type="number"
                  placeholder="Không giới hạn"
                  value={sheet.minutes ?? ""}
                  onChange={(e) =>
                    update({ minutes: e.target.valueAsNumber || null })
                  }
                />
              </label>
              <label>
                Hạn nộp (giờ địa phương)
                <input
                  type="datetime-local"
                  value={
                    sheet.deadline
                      ? new Date(
                          Date.parse(sheet.deadline) -
                            new Date(sheet.deadline).getTimezoneOffset() *
                              60000,
                        )
                          .toISOString()
                          .slice(0, 16)
                      : ""
                  }
                  onChange={(e) =>
                    update({
                      deadline: e.target.value
                        ? new Date(e.target.value).toISOString()
                        : null,
                    })
                  }
                />
              </label>
              <label>
                Hiển thị đáp án
                <select
                  value={sheet.reveal}
                  onChange={(e) => update({ reveal: e.target.value })}
                >
                  <option value="never">Không công bố</option>
                  <option value="after">Sau khi chấm xong</option>
                  <option value="deadline">Sau hạn nộp</option>
                </select>
              </label>
            </div>
            <label className="row">
              <input
                type="checkbox"
                checked={sheet.requireCode}
                onChange={(e) => update({ requireCode: e.target.checked })}
              />
              Yêu cầu mã học viên
            </label>
          </section>
          <section className="panel pr-stack">
            <h2>Tài liệu PDF</h2>
            <p>
              Mỗi tệp tối đa 10 MB. Kiểm tra bản đề đã tách đáp án trước khi mở.
            </p>
            <div className="pr-grid">
              <label>
                Đề học viên được xem
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) => setPaper(e.target.files?.[0])}
                />
                {!paper && sheet.paperName && <small>{sheet.paperName}</small>}
              </label>
              <label>
                Đáp án riêng của giáo viên (tùy chọn)
                <input
                  type="file"
                  accept=".pdf"
                  onChange={(e) => setKeyFile(e.target.files?.[0])}
                />
                {!keyFile && sheet.keyName && <small>{sheet.keyName}</small>}
              </label>
            </div>
            {sheet.keyName && (
              <a
                className="pr-back"
                href={"/api" + url + "/file/key?version=" + exam.version}
              >
                Tải tệp đáp án đã lưu
              </a>
            )}
          </section>
          <section className="panel pr-stack">
            <div className="row between wrap">
              <h2>Phiếu trả lời</h2>
              <strong>
                {sheet.questions.length} câu · {total(sheet.questions)} điểm gốc
              </strong>
            </div>
            <p>
              Điểm cuối = điểm đạt ÷ điểm gốc × 10. Số câu theo thứ tự trên PDF.
            </p>
            <div className="row wrap">
              <input
                className="grow"
                aria-label="Dãy đáp án chọn một"
                placeholder="Nhập dãy đáp án A–D, ví dụ ABCDB"
                value={batch}
                onChange={(e) => setBatch(e.target.value.toUpperCase())}
              />
              <button
                className="button secondary"
                type="button"
                disabled={
                  !/^[A-D]+$/.test(batch) ||
                  batch.length + sheet.questions.length > 200
                }
                onClick={() => {
                  update({
                    questions: [
                      ...sheet.questions,
                      ...Array.from(batch, (answer) => ({
                        ...newQuestion(),
                        answer,
                      })),
                    ],
                  });
                  setBatch("");
                }}
              >
                Thêm cả nhóm
              </button>
            </div>
            {sheet.questions.map((q, i) => (
              <QuestionEditor
                key={i}
                q={q}
                index={i}
                edit={(v) => edit(i, v)}
                remove={() =>
                  update({
                    questions: sheet.questions.filter((_, j) => j !== i),
                  })
                }
              />
            ))}
            <button
              type="button"
              className="button secondary"
              disabled={sheet.questions.length >= 200}
              onClick={() =>
                update({ questions: [...sheet.questions, newQuestion()] })
              }
            >
              <Plus size={16} />
              Thêm câu
            </button>
            {sheet.questions.some((q) => q.type === "essay") && (
              <label className="row">
                <input
                  type="checkbox"
                  disabled={!exam.aiAvailable}
                  checked={sheet.ai}
                  onChange={(e) => update({ ai: e.target.checked })}
                />
                {exam.aiAvailable
                  ? "Chấm tự luận bằng Gemini"
                  : "Giáo viên chấm tự luận · Gemini đang tắt"}
              </label>
            )}
          </section>
        </fieldset>
        <div className="pr-actions row wrap">
          {!exam.code && (
            <button className="button" disabled={busy || !dirty}>
              Lưu nháp
            </button>
          )}
          <button
            className="button secondary"
            type="button"
            disabled={busy || dirty || !sheet.paperName}
            onClick={() => setPreview(true)}
          >
            Xem trước và làm thử
          </button>
          {!exam.code && (
            <button
              className="button"
              type="button"
              disabled={
                dirty || busy || !sheet.paperName || !sheet.questions.length
              }
              onClick={() => action("open")}
            >
              Mở đề
            </button>
          )}
          {dirty && <small>Lưu nháp để xem trước và mở đề.</small>}
        </div>
      </form>
    </>
  );
}
function QuestionEditor({
  q,
  index,
  edit,
  remove,
}: {
  q: Question;
  index: number;
  edit: (v: Question) => void;
  remove: () => void;
}) {
  const patch = (fields: Partial<Question>) => edit({ ...q, ...fields });
  const hint = {
    single_choice: "A–D",
    multiple_choice: "Ví dụ AC",
    true_false: "Ví dụ ĐSĐS",
    short_answer: "Các đáp án cách nhau bằng |",
    essay: "Lời giải tham khảo (tùy chọn)",
  };
  return (
    <div className="pr-question pr-stack">
      <div className="pr-qrow">
        <strong>Câu {index + 1}</strong>
        <select
          aria-label={"Dạng câu " + (index + 1)}
          value={q.type}
          onChange={(e) =>
            edit({ ...newQuestion(e.target.value as Kind), points: q.points })
          }
        >
          {Object.entries(types).map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </select>
        <input
          aria-label={"Đáp án câu " + (index + 1)}
          placeholder={hint[q.type]}
          maxLength={2000}
          value={q.answer}
          onChange={(e) => patch({ answer: e.target.value })}
        />
        <label className="row">
          Điểm
          <input
            type="number"
            min=".01"
            max="100"
            step=".01"
            required
            value={q.points || ""}
            onChange={(e) => patch({ points: Number(e.target.value) })}
          />
        </label>
        <button
          className="icon-button"
          type="button"
          aria-label={"Xóa câu " + (index + 1)}
          onClick={remove}
        >
          <Trash2 size={16} />
        </button>
      </div>
      {q.type === "multiple_choice" && (
        <label className="row">
          <input
            type="checkbox"
            checked={q.partial}
            onChange={(e) => patch({ partial: e.target.checked })}
          />
          Tính điểm từng phần
        </label>
      )}
      {q.type === "short_answer" && (
        <label>
          Dung sai số (tùy chọn)
          <input
            type="number"
            min="0"
            max="1000"
            step="any"
            value={q.tolerance ?? ""}
            onChange={(e) =>
              patch({
                tolerance: e.target.value ? Number(e.target.value) : null,
              })
            }
          />
        </label>
      )}
      {q.type === "essay" && (
        <>
          <label>
            Nội dung câu để chấm
            <textarea
              maxLength={5000}
              value={q.prompt}
              onChange={(e) => patch({ prompt: e.target.value })}
            />
          </label>
          <strong>
            Tiêu chí chấm · Tổng{" "}
            {Number(q.criteria.reduce((s, c) => s + c.points, 0).toFixed(2))}/
            {q.points} điểm
          </strong>
          {q.criteria.map((c, i) => (
            <div className="row" key={i}>
              <input
                aria-label={"Tiêu chí " + (i + 1)}
                placeholder="Nội dung cần đạt"
                maxLength={500}
                value={c.label}
                onChange={(e) =>
                  patch({
                    criteria: q.criteria.map((v, j) =>
                      j === i ? { ...v, label: e.target.value } : v,
                    ),
                  })
                }
              />
              <input
                className="pr-points"
                aria-label={"Điểm tiêu chí " + (i + 1)}
                type="number"
                min=".01"
                max="100"
                step=".01"
                required
                value={c.points || ""}
                onChange={(e) =>
                  patch({
                    criteria: q.criteria.map((v, j) =>
                      j === i ? { ...v, points: Number(e.target.value) } : v,
                    ),
                  })
                }
              />
              <button
                className="icon-button"
                type="button"
                aria-label="Xóa tiêu chí"
                onClick={() =>
                  patch({ criteria: q.criteria.filter((_, j) => j !== i) })
                }
              >
                <Trash2 size={16} />
              </button>
            </div>
          ))}
          <button
            className="button secondary small"
            type="button"
            disabled={q.criteria.length >= 12}
            onClick={() =>
              patch({ criteria: [...q.criteria, { label: "", points: 1 }] })
            }
          >
            Thêm tiêu chí
          </button>
        </>
      )}
    </div>
  );
}
