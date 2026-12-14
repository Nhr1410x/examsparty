import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { emptyQuestion, type Question } from "../src/types";

const dom = new JSDOM('<!doctype html><div id="root"></div>', {
  url: "http://localhost:5173",
});
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  Node: dom.window.Node,
  Element: dom.window.Element,
  HTMLElement: dom.window.HTMLElement,
  HTMLInputElement: dom.window.HTMLInputElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  Event: dom.window.Event,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
});

async function openReport(t: TestContext, question: Question) {
  const React = await import("react");
  const { act } = React;
  const { createRoot } = await import("react-dom/client");
  const { QuestionReportButton } = await import("../src/report-modal");
  const container = document.getElementById("root")!;
  const root = createRoot(container);
  const calls: { url: string; method?: string; body: any }[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({ url: String(input), method: init?.method, body: JSON.parse(String(init?.body)) });
    return Response.json({ ok: true, id: "report-123" }, { status: 201 });
  };
  t.after(async () => {
    globalThis.fetch = originalFetch;
    await act(async () => root.unmount());
  });

  const click = async (selector: string) => {
    const target = container.querySelector<HTMLElement>(selector);
    assert.ok(target, `Missing control ${selector}`);
    await act(async () => target.click());
  };
  const fill = async (selector: string, value: string) => {
    const field = container.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector);
    assert.ok(field, `Missing field ${selector}`);
    await act(async () => {
      Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!.call(field, value);
      field.dispatchEvent(new Event("input", { bubbles: true }));
    });
  };
  const submit = async () => {
    await click(".report-submit-btn");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/reports");
    assert.equal(calls[0].method, "POST");
    assert.match(container.querySelector(".report-success-state")!.textContent!, /Đã gửi phản ánh thành công/);
    return calls[0].body;
  };

  await act(async () => root.render(
    <QuestionReportButton
      context={{
        examId: "exam-1",
        examTitle: "Đề thi thử THPT Quốc Gia",
        questionLabel: "Câu 5",
        questionPromptText: "Gia tốc rơi tự do tại mặt đất là bao nhiêu?",
        question,
      }}
    />,
  ));
  assert.equal(container.querySelector(".report-modal-backdrop"), null);
  await click(".question-report-trigger-btn");
  assert.ok(container.querySelector("dialog.report-modal-backdrop"));
  return { container, click, fill, submit };
}

test("question reports keep the error, affected options, answer and solution separate", async (t) => {
  const { container, click, fill, submit } = await openReport(t, {
    ...emptyQuestion(),
    client_id: "question-5",
    type: "multiple_choice",
    options: [
      { id: "third", content: [{ type: "text", value: "10 m/s" }] },
      { id: "first", content: [{ type: "text", value: "9 m" }] },
      { id: "second", content: [{ type: "text", value: "9,8 m/s²" }] },
    ],
  });
  assert.equal(container.querySelector("#report-modal-title")?.textContent, "Báo lỗi câu hỏi");
  assert.match(container.querySelector(".report-subtitle")!.textContent!, /Câu 5/);
  assert.match(container.querySelector(".preview-text")!.textContent!, /Gia tốc rơi tự do/);
  assert.equal(container.querySelectorAll('.report-reason-chip input[type="radio"]').length, 6);
  await click('input[value="unclear_explanation"]');
  assert.match(container.querySelector(".report-reason-chip.active")!.textContent!, /Giải thích chưa hợp lý/);
  assert.equal(container.querySelector<HTMLTextAreaElement>("#report-error-detail")?.maxLength, 3000);
  assert.equal(container.querySelector(".report-option strong")?.textContent, "A");
  assert.equal(container.querySelector(".report-option span")?.textContent, "10 m/s");
  await click('input[value="third"]');
  await click('input[value="first"]');
  await click('input[value="second"]');
  await click('input[value="second"]');
  await fill("#report-error-detail", "  Hai phương án dùng sai đơn vị.  ");
  await fill("#report-suggested-answer", "Phương án C");
  await fill("#report-message-text", "Gia tốc gần mặt đất xấp xỉ 9,8 m/s².");

  const body = await submit();
  assert.equal(body.exam_id, "exam-1");
  assert.equal(body.question_label, "Câu 5");
  assert.equal(body.reason, "unclear_explanation");
  assert.equal(body.details.client_id, "question-5");
  assert.deepEqual(body.details.option_order, ["third", "first", "second"]);
  assert.deepEqual(body.details.wrong_option_ids, ["third", "first"]);
  assert.equal(body.details.error_detail, "Hai phương án dùng sai đơn vị.");
  assert.equal(body.suggested_answer, "Phương án C");
  assert.equal(body.message, "Gia tốc gần mặt đất xấp xỉ 9,8 m/s².");
});

test("duplicate question reports omit hidden answer edits and wrong options", async (t) => {
  const { container, click, fill, submit } = await openReport(t, emptyQuestion());
  await click(".report-option");
  await fill("#report-suggested-answer", "B");
  await fill("#report-message-text", "Lời giải cũ");
  await click('input[value="duplicate_question"]');
  assert.match(container.querySelector(".report-reason-chip.active")!.textContent!, /Trùng câu hỏi/);
  assert.equal(container.querySelector(".report-option, #report-suggested-answer, #report-message-text"), null);
  await fill("#report-error-detail", "Trùng với câu 7.");
  const body = await submit();
  assert.equal(body.reason, "duplicate_question");
  assert.equal(body.details.error_detail, "Trùng với câu 7.");
  assert.deepEqual(body.details.wrong_option_ids, []);
  assert.equal(body.suggested_answer, "");
  assert.equal(body.message, "");
});

test("true/false reports use statement IDs and keep the description optional", async (t) => {
  const { container, click, submit } = await openReport(t, {
    ...emptyQuestion(),
    type: "true_false",
    options: undefined,
    statements: [
      { id: "statement-1", content: [{ type: "text", value: "Một" }] },
      { id: "statement-7", content: [{ type: "text", value: "Hai" }] },
    ],
  });
  assert.match(container.textContent!, /Nhận định có lỗi/);
  assert.equal(container.querySelectorAll(".report-option strong")[1].textContent, "Ý 2");
  await click('input[value="statement-7"]');
  const body = await submit();
  assert.deepEqual(body.details.wrong_option_ids, ["statement-7"]);
  assert.equal(body.details.error_detail, "");
  assert.equal(body.message, "");
});

for (const type of ["short_answer", "essay"] as const) {
  test(`${type} reports can include just the error, with a fresh form after cancel`, async (t) => {
    const { container, click, fill, submit } = await openReport(t, {
      ...emptyQuestion(),
      type,
      options: undefined,
    });
    assert.equal(container.querySelector(".report-option"), null);
    await fill("#report-error-detail", "Bản nháp");
    await click(".report-close-btn");
    await click(".question-report-trigger-btn");
    assert.equal(container.querySelector<HTMLTextAreaElement>("#report-error-detail")?.value, "");
    await click('input[value="content_error"]');
    await fill("#report-error-detail", "Đề bài thiếu đơn vị.");
    const body = await submit();
    assert.equal(body.details.error_detail, "Đề bài thiếu đơn vị.");
    assert.deepEqual(body.details.wrong_option_ids, []);
    assert.equal(body.message, "");
  });
}
