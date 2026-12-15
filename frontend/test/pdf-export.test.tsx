import test from "node:test";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { PdfPaper } from "../src/pdf-paper";
import { loadBank, type PdfMode } from "../src/pdf-export";
import { template } from "../src/types";
import {
  CodeBlock,
  GeneratePersonalExamModal,
  MathRendererContext,
} from "../src/components";
import MathContent from "../src/math";

function render(mode: PdfMode) {
  const paper = structuredClone(template);
  paper.questions[0].options!.reverse();
  paper.questions[0].explanation = [{ type: "text", value: "Lời giải riêng" }];
  const html = renderToStaticMarkup(
    <MathRendererContext.Provider value={MathContent}>
      <PdfPaper paper={paper} mode={mode} />
    </MathRendererContext.Provider>,
  );
  return new JSDOM(html).window.document;
}

test("personal PDF uses selected sources, honors duplicates and retries the saved draw", async (t) => {
  const { window } = new JSDOM('<div id="root"></div>');
  const { document } = window;
  Object.assign(globalThis, {
    window,
    document,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const root = createRoot(document.getElementById("root")!);
  t.after(async () => {
    await act(async () => root.unmount());
    window.close();
  });
  const draws: any[] = [];
  let reads = 0;
  t.mock.method(
    globalThis,
    "fetch",
    async (url: string, options: RequestInit) => {
      if (url === "/api/personal-exams/subjects")
        return Response.json([
          {
            subject: "OOP",
            exam_count: 2,
            total_questions: 4,
            available_questions: 2,
            sources: [
              { id: "summary", title: "Tổng hợp", question_keys: [0] },
              { id: "original", title: "Đề gốc", question_keys: [0, 0, 1] },
            ],
          },
        ]);
      if (url === "/api/personal-exams/generate") {
        draws.push(JSON.parse(String(options.body)));
        return Response.json({ id: "saved" });
      }
      if (url === "/api/exams/saved") reads++;
      return Response.json(
        { error: "Tạm thời không tải được đề" },
        { status: 503 },
      );
    },
  );
  await act(async () =>
    root.render(
      <MemoryRouter>
        <GeneratePersonalExamModal open onClose={() => {}} />
      </MemoryRouter>,
    ),
  );
  const click = async (selector: string) =>
    act(async () => document.querySelector<HTMLElement>(selector)!.click());
  await click(".personal-sources input");
  await click(".chip-btn:last-child");
  const number = document.querySelector<HTMLInputElement>(
    ".custom-number-field",
  )!;
  assert.equal(number.value, "2");
  await click(".personal-dedup input");
  assert.equal(number.value, "3");
  const dialog = document.querySelector("dialog")!;
  dialog.showModal = () => {
    dialog.open = true;
  };
  await click(".personal-exam-footer > button");
  assert.equal(draws.length, 0);
  assert.equal(dialog.querySelectorAll("input[type=radio]").length, 0);
  await click("dialog > .button");
  await click("dialog > .button");
  assert.equal(reads, 2);
  assert.deepEqual(draws, [
    {
      subject: "OOP",
      exam_ids: ["original"],
      question_count: 3,
      deduplicate: false,
      time_limit_minutes: 20,
    },
  ]);
});

test("blank PDF includes every prompt and option but no answers, explanations or essay rubric", () => {
  const doc = render("questions");
  assert.equal(doc.querySelectorAll("article").length, 5);
  assert.equal(doc.querySelectorAll(".choices .option").length, 8);
  assert.equal(doc.querySelectorAll(".statements .box").length, 8);
  assert.ok(doc.querySelector(".katex"));
  assert.ok(doc.querySelector(".markdown-table"));
  assert.ok(doc.querySelector("pre"));
  assert.equal(doc.querySelector(".summary, .solution"), null);
  assert.doesNotMatch(
    doc.body.textContent!,
    /Lời giải riêng|Dựng hình vuông cạnh|sai số/,
  );
});

test("the PDF highlighter does not change the website's code tokens", () => {
  const code = "int sum(int x) { return x + 2; }";
  const html = renderToStaticMarkup(<CodeBlock code={code} />);
  const doc = new JSDOM(html).window.document;
  assert.equal(doc.querySelector("pre code")!.textContent, code);
  assert.equal(doc.querySelector(".tok-fn")!.textContent, "sum");
  assert.ok(doc.querySelector(".tok-text"));
  assert.equal(doc.querySelector(".tok-var"), null);
});

test("PDF code keeps its source and distinguishes methods, variables, strings and comments", () => {
  const code = 'int sum(int x) { return obj.add(x, 2); } // skip(y)\nprint("fake(z)");';
  const paper = structuredClone(template);
  paper.questions = [paper.questions[0]];
  paper.questions[0].prompt = [
    { type: "code", value: code },
    { type: "text", value: "`tính(tổng)`" },
  ];
  const html = renderToStaticMarkup(<PdfPaper paper={paper} mode="questions" />);
  const doc = new JSDOM(html).window.document;
  const tokens = (selector: string) =>
    Array.from(doc.querySelectorAll(selector), (el) => el.textContent);
  assert.equal(doc.querySelector("pre code")!.textContent, code);
  assert.deepEqual(tokens("pre .tok-fn"), ["sum", "add", "print"]);
  assert.deepEqual(tokens("pre .tok-var"), ["x", "obj", "x"]);
  assert.deepEqual(tokens("pre .tok-str"), ['"fake(z)"']);
  assert.deepEqual(tokens("pre .tok-com"), ["// skip(y)"]);
  assert.deepEqual(tokens(".inline-code-token .tok-fn"), ["tính"]);
  assert.deepEqual(tokens(".inline-code-token .tok-var"), ["tổng"]);
});

test("end key uses actual option order and covers all question types", () => {
  const doc = render("end");
  assert.equal(doc.querySelector("article .solution"), null);
  assert.equal(doc.querySelectorAll(".solutions .solution").length, 5);
  const cells = Array.from(
    doc.querySelectorAll(".summary td"),
    (el) => el.textContent,
  );
  assert.deepEqual(cells.slice(0, 2), ["D", "A, B, D"]);
  assert.match(cells[2]!, /c\) Sai/);
  assert.deepEqual(cells.slice(3), ["3", "Tự luận"]);
  assert.match(doc.body.textContent!, /sai số ±0.01/);
  assert.match(doc.body.textContent!, /Dựng hình vuông cạnh/);
});

test("inline PDF groups answers with each question, without a separate key", () => {
  const doc = render("inline");
  assert.equal(doc.querySelectorAll("article > .solution").length, 5);
  assert.match(doc.querySelector(".solution")!.textContent!, /Lời giải riêng/);
  assert.equal(doc.querySelector(".solutions"), null);
});

test("bank exports beyond the current page and honors selected IDs and filters", async (t) => {
  const rows = Array.from({ length: 102 }, (_, i) => ({
    id: String(i),
    content: { ...template.questions[0], client_id: String(i) },
  }));
  const url = "/admin/questions?q=abc&type=single_choice";
  t.mock.method(globalThis, "fetch", async (path: string) => {
    assert.ok(path.startsWith("/api" + url + "&"));
    const params = new URL(path, "http://localhost").searchParams;
    const limit = Number(params.get("limit"));
    const start = (Number(params.get("page")) - 1) * limit;
    return Response.json({
      items: rows.slice(start, start + limit),
      total: rows.length,
    });
  });
  const all = await loadBank({ url });
  assert.equal(all.questions.length, 102);
  const some = await loadBank({ url, selected: ["8", "101"] });
  assert.deepEqual(
    some.questions.map((q) => q.client_id),
    ["8", "101"],
  );
  await assert.rejects(loadBank({ url, selected: ["999"] }), /đã thay đổi/);
});
