import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createMemoryDatabase } from "../dev/memory-db.js";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db.js";
import { sampleExam, seed } from "../src/seed.js";

async function setup(t) {
  const db = createMemoryDatabase();
  t.after(() => db.end());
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
  const adminAgent = request.agent(app);
  const guestAgent = request.agent(app);

  const post = (agent, url) =>
    agent.post(url).set("Origin", config.frontendOrigin);
  const put = (agent, url) =>
    agent.put(url).set("Origin", config.frontendOrigin);
  const del = (agent, url) =>
    agent.delete(url).set("Origin", config.frontendOrigin);

  const loginRes = await post(adminAgent, "/api/auth/login").send({
    email: config.adminEmail,
    password: config.adminPassword,
  });
  assert.equal(loginRes.status, 200);
  const exam = async (id) =>
    (await db.query("SELECT content FROM exams WHERE id=$1", [id])).rows[0].content;
  const links = async (examId) =>
    (await db.query("SELECT question_id,position FROM exam_questions WHERE exam_id=$1 ORDER BY position", [examId])).rows;
  const report = async (data) => {
    const { body } = await post(guestAgent, "/api/reports").send(data).expect(201);
    return `/api/admin/reports/${body.id}/question`;
  };
  return { db, app, adminAgent, guestAgent, post, put, del, exam, links, report };
}

