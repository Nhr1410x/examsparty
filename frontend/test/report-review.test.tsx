import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";

test("report review edits the proposed answer and explanation in place", async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost:5173/admin",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const React = await import("react");
  const { act } = React;
  const { createRoot } = await import("react-dom/client");
  const { ReportQuestionReview } = await import("../src/report-review");
  const report = {
    id: "short-answer-report",
    reason: "wrong_answer",
    message: "Lời giải người học gửi",
    status: "open" as const,
    created_at: "2026-12-13T00:00:00Z",
  };
  const question = {
    client_id: "q1",
    type: "short_answer",
    prompt: [{ type: "text", value: "Câu hỏi đang duyệt" }],
    answer: { accepted: ["10"] },
    explanation: [{ type: "text", value: "Lời giải đang dùng" }],
    points: 1,
    difficulty: "easy",
    tags: [],
  };
  const target = { id: "bank-question", version: 4 };
  const originalFetch = globalThis.fetch;
  const saves: unknown[] = [];
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), `/api/admin/reports/${report.id}/question`);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body));
      saves.push(body);
      if (saves.length === 1)
        return Response.json({ error: "Chưa lưu được thay đổi" }, { status: 400 });
      return Response.json({
        target: { ...target, version: 5 },
        question: { ...question, ...body.changes },
      });
    }
    return Response.json({
      target,
      question,
      status: "open",
      suggested_answer: "20",
      suggested_explanation: "Lời giải người học gửi",
    });
  };
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const button = (label: string) => {
    const element = [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
    assert(element, `Missing button ${label}`);
    return element;
  };
  const setText = (field: HTMLTextAreaElement, value: string) => {
    Object.getOwnPropertyDescriptor(dom.window.HTMLTextAreaElement.prototype, "value")!.set!.call(field, value);
    field.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
  };
  try {
    await act(async () => root.render(
      <ReportQuestionReview report={report} onBack={() => {}} onAccepted={() => assert.fail("Manual save resolved the report")} />,
    ));
    assert.match(container.textContent!, /Đáp án hiện tại · 10/);
    assert.match(container.textContent!, /Đáp án người học đề xuất20/);

    await act(async () => button("Chỉnh sửa đề xuất").click());
    const [answer, explanation] = container.querySelectorAll("form textarea");
    assert.equal(answer.value, "20");
    assert.equal(explanation.value, "Lời giải người học gửi");
    assert.match(container.textContent!, /Lời giải đang dùng/);
    await act(async () => {
      setText(answer, "21\n\n22");
      setText(explanation, "Lời giải do quản trị viên sửa");
    });
    await act(async () => button("Lưu chỉnh sửa").click());
    assert.match(container.textContent!, /Chưa lưu được thay đổi/);
    assert.equal(answer.value, "21\n\n22");

    await act(async () => button("Lưu chỉnh sửa").click());
    assert.deepEqual(saves[1], {
      target,
      changes: {
        answer: { accepted: ["21", "22"] },
        explanation: [{ type: "text", value: "Lời giải do quản trị viên sửa" }],
      },
    });
    assert.equal(container.querySelector("form"), null);
    assert.match(container.textContent!, /Đáp án hiện tại · 21 · 22/);
    assert.match(container.textContent!, /Lời giải do quản trị viên sửa/);
    assert.match(container.textContent!, /Lời giải người học gửi/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});
