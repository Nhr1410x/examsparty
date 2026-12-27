import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { PDFDocument } from "pdf-lib";
import { createMemoryDatabase } from "../dev/memory-db.js";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db.js";
import { seed } from "../src/seed.js";
import { processPractice } from "../src/practice.js";

const root = "/api/practice";
const manage = root + "/manage";
const origin = "http://localhost:5173";
const post = (agent, path) => agent.post(path).set("Origin", origin);
const put = (agent, path) => agent.put(path).set("Origin", origin);
const question = {
  type: "single_choice",
  points: 6,
  answer: "A",
  prompt: "",
  criteria: [],
  partial: false,
  tolerance: null,
};
const essay = {
  ...question,
  type: "essay",
  points: 4,
  prompt: "Giải thích",
  answer: "Đáp án riêng",
  criteria: [{ label: "Lập luận", points: 4 }],
};
async function setup(t, ai = false) {
  const db = createMemoryDatabase();
  t.after(() => db.end());
  await migrate(db);
  const config = {
    frontendOrigin: origin,
    adminEmail: "admin@example.com",
    adminPassword: "test-password-123",
    gemini: ai ? { key: "test-key", model: "gemini-test" } : undefined,
  };
  await seed(db, config);
  const app = createApp(db, config);
  const owner = request.agent(app),
    other = request.agent(app),
    learner = request.agent(app);
  await post(owner, "/api/auth/login")
    .send({ email: config.adminEmail, password: config.adminPassword })
    .expect(200);
  const account = {
    email: "teacher@example.com",
    password: "test-password-123",
    role: "organizer",
  };
  await post(owner, "/api/admin/users").send(account).expect(201);
  await post(other, "/api/auth/login")
    .send({ email: account.email, password: account.password })
    .expect(200);
  const doc = await PDFDocument.create();
  doc.addPage();
  const paper = Buffer.from(await doc.save());
  doc.addPage();
  const key = Buffer.from(await doc.save());
  const data = {
    title: "Đề riêng",
    instructions: "",
    version: 0,
    minutes: 20,
    deadline: null,
    reveal: "never",
    requireCode: true,
    ai,
    questions: [question, essay],
  };
  const draft = (
    await post(owner, manage + "/new")
      .field("data", JSON.stringify(data))
      .attach("paper", paper, "paper.pdf")
      .attach("key", key, "key.pdf")
      .expect(200)
  ).body;
  const path = manage + "/" + draft.id;
  const share = async (action) =>
    (
      await post(owner, path + "/share")
        .send({ action, version: 1 })
        .expect(200)
    ).body.code;
  const code = await share("open");
  const join = root + "/join/" + code;
  const start = async (agent) =>
    root +
    "/attempts/" +
    (await post(agent, join).send({ learner: "An", code: "01" }).expect(200))
      .body.id;
  return {
    db,
    config,
    owner,
    other,
    learner,
    path,
    join,
    start,
    share,
    paper,
    key,
    app,
  };
}
test("private practice restricts files and grading to the owner, preserves active attempts on rotation and scores once", async (t) => {
  const { owner, other, learner, path, join, start, share, paper, key, app } =
    await setup(t);
  await other.get("/api/admin/users").expect(403);
  await other.get(path).expect(404);
  await other.get(path + "/file/key").expect(404);
  await learner.get(path + "/file/paper").expect(401);
  await learner.get("/api/exams/" + path.split("/").at(-1)).expect(404);
  assert.deepEqual((await other.get(manage).expect(200)).body.items, []);
  const publicInfo = (await learner.get(join).expect(200)).body;
  assert.equal(publicInfo.content.questions[0].answer, undefined);
  assert.equal(publicInfo.content.questions[1].criteria, undefined);
  assert.equal(publicInfo.content.keyName, undefined);
  const attempt = await start(learner);
  assert.deepEqual((await learner.get(attempt).expect(200)).body.responses, {});
  assert.equal(await start(learner), attempt);
  assert.deepEqual(
    (await learner.get(attempt + "/file").expect(200)).body,
    paper,
  );
  assert.deepEqual((await owner.get(path + "/file/key").expect(200)).body, key);
  await other.get(attempt).expect(404);
  await other.get(attempt + "/file").expect(404);
  const second = request.agent(app);
  const secondAttempt = await start(second);
  await share("rotate");
  await learner.get(join).expect(404);
  await share("close");
  assert.deepEqual(
    (await learner.get(root + "/recent").expect(200)).body.items.map(
      (r) => r.id,
    ),
    [attempt.split("/").at(-1)],
  );
  assert.deepEqual(
    (await other.get(root + "/recent").expect(200)).body.items,
    [],
  );
  const input = {
    revision: 0,
    responses: { 1: "A", 2: "Bài làm" },
    finish: false,
  };
  await put(learner, attempt).send(input).expect(200);
  await put(learner, attempt).send(input).expect(409);
  const finish = { ...input, revision: 1, finish: true };
  const submitted = (await put(learner, attempt).send(finish).expect(200)).body;
  assert.equal(submitted.score, null);
  assert.equal(submitted.grades[1].status, "review");
  assert.deepEqual(
    (await put(learner, attempt).send(finish).expect(200)).body,
    submitted,
  );
  await put(second, secondAttempt)
    .send({ ...input, finish: true, responses: { 1: "A" } })
    .expect(200);
  const grades = path + "/grades";
  const rows = (await owner.get(grades).expect(200)).body.items;
  assert.equal(rows.length, 2);
  assert.equal(Number(rows.find((r) => r.score !== null).score), 6);
  await other.get(grades).expect(404);
  const review = grades + "/" + submitted.id;
  const correction = {
    index: 1,
    awarded: 2,
    reason: "Đúng một phần",
    revision: 0,
  };
  await put(other, review).send(correction).expect(404);
  await put(owner, review).send(correction).expect(200);
  await put(owner, review).send(correction).expect(409);
  const result = (await learner.get(attempt).expect(200)).body;
  assert.equal(Number(result.score), 8);
  assert.equal(result.answers, undefined);
  assert.equal((await owner.get(review)).body.history.length, 1);
});
test("worker submits saved responses after deadline and validates Gemini scores", async (t) => {
  const { db, config, learner, start } = await setup(t, true);
  const attempt = await start(learner);
  await put(learner, attempt)
    .send({
      revision: 0,
      responses: { 1: "A", 2: "Giải thích" },
      finish: false,
    })
    .expect(200);
  await db.query("UPDATE practice_attempts SET expires_at=$1", [
    new Date(Date.now() - 1000),
  ]);
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                text: JSON.stringify({
                  review: false,
                  criteria: [{ id: 1, points: 3, reason: "Hợp lý" }],
                }),
              },
            ],
          },
        },
      ],
    }),
  );
  await processPractice(db, config);
  const result = (await learner.get(attempt).expect(200)).body;
  assert.equal(Number(result.score), 9);
  assert.equal(mock.mock.callCount(), 1);
  assert.equal(mock.mock.calls[0].arguments[1].body.includes("learner"), false);
  await processPractice(db, config);
  assert.equal(mock.mock.callCount(), 1);
});
test("invalid Gemini marks leave the submission available for teacher review", async (t) => {
  const { db, config, learner, start } = await setup(t, true);
  const attempt = await start(learner);
  await put(learner, attempt)
    .send({ revision: 0, responses: { 1: "A", 2: "Giải thích" }, finish: true })
    .expect(200);
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({
      candidates: [
        {
          finishReason: "STOP",
          content: {
            parts: [
              {
                text: JSON.stringify({
                  review: false,
                  criteria: [{ id: 1, points: 5, reason: "Hợp lý" }],
                }),
              },
            ],
          },
        },
      ],
    }),
  );
  await processPractice(db, config);
  const result = (await learner.get(attempt).expect(200)).body;
  assert.equal(result.grades[1].status, "review");
  assert.equal(result.score, null);
  assert.equal(result.responses[2], "Giải thích");
});