test("reports: per-question reporting, suggested answers, reason options, and admin resolution", async (t) => {
  const { db, adminAgent, guestAgent, post, put } = await setup(t);
  // Get a seeded exam and question to report
  const examsRes = await guestAgent.get("/api/exams");
  assert.equal(examsRes.status, 200);
  const targetExam = examsRes.body.items[0];
  assert(targetExam?.id);

  const questionsRes = await guestAgent.get("/api/questions");
  assert.equal(questionsRes.status, 200);
  const targetQuestion = questionsRes.body.items[0];

  // 2. Guest submits per-question report with wrong_answer and suggested_answer
  const report1 = await post(guestAgent, "/api/reports").send({
    exam_id: targetExam.id,
    question_id: targetQuestion?.id || null,
    question_label: "Câu 1",
    question_content: "Đơn vị SI của vận tốc là gì?",
    reason: "wrong_answer",
    suggested_answer: "Phương án B (m/s)",
    message: "Hệ thống đang tích đáp án A nhưng tài liệu chuẩn giáo khoa là m/s.",
  });
  assert.equal(report1.status, 201);
  assert(report1.body.id);
  const report1Id = report1.body.id;

  // 3. Guest submits report for unclear explanation
  const report2 = await post(guestAgent, "/api/reports").send({
    exam_id: targetExam.id,
    question_label: "Câu 2",
    reason: "unclear_explanation",
    suggested_answer: "",
    message: "Lời giải chưa giải thích vì sao áp dụng công thức v = s / t.",
  });
  assert.equal(report2.status, 201);
  assert(report2.body.id);

  // 4. Backwards compatibility: report via POST /api/exams/:id/report
  const legacyReport = await post(
    guestAgent,
    `/api/exams/${targetExam.id}/report`,
  ).send({
    message: "Báo lỗi chung toàn bộ đề thi có nhiều lỗi chính tả.",
  });
  assert.equal(legacyReport.status, 201);

  // 5. Admin views reports list
  const adminReportsRes = await adminAgent.get("/api/admin/reports");
  assert.equal(adminReportsRes.status, 200);
  assert.equal(adminReportsRes.body.items.length, 3);
  assert.equal(adminReportsRes.body.total, 3);

  // Find report 1 and verify all fields are persisted
  const item1 = adminReportsRes.body.items.find((r) => r.id === report1Id);
  assert(item1);
  assert.equal(item1.reason, "wrong_answer");
  assert.equal(item1.suggested_answer, "Phương án B (m/s)");
  assert.equal(item1.status, "open");
  assert.equal(item1.exam_title, targetExam.title);
  assert.equal(item1.details?.question_label, "Câu 1");

  // 6. Admin resolves report 1
  const resolveRes = await put(adminAgent, `/api/admin/reports/${report1Id}`).send({
    status: "resolved",
  });
  assert.equal(resolveRes.status, 200);
  assert.equal(resolveRes.body.status, "resolved");

  // 7. Admin filters by open reports
  const openReportsRes = await adminAgent.get("/api/admin/reports?status=open");
  assert.equal(openReportsRes.status, 200);
  assert.equal(openReportsRes.body.total, 2);
  assert(!openReportsRes.body.items.some((r) => r.id === report1Id));

  // 8. Admin filters by resolved reports
  const resolvedReportsRes = await adminAgent.get(
    "/api/admin/reports?status=resolved",
  );
  assert.equal(resolvedReportsRes.status, 200);
  assert.equal(resolvedReportsRes.body.total, 1);
  assert.equal(resolvedReportsRes.body.items[0].id, report1Id);

  const correctionExam = examsRes.body.items.find(({ title }) => title === sampleExam.title);
  assert(correctionExam);
  const { content: exam } = (await db.query("SELECT content FROM exams WHERE id=$1", [correctionExam.id])).rows[0];
  const position = exam.questions.findIndex((q) => q.type === "single_choice");
  const question = exam.questions[position];
  assert(question);
  const corrected = question.options.find((o) => !question.answer.correct_option_ids.includes(o.id));
  const optionOrder = [corrected.id, ...question.options.filter((o) => o.id !== corrected.id).map((o) => o.id)];
  const correction = await post(guestAgent, "/api/reports").send({
    exam_id: correctionExam.id,
    question_label: "Câu 99",
    question_content: question.prompt.map((b) => b.value || "").join(" ").trim(),
    details: { client_id: question.client_id, option_order: optionOrder },
    reason: "wrong_answer",
    suggested_answer: "A",
    message: "Đây là lời giải đã được đối chiếu.",
  });
  assert.equal(correction.status, 201);
  const path = `/api/admin/reports/${correction.body.id}`;
  const review = await adminAgent.get(`${path}/question`);
  assert.equal(review.status, 200);
  assert.equal(review.body.question.client_id, question.client_id);
  assert.deepEqual(review.body.option_order, optionOrder);
  assert.equal(review.body.suggested_explanation, "Đây là lời giải đã được đối chiếu.");
  assert.equal((await guestAgent.get(`${path}/question`)).status, 401);
  const acceptance = { target: review.body.target, correct_option_ids: [corrected.id] };
  assert.equal((await post(guestAgent, `${path}/accept`).send(acceptance)).status, 401);
  assert.equal((await post(adminAgent, `${path}/accept`).send({
    ...acceptance,
    target: { ...acceptance.target, version: acceptance.target.version + 1 },
  })).status, 409);
  assert.equal((await post(adminAgent, `${path}/accept`).send({ ...acceptance, correct_option_ids: ["missing"] })).status, 400);
  const accepted = await post(adminAgent, `${path}/accept`).send(acceptance);
  assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
  assert.equal(accepted.body.status, "resolved");
  const after = await adminAgent.get(`${path}/question`);
  assert.equal(after.body.status, "resolved");
  assert.deepEqual(after.body.question.answer.correct_option_ids, [corrected.id]);
  assert.deepEqual(after.body.question.explanation, [{ type: "text", value: "Đây là lời giải đã được đối chiếu." }]);
  const revised = (await db.query("SELECT content FROM exams WHERE id=$1", [correctionExam.id])).rows[0].content;
  assert.deepEqual(revised.questions[position], after.body.question);
  assert.equal((await post(adminAgent, `${path}/accept`).send(acceptance)).status, 409);

  const shortQuestion = exam.questions.find((q) => q.type === "short_answer");
  assert(shortQuestion);
  const manualReport = await post(guestAgent, "/api/reports").send({
    exam_id: correctionExam.id,
    reason: "wrong_answer",
    details: { client_id: shortQuestion.client_id },
  });
  assert.equal(manualReport.status, 201);
  const editPath = `/api/admin/reports/${manualReport.body.id}/question`;
  const manualReview = await adminAgent.get(editPath);
  assert.equal(manualReview.status, 200);
  assert.equal(manualReview.body.suggested_answer, null);
  const manualEdit = {
    target: manualReview.body.target,
    changes: {
      answer: { ...shortQuestion.answer, accepted: ["6"] },
      explanation: [{ type: "math", value: "|A\\cup B|=6" }],
    },
  };
  assert.equal((await put(guestAgent, editPath).send(manualEdit)).status, 401);
  const manuallySaved = await put(adminAgent, editPath).send(manualEdit);
  assert.equal(manuallySaved.status, 200, JSON.stringify(manuallySaved.body));
  assert.equal(manuallySaved.body.target.version, manualReview.body.target.version + 1);
  assert.equal((await put(adminAgent, editPath).send(manualEdit)).status, 409);
  const manuallyReviewed = await adminAgent.get(editPath);
  assert.equal(manuallyReviewed.body.status, "open");
  assert.deepEqual(manuallyReviewed.body.question, { ...shortQuestion, ...manualEdit.changes });
  const manuallyRevisedExam = (await db.query("SELECT content FROM exams WHERE id=$1", [correctionExam.id])).rows[0].content;
  assert.deepEqual(manuallyRevisedExam.questions.find((q) => q.client_id === shortQuestion.client_id), manuallyReviewed.body.question);

  const legacyQuestion = await post(guestAgent, "/api/reports").send({
    exam_id: correctionExam.id,
    question_content: question.prompt.map((b) => b.value || "").join(" ").trim(),
    suggested_answer: "B",
  });
  await db.query("UPDATE reports SET details=$1 WHERE id=$2", [
    JSON.stringify({ question_content: question.prompt.map((b) => b.value || "").join(" ").trim() }),
    legacyQuestion.body.id,
  ]);
  const legacyReview = await adminAgent.get(`/api/admin/reports/${legacyQuestion.body.id}/question`);
  assert.equal(legacyReview.status, 200);
  assert.equal(legacyReview.body.question.client_id, question.client_id);
  assert.equal(legacyReview.body.suggested_explanation, "");
  assert.equal(legacyReview.body.option_order, undefined);

  const draft = await put(adminAgent, `/api/admin/questions/${after.body.target.id}`).send({
    status: "draft",
    content: { ...after.body.question, prompt: [{ type: "text", value: "Câu hỏi bản nháp" }] },
  });
  assert.equal(draft.status, 200);
  const legacyPath = `/api/admin/reports/${legacyQuestion.body.id}`;
  const examReview = await adminAgent.get(`${legacyPath}/question`);
  assert.equal(examReview.body.target.id, correctionExam.id);
  assert.deepEqual(examReview.body.question.prompt, question.prompt);
  const options = question.options.map((option) => option.id === corrected.id
    ? { ...option, content: [{ type: "text", value: "Phương án đã sửa" }] }
    : option);
  const editedCopy = await put(adminAgent, `${legacyPath}/question`).send({
    target: examReview.body.target,
    changes: { options },
  });
  assert.equal(editedCopy.status, 200, JSON.stringify(editedCopy.body));
  assert.equal((await post(adminAgent, `${legacyPath}/accept`).send({
    target: editedCopy.body.target,
    correct_option_ids: question.answer.correct_option_ids,
  })).status, 200);
  const revisedExam = (await db.query("SELECT content FROM exams WHERE id=$1", [correctionExam.id])).rows[0].content;
  const bankDraft = (await db.query("SELECT content FROM questions WHERE id=$1", [after.body.target.id])).rows[0].content;
  assert.deepEqual(revisedExam.questions[position].prompt, question.prompt);
  assert.deepEqual(revisedExam.questions[position].options, options);
  assert.deepEqual(bankDraft.options, question.options);
  assert.equal(bankDraft.prompt[0].value, "Câu hỏi bản nháp");
});

