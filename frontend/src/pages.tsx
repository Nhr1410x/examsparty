import { FormEvent, useEffect, useState } from "react";
import {
  Link,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import {
  ArrowRight,
  Search,
  BookOpen,
  Clock3,
  FileQuestion,
  Check,
  TrendingUp,
  SlidersHorizontal,
  GraduationCap,
  Play,
  Timer,
  ChevronLeft,
  ChevronRight,
  Code2,
  Languages,
  Atom,
  Calculator,
  Feather,
  Sparkles,
  Trash2,
  Lock,
  Laptop,
  Layers,
  Network,
  Database,
  Cpu,
  Scale,
  Landmark,
} from "lucide-react";
import { api, date, useLoad } from "./api";
import { PdfExport } from "./pdf-export";
import { enterAttemptFullscreen, startAttempt } from "./attempt";
import {
  Blocks,
  Empty,
  ErrorMessage,
  ExamTile,
  getSubjectTone,
  Loading,
  Notice,
  AnswerInput,
  GeneratePersonalExamModal,
} from "./components";
import { QuestionReportButton, getPromptPlainText } from "./report-modal";
import {
  ExamCard,
  ExamContent,
  Question,
  Recent,
  Response,
  typeLabels,
} from "./types";

interface Catalog {
  subjects: string[];
  grades: string[];
  topics: string[];
  exams: number;
  questions: number;
}
export function Home() {
  const [query, setQuery] = useState("");
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const navigate = useNavigate();
  const {
    data: exams,
    error,
    loading,
  } = useLoad<{ items: ExamCard[]; total: number }>("/exams?limit=6");
  const { data: catalog } = useLoad<Catalog>("/catalog");
  const { data: recent } = useLoad<{ items: Recent[] }>("/attempts");

  const getSubjectIcon = (name: string) => {
    const s = name.toLowerCase();
    if (s.includes("toán")) return Calculator;
    if (s.includes("lý") || s.includes("vật")) return Atom;
    if (s.includes("hóa")) return Atom;
    if (s.includes("sinh")) return Feather;
    if (s.includes("anh") || s.includes("english")) return Languages;
    if (s.includes("hệ điều hành") || s.includes("os")) return Laptop;
    if (s.includes("oop") || s.includes("lập trình") || s.includes("code")) return Code2;
    if (s.includes("cấu trúc dữ liệu") || s.includes("dsa")) return Layers;
    if (s.includes("mạng") || s.includes("network")) return Network;
    if (s.includes("cơ sở dữ liệu") || s.includes("csdl") || s.includes("database")) return Database;
    if (s.includes("kiến trúc máy tính") || s.includes("ktmt") || s.includes("vi xử lý")) return Cpu;
    if (s.includes("tin") || s.includes("cntt") || s.includes("it")) return Code2;
    if (s.includes("triết") || s.includes("gdcd") || s.includes("pháp luật")) return Scale;
    if (s.includes("kinh tế") || s.includes("tài chính") || s.includes("kinh doanh")) return Landmark;
    if (s.includes("văn")) return Feather;
    return BookOpen;
  };

  const SUBJECT_METAS: Record<string, { icon: typeof Calculator; tone: string }> = {
    "Toán học": { icon: Calculator, tone: "math" },
    "Vật lý": { icon: Atom, tone: "physics" },
    "Hóa học": { icon: Atom, tone: "chemistry" },
    "Tiếng Anh": { icon: Languages, tone: "english" },
    "Ngữ văn": { icon: Feather, tone: "literature" },
    "Tin học": { icon: Code2, tone: "cs" },
    "Sinh học": { icon: Feather, tone: "biology" },
    "Lịch sử": { icon: BookOpen, tone: "history" },
    "Địa lý": { icon: BookOpen, tone: "geography" },
    "GDCD": { icon: Scale, tone: "philosophy" },
    "Hệ điều hành": { icon: Laptop, tone: "os" },
    "OOP": { icon: Code2, tone: "code" },
    "Lập trình hướng đối tượng": { icon: Code2, tone: "code" },
    "Cấu trúc dữ liệu": { icon: Layers, tone: "dsa" },
    "Mạng máy tính": { icon: Network, tone: "network" },
    "Cơ sở dữ liệu": { icon: Database, tone: "database" },
    "Kiến trúc máy tính": { icon: Cpu, tone: "arch" },
    "Triết học": { icon: Scale, tone: "philosophy" },
    "Kinh tế chính trị": { icon: Landmark, tone: "business" },
  };

  const currentSubjects = (catalog?.subjects || []).filter(Boolean);
  const subjects = currentSubjects.map((name) => ({
    name,
    icon: SUBJECT_METAS[name]?.icon || getSubjectIcon(name),
    tone: SUBJECT_METAS[name]?.tone || getSubjectTone(name),
  }));

  const completed = recent?.items.filter((r) => r.status === "submitted") || [];
  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <h2>
            Kho đề & Luyện thi <span>trắc nghiệm</span>
          </h2>
          <p>
            Ngân hàng đề thi chuẩn hóa, tự động chấm điểm và xem lời giải từng bước.
          </p>
          <form
            className="hero-search"
            onSubmit={(e: FormEvent) => {
              e.preventDefault();
              navigate(`/exams?q=${encodeURIComponent(query)}`);
            }}
          >
            <Search size={18} />
            <input
              aria-label="Tìm kiếm đề ôn tập"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Tìm theo môn học, chủ đề hoặc tên đề thi…"
            />
            <button type="submit" className="button-step-press">
              Tìm đề <ArrowRight size={16} />
            </button>
          </form>
          <div className="row wrap" style={{ gap: 10, marginTop: 14 }}>
            <button
              type="button"
              className="button button-step-press"
              onClick={() => setShowGenerateModal(true)}
              style={{ fontSize: "14px", padding: "10px 18px" }}
            >
              <Sparkles size={16} />
              Tạo đề tự luyện theo môn
            </button>
            <Link
              to="/recent?tab=personal"
              className="button secondary button-step-press"
              style={{ fontSize: "14px", padding: "10px 18px" }}
            >
              <Lock size={15} />
              Kho đề cá nhân
            </Link>
          </div>
          {currentSubjects.length > 0 && (
            <div className="quick-tags">
              <span className="quick-label">Môn học:</span>
              {currentSubjects.map((s) => (
                <Link key={s} to={`/exams?subject=${encodeURIComponent(s)}`} className="quick-tag">
                  {s}
                </Link>
              ))}
            </div>
          )}
        </div>
        <div className="hero-visual" aria-hidden="true">
          <div className="craft-mockup card-hover-lift">
            <div className="craft-mockup-header">
              <div className="craft-tags">
                <span className="craft-badge craft-emerald">
                  <BookOpen size={12} /> Toán học 12
                </span>
                <span className="craft-badge craft-indigo">
                  <Clock3 size={12} /> 45:00
                </span>
              </div>
              <span className="craft-status">
                <span className="online-dot" /> Trực tiếp
              </span>
            </div>
            <div className="craft-question-meta">
              <span>CÂU 12 / 50</span>
              <span className="craft-level">Vận dụng</span>
            </div>
            <div className="craft-question-body">
              Cho hàm số <code>y = f(x)</code> có đạo hàm liên tục trên ℝ. Số điểm cực trị của hàm số là:
            </div>
            <div className="craft-options">
              <div className="craft-opt">
                <span className="craft-key">A</span>
                <span>x = 0</span>
              </div>
              <div className="craft-opt selected">
                <span className="craft-key">B</span>
                <span>x = 2</span>
                <Check size={14} className="craft-check" />
              </div>
              <div className="craft-opt">
                <span className="craft-key">C</span>
                <span>x = -1</span>
              </div>
              <div className="craft-opt">
                <span className="craft-key">D</span>
                <span>Không có cực trị</span>
              </div>
            </div>
            <div className="craft-footer">
              <div className="craft-progress-track">
                <div className="craft-progress-fill" style={{ width: "72%" }} />
              </div>
              <div className="craft-footer-meta">
                <span>Tiến độ: 36/50 câu</span>
                <strong>98.4% chính xác</strong>
              </div>
            </div>
          </div>
        </div>
      </section>
      <div className="stats-grid">
        <Stat
          icon={LibraryIcon}
          value={catalog?.exams ?? "—"}
          label="Đề thi có sẵn"
        />
        <Stat
          icon={FileQuestion}
          value={catalog?.questions ?? "—"}
          label="Ngân hàng câu hỏi"
        />
        <Stat
          icon={GraduationCap}
          value={catalog?.subjects.length ?? "—"}
          label="Môn học"
        />
        <Stat
          icon={TrendingUp}
          value={completed.length}
          label="Bài đã làm"
        />
      </div>
      {subjects.length > 0 && (
        <section className="subject-section">
          <div className="section-heading">
            <h2>Danh mục môn học</h2>
            <Link className="text-link" to="/exams">
              Tất cả môn học <ArrowRight size={15} />
            </Link>
          </div>
          <div className="subject-grid">
            {subjects.map((s) => (
              <Link
                to={`/exams?subject=${encodeURIComponent(s.name)}`}
                className="subject-tile card-hover-lift"
                key={s.name}
              >
                <span className={`subject-icon ${s.tone}`}>
                  <s.icon size={22} />
                </span>
                <strong>{s.name}</strong>
                <ArrowRight size={15} />
              </Link>
            ))}
          </div>
        </section>
      )}
      <section>
        <div className="section-heading">
          <h2>Đề thi mới nhất</h2>
          <Link className="text-link" to="/exams">
            Xem toàn bộ kho đề <ArrowRight size={15} />
          </Link>
        </div>
        <ErrorMessage error={error} />
        {loading ? (
          <Loading />
        ) : exams?.items.length ? (
          <div className="exam-row-list">
            {exams.items.map((e) => (
              <ExamTile exam={e} key={e.id} horizontal />
            ))}
          </div>
        ) : (
          <Empty />
        )}
      </section>
      <GeneratePersonalExamModal
        open={showGenerateModal}
        onClose={() => setShowGenerateModal(false)}
      />
    </>
  );
}
const LibraryIcon = BookOpen;
export function Privacy() {
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Thông tin riêng tư</h1>
          <p>Dữ liệu được sử dụng khi bạn học và đóng góp nội dung.</p>
        </div>
      </div>
      <div className="panel">
        <h2>Khi bạn luyện tập và thi thử</h2>
        <p>
          Bạn không cần tạo tài khoản. Máy chủ lưu nội dung phiên, câu trả lời,
          kết quả và thời điểm làm bài. Cookie bảo mật nhận diện trình duyệt có
          thời hạn 30 ngày; quyền quản trị, nếu đăng nhập, hết hạn sau 8 giờ.
        </p>
        <p>
          Trình duyệt lưu giao diện sáng/tối, bản nháp câu trả lời chưa đồng bộ,
          vị trí câu và dấu cần ôn. Xóa cookie sẽ làm mất quyền truy cập lịch sử
          của trình duyệt; thao tác này không tự xóa các bản ghi trên máy chủ.
        </p>
        <h2>Khi bạn đóng góp học liệu</h2>
        <p>
          Email liên hệ và nội dung gửi được lưu để quản trị viên kiểm tra.
          Email không xuất hiện trong kho đề công khai. Nội dung và ảnh được
          công khai khi được duyệt hoặc xuất bản bởi quản trị viên. Hãy bảo đảm
          bạn có quyền chia sẻ và không đưa dữ liệu cá nhân vào đề.
        </p>
        <p>
          Mã theo dõi cho phép xem trạng thái, truy cập ảnh của nội dung đó và
          gửi bản sửa khi được yêu cầu. Giữ mã như mật khẩu; người có mã có thể
          truy cập các thông tin này.
        </p>
        <h2>Lưu giữ và yêu cầu xử lý dữ liệu</h2>
        <p>
          Dữ liệu máy chủ được giữ để phục vụ lịch sử làm bài, kiểm duyệt và
          nhật ký quản trị. Hiện chưa có chức năng tự động xóa dữ liệu hoặc xóa
          tài khoản tự phục vụ. Nếu cần xử lý dữ liệu đã gửi, liên hệ quản trị
          viên của đơn vị vận hành và cung cấp mã theo dõi hoặc mã phiên liên
          quan; không cung cấp mật khẩu.
        </p>
        <Notice>
          Trong bản demo cục bộ, dữ liệu máy chủ chỉ nằm trong bộ nhớ và mất khi
          khởi động lại. Bản nháp trong trình duyệt vẫn còn cho tới khi bạn xóa
          dữ liệu trang.
        </Notice>
      </div>
    </>
  );
}
function Stat({
  icon: Icon,
  value,
  label,
}: {
  icon: typeof BookOpen;
  value: string | number;
  label: string;
}) {
  return (
    <div className="stat card-hover-lift">
      <span className="stat-icon">
        <Icon size={21} />
      </span>
      <div>
        <strong>{value}</strong>
        <p>{label}</p>
      </div>
    </div>
  );
}

