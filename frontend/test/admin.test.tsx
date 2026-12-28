import test from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter } from "react-router-dom";
import { Admin } from "../src/admin";
import { template } from "../src/types";

test("admin selects exams, confirms deletion and retains selection on failure", async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost:5173/admin",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const originalFetch = globalThis.fetch;
  let exams = Array.from({ length: 12 }, (_, i) => ({
    id: `exam-${i}`,
    title: `De ${i}`,
    subject: "Toan",
    grade: "12",
    version: 1,
    status: "published",
    content: template,
  }));
  const deletions: string[][] = [];
  let confirmed = false,
    fail = false;
  const confirmations: string[] = [];
  dom.window.confirm = (message) => {
    confirmations.push(message);
    return confirmed;
  };
  globalThis.fetch = async (input, options) => {
    const url = String(input);
    let body: unknown = {};
    let status = 200;
    if (url === "/api/session")
      body = {
        user: { id: "admin", email: "admin@example.com", role: "admin" },
      };
    else if (options?.method === "DELETE") {
      const { ids } = JSON.parse(String(options.body));
      deletions.push(ids);
      if (fail) {
        body = { error: "Xoa that bai" };
        status = 500;
      } else {
        exams = exams.filter((e) => !ids.includes(e.id));
        body = { deleted: ids.length };
      }
    } else if (url.startsWith("/api/admin/exams?")) body = { items: exams };
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };
  const root = createRoot(document.getElementById("root")!);
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(text),
    )!;
  const checks = () =>
    Array.from(
      document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]'),
    );
  const click = async (element: HTMLElement) =>
    act(async () => element.click());
  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <Admin />
        </MemoryRouter>,
      ),
    );
    await click(button("Quản lý đề"));
    assert.equal(checks().length, 13, "One checkbox per exam and select all");
    assert.ok(button("Xóa đã chọn").disabled);
    await click(checks()[1]);
    await click(checks()[2]);
    await click(button("Xóa đã chọn"));
    assert.equal(
      deletions.length,
      0,
      "Cancelling confirmation sends no deletion",
    );
    assert.match(confirmations[0], /2/);
    confirmed = true;
    fail = true;
    await click(button("Xóa đã chọn"));
    assert.deepEqual(deletions[0], ["exam-0", "exam-1"]);
    assert.ok(
      checks()[1].checked && checks()[2].checked,
      "Failed deletion preserves selection",
    );
    assert.match(document.body.textContent || "", /Xoa that bai/);
    await click(checks()[0]);
    assert.ok(
      checks().every((c) => c.checked),
      "Select all checks current page",
    );
    await click(checks()[0]);
    assert.ok(
      checks().every((c) => !c.checked),
      "Select all can clear selection",
    );
    await click(checks()[1]);
    await act(async () =>
      document
        .querySelector("form.search-box")!
        .dispatchEvent(
          new dom.window.Event("submit", { bubbles: true, cancelable: true }),
        ),
    );
    assert.ok(
      checks().every((c) => !c.checked),
      "Searching clears selection",
    );
    await click(checks()[1]);
    await click(button("Sau"));
    assert.ok(
      checks().every((c) => !c.checked),
      "Changing page clears selection",
    );
    await click(checks()[1]);
    await click(button("Trước"));
    assert.ok(
      checks().every((c) => !c.checked),
      "Returning to a page does not restore selection",
    );
    await click(checks()[1]);
    await click(checks()[2]);
    fail = false;
    await click(button("Xóa đã chọn"));
    assert.deepEqual(deletions.at(-1), ["exam-0", "exam-1"]);
    assert.equal(
      document.querySelectorAll(".admin-list .review-item").length,
      10,
    );
    assert.ok(button("Xóa đã chọn").disabled);
    assert.ok(!document.querySelector('[aria-label="Chọn đề De 0"]'));
    assert.match(document.body.textContent || "", /Đã xóa 2 đề/);
    await click(checks()[0]);
    await click(button("Xóa đã chọn"));
    assert.equal(deletions.at(-1)!.length, 10);
    assert.equal(
      document.querySelectorAll(".admin-list .review-item").length,
      0,
    );
    assert.match(document.body.textContent || "", /Chưa có nội dung phù hợp/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});

