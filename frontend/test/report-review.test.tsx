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
        question: body.question,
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

    const [prompt, answer, explanation] = container.querySelectorAll("form textarea");
    assert.equal(prompt.value, "Câu hỏi đang duyệt");
    assert.equal(answer.value, "10");
    assert.equal(explanation.value, "Lời giải đang dùng");
    await act(async () => button("Chỉnh sửa đề xuất").click());
    assert.equal(answer.value, "20");
    assert.equal(explanation.value, "Lời giải người học gửi");
    assert.match(container.textContent!, /Lời giải đang dùng/);
    await act(async () => {
      setText(prompt, "Đề bài đã sửa");
      setText(answer, "21\n\n22");
      setText(explanation, "Lời giải do quản trị viên sửa");
    });
    await act(async () => button("Lưu chỉnh sửa").click());
    assert.match(container.textContent!, /Chưa lưu được thay đổi/);
    assert.equal(answer.value, "21\n\n22");

    await act(async () => button("Lưu chỉnh sửa").click());
    assert.deepEqual(saves[1], {
      target,
      question: {
        ...question,
        prompt: [{ type: "text", value: "Đề bài đã sửa" }],
        answer: { accepted: ["21", "22"] },
        explanation: [{ type: "text", value: "Lời giải do quản trị viên sửa" }],
      },
    });
    assert.equal(button("Lưu chỉnh sửa").disabled, true);
    assert.match(container.textContent!, /Đã lưu thay đổi vào câu hỏi gốc/);
    assert.equal(prompt.value, "Đề bài đã sửa");
    assert.match(container.textContent!, /Đáp án hiện tại · 21 · 22/);
    assert.match(container.textContent!, /Lời giải do quản trị viên sửa/);
    assert.match(container.textContent!, /Lời giải người học gửi/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});

test("review saves a full question in place and only deletes after confirmation with the new version", async () => {
  const dom = new JSDOM('<div id="root"></div>', { url: "http://localhost:5173/admin" });
  Object.assign(globalThis, {
    window: dom.window, document: dom.window.document, localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const React = await import("react");
  const { act } = React;
  const { createRoot } = await import("react-dom/client");
  const { ReportQuestionReview } = await import("../src/report-review");
  const report = {
    id: "duplicate", exam_title: "Đề mẫu", reason: "duplicate_question", message: "",
    details: { question_label: "Câu 3", wrong_option_ids: ["b"], error_detail: "Trùng câu 1" },
    status: "open" as const, created_at: "2026-12-14T00:00:00Z",
  };
  const target = { id: "same-id", version: 3, exam_version: 9 };
  const updated = { id: target.id, version: 4, exam_version: 10 };
  const question = {
    client_id: "original", prompt: [{ type: "text", value: "2 + 3" }],
    type: "single_choice", difficulty: "easy", points: 1, tags: ["Toán"],
    options: ["a", "b"].map((id, i) => ({ id, content: [{ type: "text", value: String(i + 4) }] })),
    answer: { correct_option_ids: ["a"] }, explanation: [],
  };
  const requests: { method: string; body: any }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    assert.equal(String(input), "/api/admin/reports/duplicate/question");
    if (!init?.body)
      return Response.json({ question, target, status: "open", can_delete: true, suggested_answer: "A",
        option_order: ["b", "a"], suggested_explanation: "" });
    const body = JSON.parse(String(init.body));
    requests.push({ method: init.method!, body });
    return Response.json({ question: body.question, target: updated });
  };
  const container = dom.window.document.getElementById("root")!;
  const root = createRoot(container);
  const button = (text: string) => Array.from(container.querySelectorAll("button"))
    .find((el) => el.textContent?.trim() === text)!;
  const click = (el: HTMLElement) => act(async () => el.click());
  let action = "";
  try {
    await act(async () => root.render(
      <ReportQuestionReview report={report} onBack={() => {}} onAccepted={(result) => { action = result; }} />,
    ));
    assert.match(container.textContent!, /Trùng câu 1/);
    assert.match(container.querySelector(".report-review-answer.report-proposal")!.textContent!, /Bị báo sai/);
    const correctB = container.querySelectorAll<HTMLInputElement>(".option-editor input[type=radio]")[1];
    await click(correctB);
    assert.equal(button("Xóa câu trùng"), undefined);
    assert(button("Chấp nhận đề xuất").disabled);
    await click(button("Hủy chỉnh sửa"));
    assert(!correctB.checked);
    const type = container.querySelector<HTMLSelectElement>("form select")!;
    await act(async () => {
      type.value = "multiple_choice";
      type.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });
    const inputs = container.querySelectorAll<HTMLInputElement>(".option-editor input[type=checkbox]");
    assert.equal(inputs.length, 2);
    await click(inputs[1]);
    await click(button("Lưu chỉnh sửa"));
    assert.equal(requests[0].method, "PUT");
    assert.deepEqual(requests[0].body.target, target);
    assert.deepEqual(requests[0].body.question, {
      ...question, type: "multiple_choice", answer: { correct_option_ids: ["a", "b"] },
      explanation: [{ type: "text", value: "" }],
    });
    const dialog = container.querySelector("dialog")!;
    dialog.showModal ??= () => { dialog.open = true; };
    dialog.close ??= () => { dialog.open = false; };
    await click(button("Xóa câu trùng"));
    assert(dialog.open);
    await click(button("Hủy"));
    assert.equal(requests.length, 1);
    assert(!dialog.open);
    await click(button("Xóa câu trùng"));
    await click(button("Xác nhận xóa"));
    assert.equal(action, "deleted");
    assert.deepEqual(requests[1], { method: "DELETE", body: { target: updated } });
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});