test("full edits preserve the bank row, linked exam IDs, legacy reports and existing attempts", async (t) => {
  const { db, adminAgent: admin, guestAgent: guest, post, put, exam, links, report } = await setup(t);
  const [source, other] = (await guest.get("/api/exams")).body.items;
  const [{ question_id }] = await links(source.id);
  const original = (await exam(source.id)).questions[0];
  await post(admin, `/api/admin/exams/${other.id}/questions`).send({ question_id }).expect(201);
  const linked = (await exam(other.id)).questions.at(-1);
  const before = await links(other.id);
  const rows = async () => (await db.query("SELECT id FROM questions ORDER BY id")).rows;
  const bankIds = await rows();
  const { body: attempt } = await post(guest, "/api/attempts").send({ exam_id: other.id, mode: "practice" }).expect(201);
  const path = await report({
    exam_id: other.id,
    question_content: original.prompt.map((b) => b.value || "").join(" ").trim(),
    reason: "content_error",
    details: { error_detail: "Thiếu dữ kiện ở đề bài." },
  });
  const { body: review } = await admin.get(path).expect(200);
  assert.equal(review.target.id, question_id);
  assert.equal(review.suggested_explanation, "");
  const question = {
    client_id: "must_not_replace_original",
    type: "essay",
    prompt: [{ type: "text", value: "Hãy giải thích kết quả." }],
    explanation: [{ type: "math", value: "x=1" }],
    rubric: "Lập luận đầy đủ.",
    points: 4,
    tags: ["Lập luận"],
    difficulty: "hard",
  };
  const { target } = review;
  await put(guest, path).send({ target, question }).expect(401);
  await put(admin, path).send({ target, question, changes: {} }).expect(400);
  await put(admin, path).send({ target, question: { ...question, points: -1 } }).expect(400);
  await put(admin, path).send({
    target,
    question: { ...question, prompt: [{ type: "image", asset_id: question_id, alt: "Thiếu ảnh" }] },
  }).expect(400);
  const { body: saved } = await put(admin, path).send({ target, question }).expect(200);
  await put(admin, path).send({ target, question }).expect(409);
  const expected = { ...question, client_id: original.client_id };
  assert.deepEqual(saved.question, expected);
  assert.deepEqual(saved.target, (await admin.get(path).expect(200)).body.target);
  assert.deepEqual((await exam(source.id)).questions[0], expected);
  assert.deepEqual((await exam(other.id)).questions.at(-1), { ...question, client_id: linked.client_id });
  assert.deepEqual(await links(other.id), before);
  assert.deepEqual(await rows(), bankIds);
  assert.deepEqual((await guest.get(`/api/attempts/${attempt.id}`)).body.snapshot, attempt.snapshot);
});

