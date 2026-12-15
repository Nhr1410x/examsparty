import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createMemoryDatabase } from "../dev/memory-db.js";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db.js";
import { seed, sampleExam } from "../src/seed.js";
import { randomUUID } from "node:crypto";

test("personal pool counts every published occurrence and can skip reordered duplicates", async () => {
  const db = createMemoryDatabase();
  await migrate(db);
  const frontendOrigin = "http://localhost:5173";
  const client = request.agent(
    createApp(db, { frontendOrigin, production: false }),
  );
  const first = sampleExam.questions[0];
  const reordered = {
    ...first,
    client_id: "copy",
    options: first.options.toReversed(),
  };
  const different = structuredClone(first);
  different.client_id = "variant";
  different.options[1].content[0].value = "Số 4 là số nguyên tố.";
  const subject = sampleExam.subject;
  for (const [status, questions] of [
    ["published", [first]],
    ["published", [reordered, different]],
    ["draft", [sampleExam.questions[1]]],
    ["archived", [sampleExam.questions[2]]],
  ]) {
    await db.query(
      "INSERT INTO exams (id,title,subject,grade,description,content,status) VALUES ($1,$2,$3,$4,$5,$6,$7)",
      [
        randomUUID(),
        sampleExam.title,
        subject,
        "10",
        "",
        JSON.stringify({ ...sampleExam, questions }),
        status,
      ],
    );
  }
  const catalog = await client.get("/api/catalog").expect(200);
  const summary = await client.get("/api/personal-exams/subjects").expect(200);
  assert.equal(summary.body[0].exam_count, catalog.body.exams);
  assert.equal(summary.body[0].total_questions, catalog.body.questions);
  assert.equal(summary.body[0].total_questions, 3);
  assert.equal(summary.body[0].available_questions, 2);
  const single = summary.body[0].sources.find(
    (s) => s.question_keys.length === 1,
  );
  const pair = summary.body[0].sources.find(
    (s) => s.question_keys.length === 2,
  );
  assert.equal(single.question_keys[0], pair.question_keys[0]);
  assert.notEqual(pair.question_keys[0], pair.question_keys[1]);
  const restricted = await client
    .post("/api/personal-exams/generate")
    .set("Origin", frontendOrigin)
    .send({ subject, question_count: 3, exam_ids: [single.id] })
    .expect(201);
  assert.equal(restricted.body.question_count, 1);
  for (const exam_ids of [
    [],
    [restricted.body.id],
    [single.id, randomUUID()],
  ]) {
    await client
      .post("/api/personal-exams/generate")
      .set("Origin", frontendOrigin)
      .send({ subject, exam_ids })
      .expect(400);
  }
  for (const [options, count] of [
    [{}, 2],
    [{ deduplicate: true }, 2],
    [{ deduplicate: false }, 3],
  ]) {
    const generated = await client
      .post("/api/personal-exams/generate")
      .set("Origin", frontendOrigin)
      .send({ subject, question_count: 3, ...options })
      .expect(201);
    const { body } = await client
      .get(`/api/exams/${generated.body.id}`)
      .expect(200);
    const { questions } = body.content;
    assert.equal(questions.length, count);
    assert.equal(new Set(questions.map((q) => q.client_id)).size, count);
    assert.ok(
      questions.some((q) =>
        q.options.some(
          (o) => o.content[0].value === different.options[1].content[0].value,
        ),
      ),
    );
    assert.ok(questions.every((q) => !q.answer && !q.explanation));
  }
  const after = await client.get("/api/personal-exams/subjects").expect(200);
  assert.deepEqual(after.body, summary.body);
});

test("personal exams: generation, privacy, taking attempt, and deletion", async () => {
  const db = createMemoryDatabase();
  await migrate(db);
  const config = {
    production: false,
    frontendOrigin: "http://localhost:5173",
    adminEmail: "admin@example.com",
    adminPassword: "test-password-123",
    seedDemo: true,
  };
  await seed(db, config);
  const app = createApp(db, config);
  const client1 = request.agent(app);
  const client2 = request.agent(app);

  const post = (agent, url) =>
    agent.post(url).set("Origin", config.frontendOrigin);
  const del = (agent, url) =>
    agent.delete(url).set("Origin", config.frontendOrigin);

  // 1. Check available subjects
  const subjectsRes = await client1.get("/api/personal-exams/subjects");
  assert.equal(subjectsRes.status, 200);
  assert(Array.isArray(subjectsRes.body));
  const math = subjectsRes.body.find((s) => s.subject === "Toán học");
  assert(math, "Math subject should be available");
  assert(math.available_questions > 0);

  // 2. Generate a personal exam
  const genRes = await post(client1, "/api/personal-exams/generate").send({
    subject: "Toán học",
    question_count: 5,
    time_limit_minutes: 25,
    title: "Đề test tự luyện Toán học",
  });
  assert.equal(genRes.status, 201);
  const exam = genRes.body;
  assert.equal(exam.subject, "Toán học");
  assert.equal(exam.status, "personal");
  assert.equal(exam.time_limit_minutes, 25);
  assert(exam.question_count <= 5);

  // 3. Verify it does NOT appear in public catalog or public exams
  const publicExams = await client1.get("/api/exams");
  assert(!publicExams.body.items.some((e) => e.id === exam.id));
  const catalog = await client1.get("/api/catalog");
  assert(!catalog.body.topics.includes("Đề test tự luyện"));

  // 4. Client 1 (owner) CAN access the exam
  const getOwner = await client1.get(`/api/exams/${exam.id}`);
  assert.equal(getOwner.status, 200);
  assert.equal(getOwner.body.id, exam.id);

  // 5. Client 2 (different session) CANNOT access the personal exam
  const getStranger = await client2.get(`/api/exams/${exam.id}`);
  assert.equal(getStranger.status, 404);

  // 6. Client 1 CAN start an attempt for this personal exam
  const attemptRes = await post(client1, "/api/attempts").send({
    exam_id: exam.id,
    mode: "practice",
  });
  assert.equal(attemptRes.status, 201);
  assert.equal(attemptRes.body.exam_id, exam.id);

  // 7. Client 2 CANNOT start an attempt for Client 1's personal exam
  const strangerAttempt = await post(client2, "/api/attempts").send({
    exam_id: exam.id,
    mode: "practice",
  });
  assert.equal(strangerAttempt.status, 404);

  // 8. Listed in personal exams for Client 1, but NOT Client 2
  const list1 = await client1.get("/api/personal-exams");
  assert(list1.body.items.some((e) => e.id === exam.id));
  const list2 = await client2.get("/api/personal-exams");
  assert(!list2.body.items.some((e) => e.id === exam.id));

  // 9. Delete personal exam
  const delRes = await del(client1, `/api/personal-exams/${exam.id}`);
  assert.equal(delRes.status, 200);

  const getDeleted = await client1.get(`/api/exams/${exam.id}`);
  assert.equal(getDeleted.status, 404);
});
