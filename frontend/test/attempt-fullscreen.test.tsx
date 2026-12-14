import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { Detail } from "../src/pages";
import { Player } from "../src/player";
import { template } from "../src/types";
import { startAttempt } from "../src/attempt";

for (const mode of ["practice", "exam"] as const) {
  test(`${mode} requests fullscreen on start and remains usable after exiting`, async (t) => {
    const { window } = new JSDOM('<!doctype html><div id="root"></div>', {
      url: "http://localhost/",
    });
    const { document } = window;
    Object.assign(globalThis, {
      window,
      document,
      localStorage: window.localStorage,
      IS_REACT_ACT_ENVIRONMENT: true,
    });
    const root = createRoot(document.getElementById("root")!);
    t.after(async () => {
      await act(async () => root.unmount());
      window.close();
    });
    let active = false;
    let requests = 0;
    const setFullscreen = (value: boolean) => {
      active = value;
      document.dispatchEvent(new window.Event("fullscreenchange"));
    };
    Object.defineProperties(document, {
      fullscreenElement: {
        get: () => (active ? document.documentElement : null),
      },
      fullscreenEnabled: { value: true },
    });
    document.documentElement.requestFullscreen = async () => {
      requests++;
      if (mode === "exam" && requests === 1)
        throw new Error("Permission denied");
      setFullscreen(true);
    };
    document.exitFullscreen = async () => setFullscreen(false);
    const exam = { id: "abc", subject: "Toán", content: template };
    const attempt = {
      id: "1",
      mode,
      status: "active",
      snapshot: template,
      responses: {},
      feedback: {},
      server_time: new Date().toISOString(),
    };
    t.mock.method(globalThis, "fetch", async (url: string) =>
      Response.json(url.includes("/exams/") ? exam : attempt),
    );
    await act(async () =>
      root.render(
        <MemoryRouter initialEntries={["/exams/abc"]}>
          <Routes>
            <Route path="/exams/:id" element={<Detail />} />
            <Route path="/attempts/:id" element={<Player />} />
            <Route path="/recent" element={<div />} />
          </Routes>
        </MemoryRouter>,
      ),
    );
    const button = (label: string) =>
      Array.from(document.querySelectorAll("button")).find(
        (b) =>
          b.textContent?.trim() === label ||
          b.getAttribute("aria-label") === label,
      )!;
    if (mode === "exam") {
      await act(async () => button("Bắt đầu thi thử").click());
      assert.equal(requests, 0);
    }
    await act(async () => {
      button(mode === "exam" ? "Vào thi ngay" : "Bắt đầu luyện tập").click();
      assert.equal(
        requests,
        1,
        "fullscreen must be requested during the click",
      );
    });
    assert.ok(document.querySelector(".focused-panel"));
    assert.equal(active, mode === "practice");
    if (active) await act(async () => setFullscreen(false)); // Escape
    await act(async () => button("Toàn màn hình").click());
    assert.ok(button("Thoát toàn màn hình"));
    if (mode === "practice") {
      await act(async () =>
        document.querySelector<HTMLAnchorElement>('a[href="/recent"]')!.click(),
      );
    } else {
      await act(async () => root.render(null));
    }
    assert.equal(active, false);
  });
}

test("failed personal exam generation releases fullscreen before leaving the form", async () => {
  const { window } = new JSDOM();
  const { document } = window;
  Object.assign(globalThis, { document });
  let active = false;
  Object.defineProperty(document, "fullscreenElement", {
    get: () => (active ? document.documentElement : null),
  });
  document.documentElement.requestFullscreen = async () => {
    active = true;
  };
  document.exitFullscreen = async () => {
    active = false;
  };
  const attempt = startAttempt(
    Promise.reject(new Error("Generation failed")),
    "practice",
  );
  assert.ok(active);
  await assert.rejects(attempt, /Generation failed/);
  assert.equal(active, false);
  window.close();
});