test("duplicate reports remove exactly one exam occurrence and shift only later links", async (t) => {
  const { db, adminAgent: admin, guestAgent: guest, post, put, del, exam, links, report } = await setup(t);
  const [first, , last] = sampleExam.questions;
  const duplicate = { ...first, client_id: "duplicate" };
  const { body: { id } } = await post(admin, "/api/admin/exams").send({
    content: { ...sampleExam, questions: [first, duplicate, last] },
    status: "published",
  }).expect(201);
  const [start, { question_id }, end] = await links(id);
  const other = (await guest.get("/api/exams")).body.items.find((item) => item.id !== id);
  await post(admin, `/api/admin/exams/${other.id}/questions`).send({ question_id }).expect(201);
  const shared = await exam(other.id);
  const { body: attempt } = await post(guest, "/api/attempts").send({ exam_id: id, mode: "practice" }).expect(201);
  const details = { client_id: duplicate.client_id, error_detail: "Trùng với câu đầu.", wrong_option_ids: ["a", "b"] };
  const payload = { exam_id: id, question_id, reason: "duplicate_question", details };
  for (const invalid of [{ error_detail: "x".repeat(3001) }, { wrong_option_ids: [1] }])
    await post(guest, "/api/reports").send({ ...payload, details: invalid }).expect(400);
  const path = await report(payload);
  const item = (await admin.get("/api/admin/reports")).body.items[0];
  assert.equal(item.reason, "duplicate_question");
  assert.equal(item.details.error_detail, details.error_detail);
  assert.deepEqual(item.details.wrong_option_ids, details.wrong_option_ids);
  assert.equal(item.details.suggested_explanation, "");
  const { body: { target, can_delete } } = await admin.get(path).expect(200);
  assert.equal(can_delete, true);
  await post(admin, `/api/admin/reports/${item.id}/accept`).send({ target }).expect(400);
  await del(guest, path).send({ target }).expect(401);
  await del(admin, path).send({ target: { id: target.id, version: target.version } }).expect(409);
  const ambiguous = await report({ exam_id: id, question_content: first.prompt[0].value });
  await admin.get(ambiguous).expect(404);
  await del(admin, ambiguous).send({ target }).expect(404);
  const mismatched = await report({ ...payload, details: { client_id: first.client_id } });
  await admin.get(mismatched).expect(404);
  await del(admin, mismatched).send({ target }).expect(404);
  const standalone = await report({ question_id });
  const bank = (await admin.get(standalone).expect(200)).body;
  assert.equal(bank.can_delete, false);
  await del(admin, standalone).send({ target: bank.target }).expect(409);

  // Editing another question changes only the exam version of the duplicate target.
  const lastPath = await report({ exam_id: id, details: { client_id: last.client_id } });
  const { body: review } = await admin.get(lastPath).expect(200);
  const revised = { ...last, points: 5 };
  await put(admin, lastPath).send({ target: review.target, question: revised }).expect(200);
  await del(admin, path).send({ target }).expect(409);
  const refreshed = (await admin.get(path)).body.target;
  assert.equal(refreshed.version, target.version);
  assert.equal(refreshed.exam_version, target.exam_version + 1);
  const { body: deleted } = await del(admin, path).send({ target: refreshed }).expect(200);
  assert.equal(deleted.status, "resolved");
  await admin.get(path).expect(404);
  await del(admin, path).send({ target: refreshed }).expect(404);
  await put(admin, path).send({ target: bank.target, changes: { explanation: [] } }).expect(404);
  assert.deepEqual((await admin.get(standalone).expect(200)).body.question, duplicate);
  assert.deepEqual((await exam(id)).questions, [first, revised]);
  assert.deepEqual(await links(id), [start, { ...end, position: 1 }]);
  assert.deepEqual(await exam(other.id), shared);
  assert.deepEqual((await db.query("SELECT content FROM questions WHERE id=$1", [question_id])).rows[0].content, duplicate);
  assert.equal((await db.query("SELECT status FROM reports WHERE id=$1", [item.id])).rows[0].status, "resolved");
  assert.equal((await db.query("SELECT action FROM audit_logs WHERE target_id=$1", [item.id])).rows[0].action, "delete");
  assert.deepEqual((await guest.get(`/api/attempts/${attempt.id}`)).body.snapshot, attempt.snapshot);
  assert.equal((await admin.get(lastPath)).body.target.id, end.question_id);
});

