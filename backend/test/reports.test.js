import test from "node:test";
import assert from "node:assert/strict";
import request from "supertest";
import { createMemoryDatabase } from "../dev/memory-db.js";
import { createApp } from "../src/app.js";
import { migrate } from "../src/db.js";
import { sampleExam, seed } from "../src/seed.js";

test("reports: per-question reporting, suggested answers, reason options, and admin resolution", async () => {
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
  const adminAgent = request.agent(app);
  const guestAgent = request.agent(app);

  const post = (agent, url) =>
    agent.post(url).set("Origin", config.frontendOrigin);
  const put = (agent, url) =>
    agent.put(url).set("Origin", config.frontendOrigin);

  // 1. Admin logs in
  const loginRes = await post(adminAgent, "/api/auth/login").send({
    email: config.adminEmail,
    password: config.adminPassword,
  });
  assert.equal(loginRes.status, 200);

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