test("admin imports JSON file directly into database", async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost:5173/admin",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const originalFetch = globalThis.fetch;
  let exams: any[] = [];
  const createdExams: any[] = [];

  globalThis.fetch = async (input, options) => {
    const url = String(input);
    let body: unknown = {};
    let status = 200;
    if (url === "/api/session") {
      body = {
        user: { id: "admin", email: "admin@example.com", role: "admin" },
      };
    } else if (url === "/api/admin/exams" && options?.method === "POST") {
      const data = JSON.parse(String(options.body));
      createdExams.push(data);
      const newExam = {
        id: "exam-imported",
        title: data.content.title,
        subject: data.content.subject,
        grade: data.content.grade,
        version: 1,
        status: data.status,
        content: data.content,
      };
      exams.push(newExam);
      body = { id: "exam-imported" };
      status = 201;
    } else if (url === "/api/admin/exams/import" && options?.method === "POST") {
      createdExams.push(...JSON.parse(String(options.body)));
      body = { ids: ["exam-with-image"] };
      status = 201;
    } else if (url.startsWith("/api/admin/exams?")) {
      body = { items: exams };
    }
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };

  const root = createRoot(document.getElementById("root")!);
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(text),
    )!;

  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <Admin />
        </MemoryRouter>,
      ),
    );
    await act(async () => button("Quản lý đề").click());

    const fileInput = document.querySelector<HTMLInputElement>(
      'input[type="file"][accept*="application/json"]',
    )!;
    assert.ok(fileInput, "Direct JSON import file input exists");
    assert.equal(fileInput.multiple, true);

    const sampleJson = JSON.stringify({
      title: "Đề kiểm tra 15 phút Số học",
      subject: "Toán học",
      questions: [
        {
          type: "single_choice",
          prompt: [{ type: "text", value: "3 + 5 bằng bao nhiêu?" }],
          options: [
            { id: "a", content: [{ type: "text", value: "8" }] },
            { id: "b", content: [{ type: "text", value: "9" }] },
          ],
          answer: { correct_option_ids: ["a"] },
          points: 10,
        },
      ],
    });

    const fakeFile = {
      name: "test-exam.json",
      size: sampleJson.length,
      text: async () => sampleJson,
    } as unknown as File;

    Object.defineProperty(fileInput, "files", {
      value: [fakeFile],
      configurable: true,
    });

    await act(async () => {
      fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
    });

    assert.equal(createdExams.length, 1, "Sent exam to backend");
    assert.equal(createdExams[0].status, "published");
    assert.equal(
      createdExams[0].content.title,
      "Đề kiểm tra 15 phút Số học",
    );
    assert.match(
      document.body.textContent || "",
      /Đã nhập và lưu thành công 1 đề thi "Đề kiểm tra 15 phút Số học" vào cơ sở dữ liệu/,
    );
    const withImages = JSON.parse(sampleJson);
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=";
    withImages.questions[0].prompt.push({ type: "image", src: "images/hinh.png" });
    withImages.questions[0].explanation = [
      { type: "image", base64: png, alt: "Lời giải" },
    ];
    const imageFile = new dom.window.File(
      [Buffer.from(png, "base64")],
      "hinh.png",
      { type: "image/png" },
    );
    const imageJson = { ...fakeFile, text: async () => JSON.stringify(withImages) };
    Object.defineProperty(fileInput, "files", {
      value: [imageJson, imageFile],
      configurable: true,
    });
    const reader = globalThis.FileReader;
    globalThis.FileReader = dom.window.FileReader;
    try {
      await act(async () => {
        fileInput.dispatchEvent(new dom.window.Event("change", { bubbles: true }));
        await new Promise((resolve) => setTimeout(resolve, 50));
      });
    } finally {
      globalThis.FileReader = reader;
    }
    assert.equal(createdExams.length, 2);
    assert.equal(
      createdExams[1].questions[0].prompt[1].value,
      "data:image/png;base64," + png,
    );
    assert.equal(createdExams[1].questions[0].explanation[0].value, png);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});

