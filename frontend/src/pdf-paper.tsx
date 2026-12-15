import { BookOpen } from "lucide-react";
import {
  AnswerDisplay,
  Blocks,
  CodeHighlightContext,
  renderRichContent,
} from "./components";
import { formatGrade, type Question } from "./types";
import type { Paper, PdfMode } from "./pdf-export";

const codeKeywords = new Set(
  (
    "def return class import from as if elif else while for in try except finally " +
    "with pass break continue lambda function const let var async await switch case " +
    "default new typeof void delete throw catch int float double char bool boolean " +
    "struct typedef public private protected static final enum interface namespace " +
    "using include package auto virtual override friend operator this template typename " +
    "inline unsigned signed long short do sizeof explicit extern"
  ).split(" "),
);
const codeLiterals = new Set([
  "true",
  "false",
  "True",
  "False",
  "None",
  "null",
  "nullptr",
  "undefined",
]);

function highlightPdfCode(code: string): React.ReactNode[] {
  // Match identifiers separately so e.g. obj.method(x) never becomes one token.
  const tokens =
    /(\/\/[^\n]*|\/\*[\s\S]*?\*\/|#(?!(?:include|define|pragma)\b)[^\n]*)|("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|(\b\d+(?:\.\d+)?\b)|([_$\p{ID_Start}][$\p{ID_Continue}]*)|(\s+)|./gu;
  const nodes: React.ReactNode[] = [];
  const call = /\s*\(/y;
  for (const match of code.matchAll(tokens)) {
    const [text, comment, str, number, identifier, space] = match;
    if (space) {
      nodes.push(space);
      continue;
    }
    let kind = "punct";
    if (comment) kind = "com";
    else if (str) kind = "str";
    else if (number) kind = "num";
    else if (identifier) {
      if (codeKeywords.has(text)) kind = "kw";
      else if (codeLiterals.has(text)) kind = "bool";
      else {
        call.lastIndex = match.index + text.length;
        kind = call.test(code) ? "fn" : "var";
      }
    }
    nodes.push(
      <span key={match.index} className={`tok-${kind}`}>
        {text}
      </span>,
    );
  }
  return nodes;
}

const letter = (i: number) => String.fromCharCode(65 + i);
function answerKey(q: Question) {
  switch (q.type) {
    case "essay":
      return "Tự luận";
    case "short_answer": {
      const value = q.answer?.accepted?.[0];
      return value && value.length <= 24 ? (
        <AnswerDisplay value={value} />
      ) : (
        "Xem bên dưới"
      );
    }
    case "true_false":
      return q.statements?.map((s, i) => (
        <span className="truth" key={i}>
          {letter(i).toLowerCase()}){" "}
          {s.answer === undefined ? "?" : s.answer ? "Đúng" : "Sai"}
        </span>
      ));
    default:
      return (
        q.options
          ?.flatMap((o, i) =>
            q.answer?.correct_option_ids?.includes(o.id) ? [letter(i)] : [],
          )
          .join(", ") || "Chưa có đáp án"
      );
  }
}

function Solution({ q, index }: { q: Question; index?: number }) {
  return (
    <section className="solution">
      <div className="answer">
        <b>{index === undefined ? "Đáp án" : `Câu ${index + 1}.`}</b>{" "}
        {q.type === "short_answer" ? (
          <>
            {!q.answer?.accepted?.length && "Chưa có đáp án"}
            {q.answer?.accepted?.map((v, i) => (
              <span key={i}>
                {i > 0 && " hoặc "}
                <AnswerDisplay value={v} />
              </span>
            ))}
            {!!q.answer?.numeric_tolerance &&
              ` (sai số ±${q.answer.numeric_tolerance})`}
            {q.answer?.case_sensitive && " (phân biệt chữ hoa và chữ thường)"}
          </>
        ) : (
          answerKey(q)
        )}
      </div>
      {q.type === "essay" && q.rubric && (
        <div>
          <strong>Hướng dẫn chấm</strong>
          {renderRichContent(q.rubric)}
        </div>
      )}
      <Blocks blocks={q.explanation} />
    </section>
  );
}

function Prompt({ q, index }: { q: Question; index: number }) {
  return (
    <>
      <div className="prompt">
        <b>Câu {index + 1}.</b>
        <Blocks blocks={q.prompt} />
      </div>
      {q.options && (
        <div className="choices">
          {q.options.map((o, i) => (
            <div className="option" key={i}>
              {q.type === "multiple_choice" && <i className="box" />}
              <strong>{letter(i)}.</strong>
              <Blocks blocks={o.content} />
            </div>
          ))}
        </div>
      )}
      {q.statements && (
        <table className="statements">
          <thead>
            <tr>
              <th>Khẳng định</th>
              <th>Đúng</th>
              <th>Sai</th>
            </tr>
          </thead>
          <tbody>
            {q.statements.map((s, i) => (
              <tr key={i}>
                <td>
                  <div className="option">
                    <strong>{letter(i).toLowerCase()})</strong>
                    <Blocks blocks={s.content} />
                  </div>
                </td>
                <td>
                  <i className="box" />
                </td>
                <td>
                  <i className="box" />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {q.type === "short_answer" && <div className="blank" />}
      {q.type === "essay" && (
        <div className="essay">
          <div />
          <div />
          <div />
          <div />
        </div>
      )}
    </>
  );
}

export function PdfPaper({ paper, mode }: { paper: Paper; mode: PdfMode }) {
  const { title, subject, grade, questions, settings } = paper;
  const heading = (
    <header>
      <span className="brand">
        <BookOpen size={22} />
        exams<span>party</span>
      </span>
      <span>
        {[subject, formatGrade(grade)].filter(Boolean).join("   /   ")}
      </span>
    </header>
  );
  return (
    <CodeHighlightContext.Provider value={highlightPdfCode}>
      {heading}
      <h1>{title}</h1>
      <div className="metadata">
        {questions.length} câu hỏi
        {settings &&
          `    •    ${settings.time_limit_minutes} phút    •    Thang điểm ${settings.score_scale ?? 10}`}
      </div>
      {mode !== "inline" && (
        <div className="student">
          Họ và tên <span /> Lớp <span />
        </div>
      )}
      {questions.map((q, i) => (
        <article key={i}>
          <Prompt q={q} index={i} />
          {mode === "inline" && <Solution q={q} />}
        </article>
      ))}
      <div className="end">HẾT</div>
      {mode === "end" && (
        <div className="solutions">
          {heading}
          <h1>Đáp án và lời giải</h1>
          <div className="metadata">{title}</div>
          {Array.from({ length: Math.ceil(questions.length / 6) }, (_, row) => {
            const group = questions.slice(row * 6, row * 6 + 6);
            return (
              <table key={row} className="summary">
                <tbody>
                  <tr>
                    {group.map((_, i) => (
                      <th key={i}>Câu {row * 6 + i + 1}</th>
                    ))}
                  </tr>
                  <tr>
                    {group.map((q, i) => (
                      <td key={i}>{answerKey(q)}</td>
                    ))}
                  </tr>
                </tbody>
              </table>
            );
          })}
          <h2>Giải thích từng câu</h2>
          {questions.map((q, i) => (
            <Solution q={q} index={i} key={i} />
          ))}
        </div>
      )}
    </CodeHighlightContext.Provider>
  );
}