test("personal exam edits grant image access to its owner and never remove the final question", async (t) => {
  const { app, adminAgent: admin, guestAgent: guest, post, put, del, exam, report } = await setup(t);
  const { body: { id } } = await post(guest, "/api/personal-exams/generate").send({
    subject: sampleExam.subject, question_count: 2,
  }).expect(201);
  const [first, second] = (await exam(id)).questions;
  const path = await report({ exam_id: id, details: { client_id: first.client_id } });
  const { body: review } = await admin.get(path).expect(200);
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64");
  const { body: image } = await post(admin, "/api/uploads").attach("image", png, "example.png").expect(201);
  const question = { ...first, prompt: [{ type: "image", asset_id: image.asset_id, alt: "Hình minh họa" }] };
  const { body: saved } = await put(admin, path).send({ target: review.target, question }).expect(200);
  assert.deepEqual((await exam(id)).questions, [question, second]);
  await guest.get(image.url).expect(200);
  await request(app).get(image.url).expect(404);
  await del(admin, path).send({ target: review.target }).expect(409);
  await del(admin, path).send({ target: saved.target }).expect(200);
  const last = await report({ exam_id: id, details: { client_id: second.client_id } });
  const { body: final } = await admin.get(last).expect(200);
  assert.equal(final.can_delete, false);
  await put(admin, last).send({ target: final.target, question: { ...second, points: 0 } }).expect(400);
  await del(admin, last).send({ target: final.target }).expect(409);
  assert.deepEqual((await exam(id)).questions, [second]);
});