test("admin chooses between archiving and permanently deleting questions", async () => {
  const dom = new JSDOM('<!doctype html><div id="root"></div>', {
    url: "http://localhost:5173/admin",
  });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    localStorage: dom.window.localStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const originalFetch = globalThis.fetch;
  let questions = [
    {
      id: "q-1",
      status: "published",
      version: 1,
      content: {
        type: "single_choice",
        prompt: [{ type: "text", value: "Câu hỏi trắc nghiệm số 1" }],
        options: [{ id: "a", content: [{ type: "text", value: "Đáp án A" }] }],
        answer: { correct_option_ids: ["a"] },
        points: 1,
      },
    },
  ];
  const deleteCalls: any[] = [];

  globalThis.fetch = async (input, options) => {
    const url = String(input);
    let body: unknown = {};
    let status = 200;
    if (url === "/api/session") {
      body = {
        user: { id: "admin", email: "admin@example.com", role: "admin" },
      };
    } else if (url.startsWith("/api/admin/questions") && options?.method === "DELETE") {
      const data = JSON.parse(String(options.body));
      deleteCalls.push(data);
      if (data.permanent) {
        questions = questions.filter((q) => !data.ids.includes(q.id));
      } else {
        questions = questions.map((q) =>
          data.ids.includes(q.id) ? { ...q, status: "archived" } : q,
        );
      }
      body = { deleted: data.ids.length, mode: data.permanent ? "permanent" : "archived" };
    } else if (url.startsWith("/api/admin/questions?")) {
      body = { items: questions, total: questions.length, page: 1, limit: 12 };
    }
    return new Response(JSON.stringify(body), {
      status,
      headers: { "Content-Type": "application/json" },
    });
  };

  const root = createRoot(document.getElementById("root")!);
  const button = (text: string) =>
    Array.from(document.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(text),
    )!;

  try {
    await act(async () =>
      root.render(
        <MemoryRouter>
          <Admin />
        </MemoryRouter>,
      ),
    );
    await act(async () => button("Câu hỏi").click());

    // Check subject filter is present
    const subjectSelect = Array.from(document.querySelectorAll("label")).find(
      (l) => l.textContent?.includes("Môn học"),
    )?.querySelector("select");
    assert.ok(subjectSelect, "Subject filter dropdown exists in questions tab");

    // Click single question delete button
    const deleteBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Xóa" && b.className.includes("danger"),
    )!;
    assert.ok(deleteBtn, "Row delete button exists");
    await act(async () => deleteBtn.click());

    // Modal dialog should appear
    const dialog = document.querySelector(".delete-confirm-dialog");
    assert.ok(dialog, "Delete options dialog appears");
    assert.ok(dialog.textContent?.includes("Chuyển vào lưu trữ"));
    assert.ok(dialog.textContent?.includes("Xóa vĩnh viễn khỏi Database"));

    // Select archive option
    const archiveCard = Array.from(document.querySelectorAll(".delete-option-card")).find(
      (el) => el.textContent?.includes("Chuyển vào lưu trữ"),
    )! as HTMLElement;
    await act(async () => archiveCard.click());

    // Confirm archive
    const confirmArchiveBtn = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.includes("Xác nhận chuyển vào lưu trữ"),
    )!;
    assert.ok(confirmArchiveBtn, "Confirm archive button is visible");
    await act(async () => confirmArchiveBtn.click());

    assert.equal(deleteCalls.length, 1);
    assert.deepEqual(deleteCalls[0], { ids: ["q-1"], permanent: false });
    assert.match(document.body.textContent || "", /Đã chuyển 1 câu hỏi vào mục Lưu trữ/);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = originalFetch;
    dom.window.close();
  }
});