export function Library() {
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState(params.get("q") || "");
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const { data, error, loading } = useLoad<{
    items: ExamCard[];
    total: number;
    page: number;
    limit: number;
  }>(`/exams?${params}`);
  const { data: catalog } = useLoad<Catalog>("/catalog");
  const update = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next);
  };
  useEffect(() => setQuery(params.get("q") || ""), [params]);
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Kho đề ôn tập</h1>
        </div>
        <div className="row wrap" style={{ gap: 10, alignItems: "center" }}>
          <button
            type="button"
            className="button small"
            onClick={() => setShowGenerateModal(true)}
          >
            <Sparkles size={15} />
            Tạo đề tự luyện cá nhân
          </button>
          <span className="count-label">{data?.total ?? "—"} đề</span>
        </div>
      </div>
      <form
        className="search-box"
        onSubmit={(e) => {
          e.preventDefault();
          update("q", query);
        }}
      >
        <Search size={21} />
        <input
          aria-label="Tìm tên đề hoặc nội dung"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm tên đề hoặc nội dung bạn muốn ôn…"
        />
        <button className="button" type="submit">
          Tìm kiếm
        </button>
      </form>
      <div className="filters panel">
        <div className="row">
          <SlidersHorizontal size={18} />
          <strong>Bộ lọc</strong>
        </div>
        <div className="filter-grid">
          <label className="field">
            Môn học
            <select
              value={params.get("subject") || ""}
              onChange={(e) => update("subject", e.target.value)}
            >
              <option value="">Tất cả môn học</option>
              {catalog?.subjects.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Chủ đề
            <select
              value={params.get("topic") || ""}
              onChange={(e) => update("topic", e.target.value)}
            >
              <option value="">Tất cả chủ đề</option>
              {catalog?.topics.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </select>
          </label>
          <label className="field">
            Dạng câu
            <select
              value={params.get("type") || ""}
              onChange={(e) => update("type", e.target.value)}
            >
              <option value="">Mọi dạng câu</option>
              {Object.entries(typeLabels).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Mức độ
            <select
              value={params.get("difficulty") || ""}
              onChange={(e) => update("difficulty", e.target.value)}
            >
              <option value="">Mọi mức độ</option>
              <option value="easy">Cơ bản</option>
              <option value="medium">Thông hiểu</option>
              <option value="hard">Vận dụng</option>
            </select>
          </label>
          <label className="field">
            Thời lượng tối đa
            <select
              value={params.get("max_minutes") || ""}
              onChange={(e) => update("max_minutes", e.target.value)}
            >
              <option value="">Không giới hạn</option>
              {[15, 30, 45, 60].map((n) => (
                <option key={n} value={n}>
                  {n} phút
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            Số câu tối thiểu
            <input
              type="number"
              min="1"
              max="200"
              value={params.get("min_questions") || ""}
              onChange={(e) => update("min_questions", e.target.value)}
              placeholder="Bất kỳ"
            />
          </label>
        </div>
        {params.size > 0 && (
          <button className="text-button" onClick={() => setParams({})}>
            Xóa bộ lọc
          </button>
        )}
      </div>
      <ErrorMessage error={error} />
      {loading ? (
        <Loading />
      ) : data?.items.length ? (
        <>
          <div className="exam-row-list">
            {data.items.map((e) => (
              <ExamTile key={e.id} exam={e} horizontal />
            ))}
          </div>
          <Pagination
            page={data.page}
            hasNext={data.page * data.limit < data.total}
            onChange={(page) => {
              const next = new URLSearchParams(params);
              next.set("page", String(page));
              setParams(next);
            }}
          />
        </>
      ) : (
        <Empty />
      )}
      <GeneratePersonalExamModal
        open={showGenerateModal}
        onClose={() => setShowGenerateModal(false)}
      />
    </>
  );
}
export function Pagination({
  page,
  hasNext,
  onChange,
}: {
  page: number;
  hasNext: boolean;
  onChange: (page: number) => void;
}) {
  return (
    <div className="pagination">
      <button
        className="button secondary small"
        disabled={page <= 1}
        onClick={() => onChange(page - 1)}
      >
        <ChevronLeft size={16} />
        Trước
      </button>
      <span>Trang {page}</span>
      <button
        className="button secondary small"
        disabled={!hasNext}
        onClick={() => onChange(page + 1)}
      >
        Sau
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

export function Detail() {
  const { id } = useParams();
  const navigate = useNavigate();
  const {
    data: exam,
    error,
    loading,
  } = useLoad<ExamCard & { content: ExamContent }>(`/exams/${id}`);
  const [busy, setBusy] = useState(false),
    [issue, setIssue] = useState<unknown>(null),
    [confirm, setConfirm] = useState(false),
    [report, setReport] = useState(""),
    [reported, setReported] = useState(false);
  async function start(mode: "practice" | "exam") {
    if (!id) return;
    setBusy(true);
    setIssue(null);
    try {
      const attempt = await startAttempt(id, mode);
      navigate(`/attempts/${attempt.id}`);
    } catch (e) {
      setIssue(e);
    } finally {
      setBusy(false);
    }
  }
  if (loading) return <Loading />;
  if (error || !exam) return <ErrorMessage error={error} />;

  const modePanelContent = (
    <>
      <h2>Chọn chế độ làm bài</h2>
      <div className="mode-option">
        <span className="subject-icon green">
          <BookOpen />
        </span>
        <h3>Luyện tập</h3>
        <p>
          Không áp lực thời gian. Hiểu từng câu qua đáp án và lời giải ngay
          sau khi kiểm tra.
        </p>
        <ul>
          <li>Giữ nguyên thứ tự câu và phương án</li>
          <li>Tự động lưu, tiếp tục bất cứ lúc nào</li>
          <li>Kết thúc sớm khi bạn muốn</li>
        </ul>
        <button
          className="button full"
          disabled={busy}
          onClick={() => void start("practice")}
        >
          <Play size={17} />
          Bắt đầu luyện tập
        </button>
      </div>
      <div className="mode-option">
        <span className="subject-icon amber">
          <Timer />
        </span>
        <h3>Thi thử</h3>
        <p>Làm quen áp lực phòng thi và đánh giá kiến thức của bạn.</p>
        <ul>
          <li>
            {exam.content.settings.shuffle_questions
              ? "Trộn câu hỏi"
              : "Giữ thứ tự câu hỏi"}{" "}
            ·{" "}
            {exam.content.settings.shuffle_options
              ? "trộn phương án"
              : "giữ thứ tự phương án"}
          </li>
          <li>Không tạm dừng; tự nộp khi hết giờ</li>
          <li>Chỉ xem đáp án sau khi nộp</li>
        </ul>
        <button
          className="button secondary full"
          disabled={busy}
          onClick={() => setConfirm(true)}
        >
          Bắt đầu thi thử <ArrowRight size={17} />
        </button>
      </div>
      {confirm && (
        <div className="confirm-box" role="alert" style={{ marginTop: 16 }}>
          <strong>
            Bạn có {exam.time_limit_minutes} phút cho {exam.question_count} câu.
          </strong>
          <p>
            Điểm = điểm đạt / tổng điểm × 10. Câu tự luận cần người chấm.
            Đồng hồ chạy ngay sau khi xác nhận.
          </p>
          <div className="row" style={{ gap: 10, marginTop: 12 }}>
            <button
              className="button small"
              disabled={busy}
              onClick={() => void start("exam")}
            >
              Vào thi ngay
            </button>
            <button
              className="text-button small"
              onClick={() => setConfirm(false)}
            >
              Hủy
            </button>
          </div>
        </div>
      )}
    </>
  );

  return (
    <>
      <Link className="back-link" to="/exams">
        <ChevronLeft size={16} />
        Quay lại kho đề
      </Link>
      <div className="detail-grid">
        <div className="detail-main-content">
          <span className={`subject-pill subject-${getSubjectTone(exam.subject)}`}>
            <span className="subject-dot" />
            {exam.subject}
          </span>
          <h1 className="detail-title">{exam.title}</h1>
          <div className="detail-facts panel">
            <div>
              <FileQuestion />
              <strong>{exam.question_count}</strong>
              <span>Câu hỏi</span>
            </div>
            <div>
              <Clock3 />
              <strong>{exam.time_limit_minutes} phút</strong>
              <span>Thời gian thi</span>
            </div>
            <div>
              <GraduationCap />
              <strong>10 điểm</strong>
              <span>Thang điểm</span>
            </div>
          </div>

          {/* DÀNH CHO DI ĐỘNG: Hiển thị ngay trên trước Nội dung trong đề */}
          <div className="mode-panel panel detail-mode-panel-mobile">
            {modePanelContent}
          </div>

          <div className="row between wrap" style={{ marginBottom: 12 }}>
            <h2 style={{ margin: 0 }}>Nội dung trong đề</h2>
            <PdfExport exam={exam.content} questionsOnly small />
          </div>
          <div className="panel preview-list">
            {exam.content.questions.map((q, i) => (
              <div key={q.client_id}>
                <div className="row between wrap" style={{ alignItems: "center", gap: 10, marginBottom: 12 }}>
                  <div className="row wrap" style={{ alignItems: "center", gap: 10 }}>
                    <span className="question-number-pill">
                      CÂU {i + 1}
                    </span>
                    <span className="badge">{typeLabels[q.type]}</span>
                    <span className="small muted">{q.points} điểm</span>
                  </div>
                  <QuestionReportButton
                    context={{
                      examId: exam.id,
                      examTitle: exam.title,
                      question: q,
                      questionLabel: `Câu ${i + 1}`,
                      questionPromptText: getPromptPlainText(q.prompt),
                    }}
                    compact
                  />
                </div>
                <Blocks blocks={q.prompt} />
              </div>
            ))}
          </div>
          <details className="panel report">
            <summary>Báo lỗi nội dung đề</summary>
            {reported ? (
              <Notice>
                Đã gửi báo lỗi. Cảm ơn bạn đã góp phần cải thiện học liệu.
              </Notice>
            ) : (
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  try {
                    await api(`/exams/${id}/report`, "POST", {
                      message: report,
                    });
                    setReported(true);
                  } catch (e) {
                    setIssue(e);
                  }
                }}
              >
                <label className="field">
                  Nội dung cần kiểm tra
                  <textarea
                    minLength={10}
                    maxLength={2000}
                    required
                    value={report}
                    onChange={(e) => setReport(e.target.value)}
                  />
                </label>
                <button className="button secondary">Gửi báo lỗi</button>
              </form>
            )}
          </details>
          <ErrorMessage error={issue} />
        </div>

        {/* DÀNH CHO MÁY TÍNH: Bố trí lại cột phải như cũ (sticky) */}
        <aside className="mode-panel panel detail-mode-panel-desktop">
          {modePanelContent}
        </aside>
      </div>
    </>
  );
}

export function RecentPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const [tab, setTab] = useState<"attempts" | "personal">(
    searchParams.get("tab") === "personal" ? "personal" : "attempts",
  );
  const [showGenerateModal, setShowGenerateModal] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<unknown>(null);
  const [personalKey, setPersonalKey] = useState(0);
  const navigate = useNavigate();

  const { data, error, loading } = useLoad<{ items: Recent[] }>("/attempts");
  const {
    data: personalData,
    error: personalError,
    loading: personalLoading,
  } = useLoad<{ items: ExamCard[]; total: number }>(
    `/personal-exams?_k=${personalKey}`,
  );

  async function handleDeletePersonal(examId: string, title: string) {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa đề thi cá nhân "${title}"?`))
      return;
    setDeletingId(examId);
    setDeleteError(null);
    try {
      await api(`/personal-exams/${examId}`, "DELETE");
      setPersonalKey((k) => k + 1);
    } catch (err) {
      setDeleteError(err);
    } finally {
      setDeletingId(null);
    }
  }

  async function handleStartPersonalExam(exam: ExamCard, mode: "practice" | "exam") {
    try {
      const attempt = await startAttempt(exam.id, mode);
      navigate(`/attempts/${attempt.id}`);
    } catch (err) {
      setDeleteError(err);
    }
  }

  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Không gian học tập</h1>
          <p className="muted small" style={{ margin: "4px 0 0" }}>
            Quản lý tiến độ học tập, lịch sử làm bài và kho đề thi tự luyện cá nhân của bạn.
          </p>
        </div>
        <button
          type="button"
          className="button"
          onClick={() => setShowGenerateModal(true)}
        >
          <Sparkles size={16} />
          Tạo đề tự luyện cá nhân
        </button>
      </div>

      <div
        className="tabs"
        role="tablist"
        aria-label="Chuyển đổi kho đề và lịch sử"
        style={{ marginBottom: 20 }}
      >
        <button
          type="button"
          role="tab"
          aria-selected={tab === "attempts"}
          className={tab === "attempts" ? "active" : ""}
          onClick={() => {
            setTab("attempts");
            const next = new URLSearchParams(searchParams);
            next.delete("tab");
            setSearchParams(next);
          }}
        >
          <Timer size={14} />
          Lịch sử bài làm ({data?.items.length ?? 0})
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === "personal"}
          className={tab === "personal" ? "active" : ""}
          onClick={() => {
            setTab("personal");
            const next = new URLSearchParams(searchParams);
            next.set("tab", "personal");
            setSearchParams(next);
          }}
        >
          <Lock size={14} />
          Kho đề cá nhân ({personalData?.items.length ?? 0})
        </button>
        <Link className="button secondary small" to="/practice-history">
          Bài làm qua liên kết
        </Link>
      </div>

      {tab === "personal" ? (
        <>
          <ErrorMessage error={personalError || deleteError} />
          {personalLoading ? (
            <Loading />
          ) : personalData?.items.length ? (
            <div className="exam-row-list">
              {personalData.items.map((exam) => {
                const tone = getSubjectTone(exam.subject);
                return (
                  <article
                    key={exam.id}
                    className="exam-card exam-card-horizontal card-hover-lift"
                  >
                    <div className="exam-card-main">
                      <div className="card-top">
                        <span className={`subject-pill subject-${tone}`}>
                          <span className="subject-dot" />
                          {exam.subject}
                        </span>
                        <span className="exam-card-chip">
                          <Clock3 size={13} />
                          {exam.time_limit_minutes} phút
                        </span>
                        <span className="exam-card-chip">
                          <FileQuestion size={13} />
                          {exam.question_count} câu hỏi
                        </span>
                        {exam.grade && (
                          <span className="exam-card-chip">
                            Khối {exam.grade}
                          </span>
                        )}
                        <span
                          className="badge small"
                          style={{
                            marginLeft: "auto",
                            background: "var(--subtle)",
                          }}
                        >
                          <Lock size={12} /> Đề cá nhân
                        </span>
                      </div>
                      <h3 className="exam-card-title">{exam.title}</h3>
                      <p className="muted small" style={{ margin: "2px 0 0" }}>
                        Ngày tạo: {date(exam.created_at || exam.updated_at)}
                      </p>
                    </div>
                    <div className="card-footer exam-card-actions personal-actions">
                      <PdfExport personal={exam} small disabled={deletingId === exam.id} />
                      <button
                        type="button"
                        className="button small secondary danger-text"
                        disabled={deletingId === exam.id}
                        onClick={() =>
                          void handleDeletePersonal(exam.id, exam.title)
                        }
                        title="Xóa đề này khỏi kho cá nhân"
                      >
                        <Trash2 size={14} />
                        Xóa đề
                      </button>
                      <button
                        type="button"
                        className="button small"
                        onClick={() =>
                          void handleStartPersonalExam(exam, "practice")
                        }
                      >
                        <BookOpen size={14} />
                        Luyện tập ngay →
                      </button>
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <div className="empty-state-card">
              <div className="empty-icon-wrap">
                <Sparkles size={36} />
              </div>
              <h3>Kho đề cá nhân chưa có đề nào</h3>
              <p>
                Bạn có thể tự tạo đề thi theo môn học, số lượng câu và thời gian
                mong muốn. Đề chỉ lưu riêng cho bạn và không hiển thị trên toàn
                hệ thống!
              </p>
              <button
                type="button"
                className="button"
                onClick={() => setShowGenerateModal(true)}
              >
                <Sparkles size={16} />
                Tạo đề tự luyện ngay
              </button>
            </div>
          )}
        </>
      ) : (
        <>
          <ErrorMessage error={error} />
          {loading ? (
            <Loading />
          ) : data?.items.length ? (
            <div className="recent-list">
              {data.items.map((r) => (
                <Link
                  className="recent-item panel"
                  key={r.id}
                  onClick={(event) => {
                    if (r.status === "active" && event.button === 0 && !event.ctrlKey &&
                        !event.metaKey && !event.shiftKey && !event.altKey) {
                      enterAttemptFullscreen();
                    }
                  }}
                  to={`/attempts/${r.id}${r.status === "submitted" ? "/results" : ""}`}
                >
                  <span className="subject-icon green">
                    {r.mode === "practice" ? <BookOpen /> : <Timer />}
                  </span>
                  <div>
                    <h3>{r.title}</h3>
                    <p>
                      {r.mode === "practice" ? "Luyện tập" : "Thi thử"} ·{" "}
                      {date(r.started_at)}
                    </p>
                  </div>
                  <span className="badge">
                    {r.status === "submitted"
                      ? `${r.score ?? "—"}/10`
                      : r.mode === "exam" &&
                          r.expires_at &&
                          new Date(r.expires_at) < new Date()
                        ? "Đã hết giờ"
                        : "Tiếp tục học"}
                  </span>
                  <ArrowRight size={18} />
                </Link>
              ))}
            </div>
          ) : (
            <Empty text="Hành trình của bạn bắt đầu từ một đề nhỏ." />
          )}
        </>
      )}

      <GeneratePersonalExamModal
        open={showGenerateModal}
        onClose={() => setShowGenerateModal(false)}
        onCreated={() => {
          setTab("personal");
          setPersonalKey((k) => k + 1);
        }}
      />
    </>
  );
}

export function Questions() {
  const [query, setQuery] = useState(""),
    [search, setSearch] = useState(""),
    [kind, setKind] = useState(""),
    [difficulty, setDifficulty] = useState(""),
    [page, setPage] = useState(1),
    [answers, setAnswers] = useState<Record<string, Response>>({});
  const bankUrl = `/questions?q=${encodeURIComponent(search)}${kind ? `&type=${kind}` : ""}${difficulty ? `&difficulty=${difficulty}` : ""}`;
  const { data, error, loading } = useLoad<{
    items: (Question & { id: string })[];
  }>(
    `${bankUrl}&page=${page}`,
  );
  return (
    <>
      <div className="page-heading">
        <div>
          <h1>Ngân hàng câu hỏi</h1>
        </div>
        <div className="row wrap">
          {!loading && !!data?.items.length && (
            <PdfExport bank={{ url: bankUrl }} questionsOnly />
          )}
          <Link className="button secondary" to="/exams">
            Luyện theo đề <ArrowRight size={16} />
          </Link>
        </div>
      </div>
      <form
        className="search-box"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(query);
          setPage(1);
        }}
      >
        <Search />
        <input
          aria-label="Tìm câu hỏi"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Tìm câu hỏi theo nội dung…"
        />
        <button className="button">Tìm kiếm</button>
      </form>
      <div className="panel form-grid" style={{ marginTop: 12, marginBottom: 24 }}>
        <label className="field">
          Dạng câu hỏi
          <select
            value={kind}
            onChange={(e) => {
              setKind(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Tất cả dạng câu</option>
            {Object.entries(typeLabels).map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          Mức độ
          <select
            value={difficulty}
            onChange={(e) => {
              setDifficulty(e.target.value);
              setPage(1);
            }}
          >
            <option value="">Mọi mức độ</option>
            <option value="easy">Dễ</option>
            <option value="medium">Trung bình</option>
            <option value="hard">Khó</option>
          </select>
        </label>
      </div>
      <ErrorMessage error={error} />
      {loading ? (
        <Loading />
      ) : data?.items.length ? (
        <>
          <div className="question-bank">
            {data.items.map((q, i) => (
              <article className="panel" key={q.id}>
                <div className="row between wrap" style={{ alignItems: "center", marginBottom: 12 }}>
                  <span className="question-number-pill">
                    CÂU {(page - 1) * 12 + i + 1}
                  </span>
                  <div className="row" style={{ gap: 6, alignItems: "center" }}>
                    {q.difficulty && (
                      <span className="badge">
                        {q.difficulty === "easy"
                          ? "Dễ"
                          : q.difficulty === "hard"
                          ? "Khó"
                          : "Trung bình"}
                      </span>
                    )}
                    <span className="badge">{typeLabels[q.type]}</span>
                    <QuestionReportButton
                      context={{
                        questionId: q.id,
                        question: q,
                        questionLabel: `Câu ${(page - 1) * 12 + i + 1}`,
                        questionPromptText: getPromptPlainText(q.prompt),
                      }}
                      compact
                    />
                  </div>
                </div>
                <Blocks blocks={q.prompt} />
                <AnswerInput
                  question={q}
                  value={answers[q.id]}
                  onChange={(v) => setAnswers({ ...answers, [q.id]: v })}
                />
              </article>
            ))}
          </div>
          <Pagination
            page={page}
            hasNext={data.items.length === 12}
            onChange={setPage}
          />
        </>
      ) : (
        <Empty text="Không tìm thấy câu hỏi phù hợp." />
      )}
    </>
  );
}
