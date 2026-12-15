import test from "node:test";
import React from "react";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import { PdfPaper } from "../src/pdf-paper";
import { loadBank, type PdfMode } from "../src/pdf-export";
import { template } from "../src/types";
import { MathRendererContext } from "../src/components";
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
