import { randomBytes, randomUUID } from "node:crypto";
import { Router } from "express";
import multer from "multer";
import { PDFDocument } from "pdf-lib";
import { z } from "zod";
import { transaction } from "./db.js";
import { gradeQuestion, validResponse } from "./domain.js";
import { canGrade, processJob } from "./practice-ai.js";

const error = (status, message) =>
  Object.assign(new Error(message), { status });
const missing = () =>
  error(404, "Không tìm thấy hoặc liên kết đã hết hiệu lực.");
const text = (max) => z.string().trim().max(max);
const points = z.number().positive().max(100).multipleOf(0.01);
const question = z.strictObject({
  type: z.enum([
    "single_choice",
    "multiple_choice",
    "true_false",
    "short_answer",
    "essay",
  ]),
  points,
  answer: text(2000),
  prompt: text(5000),
  criteria: z.array(z.strictObject({ label: text(500), points })).max(12),
  partial: z.boolean(),
  tolerance: z.number().min(0).max(1000).nullable(),
});
const form = z.strictObject({
  title: text(200).min(1),
  instructions: text(5000),
  minutes: z.number().int().min(1).max(300).nullable(),
  deadline: z.iso.datetime().nullable(),
  requireCode: z.boolean(),
  reveal: z.enum(["after", "deadline", "never"]),
  ai: z.boolean(),
  questions: z.array(question).max(200),
  version: z.number().int().nonnegative(),
});
const upload = multer({
  limits: {
    fileSize: 10 * 1024 * 1024,
    fields: 1,
    fieldSize: 2 * 1024 * 1024,
    files: 2,
  },
}).fields([
  { name: "paper", maxCount: 1 },
  { name: "key", maxCount: 1 },
]);

async function pdf(file) {
  if (!file) return null;
  const invalid = error(
    400,
    "Hãy chọn PDF hợp lệ, không đặt mật khẩu, tối đa 10 MB.",
  );
  if (file.buffer.subarray(0, 5).toString() !== "%PDF-") throw invalid;
  try {
    const document = await PDFDocument.load(file.buffer, {
      updateMetadata: false,
    });
    if (!document.getPageCount()) throw invalid;
  } catch {
    throw invalid;
  }
  return file.buffer.toString("base64");
}

// Translate the numbered answer sheet to the existing scoring format.
function scoringQuestion(q, index) {
  const base = { client_id: String(index + 1), type: q.type, points: q.points };
  if (q.type === "essay") return base;
  if (q.type === "short_answer") {
    return {
      ...base,
      answer: {
        accepted: q.answer.split("|").map((v) => v.trim()),
        numeric_tolerance: q.tolerance ?? undefined,
      },
    };
  }
  if (q.type === "true_false") {
    return {
      ...base,
      statements: [...q.answer.toUpperCase()].map((v, i) => ({
        id: String(i + 1),
        answer: v === "Đ",
      })),
    };
  }
  return {
    ...base,
    options: [..."ABCD"].map((id) => ({ id })),
    answer: {
      correct_option_ids: [...q.answer.toUpperCase()],
      partial_credit: q.partial && q.type === "multiple_choice",
    },
  };
}

function validateOpening(content, config) {
  if (!content.paperName || !content.questions.length)
    throw error(400, "Cần tải đề PDF và thêm câu hỏi.");
  if (content.deadline && Date.parse(content.deadline) <= Date.now())
    throw error(400, "Hạn nộp phải ở tương lai.");
  if (content.reveal === "deadline" && !content.deadline)
    throw error(400, "Hãy đặt hạn nộp để công bố đáp án.");
  if (content.ai && !canGrade(config))
    throw error(400, "Chấm Gemini chưa được bật trên máy chủ.");
  const invalid = [];
  content.questions.forEach((q, index) => {
    const answer = q.answer.toUpperCase();
    const valid = {
      single_choice: /^[A-D]$/.test(answer),
      multiple_choice:
        /^[A-D]{1,4}$/.test(answer) && new Set(answer).size === answer.length,
      true_false: /^[ĐS]{1,20}$/.test(answer),
      short_answer: q.answer
        .split("|")
        .every(
          (v) =>
            v.trim() &&
            (q.tolerance === null ||
              Number.isFinite(Number(v.replace(",", ".")))),
        ),
      essay:
        q.prompt &&
        q.criteria.length &&
        q.criteria.every((c) => c.label) &&
        q.criteria.reduce((sum, c) => sum + Math.round(c.points * 100), 0) ===
          Math.round(q.points * 100),
    };
    if (!valid[q.type]) invalid.push(index + 1);
  });
  if (invalid.length)
    throw error(
      400,
      "Kiểm tra đáp án, nội dung và tiêu chí ở câu " + invalid.join(", ") + ".",
    );
}

function visible(content) {
  const {
    title,
    instructions,
    minutes,
    deadline,
    requireCode,
    reveal,
    questions,
  } = content;
  return {
    title,
    instructions,
    minutes,
    deadline,
    requireCode,
    reveal,
    questions: questions.map((q) => ({
      type: q.type,
      points: q.points,
      count: q.type === "true_false" ? q.answer.length : undefined,
    })),
  };
}
async function storeFile(client, data, previous) {
  if (!data) return previous || null;
  const id = randomUUID();
  await client.query("INSERT INTO practice_files (id,data) VALUES ($1,$2)", [
    id,
    data,
  ]);
  return id;
}
async function sendPdf(db, res, id) {
  if (!id) throw missing();
  const { data } = (
    await db.query("SELECT data FROM practice_files WHERE id=$1", [id])
  ).rows[0];
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": "attachment; filename=practice.pdf",
    "Content-Security-Policy": "sandbox; default-src 'none'",
  });
  res.send(Buffer.from(data, "base64"));
}
function score(content, grades) {
  if (grades.some((g) => g.awarded === null)) return null;
  const total = content.questions.reduce((sum, q) => sum + q.points, 0);
  return (
    Math.round((grades.reduce((sum, g) => sum + g.awarded, 0) * 1000) / total) /
    100
  );
}
async function getAttempt(client, id, sessionId, lock = false) {
  const row = (
    await client.query(
      "SELECT * FROM practice_attempts WHERE id=$1" +
        (lock ? " FOR UPDATE" : ""),
      [z.uuid().parse(id)],
    )
  ).rows[0];
  if (!row || (sessionId && row.session_id !== sessionId)) throw missing();
  row.content = (
    await client.query(
      "SELECT content FROM practice_versions WHERE exam_id=$1 AND version=$2",
      [row.exam_id, row.version],
    )
  ).rows[0].content;
  return row;
}
async function submit(client, row, config, responses, now) {
  const grades = row.content.questions.map((q, index) => {
    const result = gradeQuestion(
      scoringQuestion(q, index),
      responses[index + 1],
    );
    if (result.status === "pending")
      return {
        awarded: null,
        status: row.content.ai && canGrade(config) ? "queued" : "review",
      };
    return result;
  });
  const submitted =
    row.expires_at && row.expires_at < now ? row.expires_at : now;
  await client.query(
    "UPDATE practice_attempts SET responses=$1, grades=$2, score=$3, submitted_at=$4, revision=revision+1 WHERE id=$5",
    [
      JSON.stringify(responses),
      JSON.stringify(grades),
      score(row.content, grades),
      submitted,
      row.id,
    ],
  );
  for (const [index, g] of grades.entries()) {
    if (g.status === "queued")
      await client.query(
        "INSERT INTO practice_jobs (attempt_id,question_id) VALUES ($1,$2)",
        [row.id, String(index + 1)],
      );
  }
}
async function saveGrade(client, row, index, grade, actor) {
  const history = [
    ...row.history,
    {
      question: index + 1,
      previous: row.grades[index],
      grade,
      actor,
      at: new Date(),
    },
  ];
  row.grades[index] = grade;
  await client.query(
    "UPDATE practice_attempts SET grades=$1,score=$2,history=$3 WHERE id=$4",
    [
      JSON.stringify(row.grades),
      score(row.content, row.grades),
      JSON.stringify(history),
      row.id,
    ],
  );
  await client.query(
    "DELETE FROM practice_jobs WHERE attempt_id=$1 AND question_id=$2",
    [row.id, String(index + 1)],
  );
}
function learnerView(row) {
  const {
    id,
    learner,
    started_at,
    expires_at,
    submitted_at,
    responses,
    revision,
    grades,
    content,
  } = row;
  const reveal =
    submitted_at &&
    row.score !== null &&
    (content.reveal === "after" ||
      (content.reveal === "deadline" &&
        Date.parse(content.deadline) <= Date.now()));
  return {
    id,
    learner,
    started_at,
    expires_at,
    submitted_at,
    responses,
    revision,
    grades,
    score: row.score,
    content: visible(content),
    serverTime: submitted_at ? undefined : Date.now(),
    answers: reveal ? content.questions.map((q) => q.answer) : undefined,
  };
}

export function mountPractice(app, db, config, limiter) {
  const router = Router();
  app.use("/api/practice", router);
  const owner = Router();
  router.use("/manage", owner);
  owner.use((req, res, next) => {
    if (!req.user) throw error(401, "Vui lòng đăng nhập.");
    if (!["organizer", "admin"].includes(req.user.role))
      throw error(403, "Cần quyền người tổ chức.");
    next();
  });
  async function owned(client, req, lock = false) {
    const row = (
      await client.query(
        "SELECT * FROM practice_exams WHERE id=$1 AND owner_id=$2" +
          (lock ? " FOR UPDATE" : ""),
        [z.uuid().parse(req.params.id), req.user.id],
      )
    ).rows[0];
    if (!row) throw missing();
    return row;
  }
  async function current(client, exam) {
    const version = (
      await client.query(
        "SELECT content FROM practice_versions WHERE exam_id=$1 AND version=$2",
        [exam.id, exam.version],
      )
    ).rows[0];
    return {
      id: exam.id,
      version: exam.version,
      code: exam.share_code,
      content: version.content,
      aiAvailable: canGrade(config),
    };
  }
  owner.get("/", async (req, res) => {
    const items = (
      await db.query(
        "SELECT e.id,e.version,e.share_code,v.content FROM practice_exams e JOIN practice_versions v ON v.exam_id=e.id AND v.version=e.version WHERE e.owner_id=$1 ORDER BY e.updated_at DESC",
        [req.user.id],
      )
    ).rows;
    res.json({
      items: items.map((e) => ({
        id: e.id,
        open: !!e.share_code,
        title: e.content.title,
        deadline: e.content.deadline,
        count: e.content.questions.length,
      })),
      aiAvailable: canGrade(config),
    });
  });
  owner.get("/:id", async (req, res) =>
    res.json(await current(db, await owned(db, req))),
  );
  owner.get("/:id/file/:kind", async (req, res) => {
    const exam = await owned(db, req);
    const column = req.params.kind === "paper" ? "paper" : "key_file";
    const version = req.query.version
      ? z.coerce.number().int().positive().parse(req.query.version)
      : exam.version;
    const row = (
      await db.query(
        "SELECT " +
          column +
          " FROM practice_versions WHERE exam_id=$1 AND version=$2",
        [exam.id, version],
      )
    ).rows[0];
    await sendPdf(db, res, row?.[column]);
  });
  owner.post(
    "/:id",
    limiter(60),
    (req, res, next) =>
      upload(req, res, (err) =>
        next(
          err
            ? error(
                400,
                "Mỗi tệp PDF tối đa 10 MB. Kiểm tra lại tệp và phiếu trả lời.",
              )
            : undefined,
        ),
      ),
    async (req, res) => {
      let input;
      try {
        input = JSON.parse(req.body.data);
      } catch {
        throw error(400, "Phiếu trả lời chưa hợp lệ.");
      }
      const { version, ...data } = form.parse(input);
      const paper = await pdf(req.files.paper?.[0]);
      const key = await pdf(req.files.key?.[0]);
      const saved = await transaction(db, async (client) => {
        let exam;
        if (req.params.id === "new") {
          exam = { id: randomUUID(), version: 0 };
          await client.query(
            "INSERT INTO practice_exams (id,owner_id,version) VALUES ($1,$2,0)",
            [exam.id, req.user.id],
          );
        } else {
          exam = await owned(client, req, true);
          if (exam.share_code) throw error(409, "Đóng đề trước khi sửa.");
        }
        if (version !== exam.version)
          throw error(409, "Đề đã thay đổi. Hãy tải lại trang.");
        const old = version
          ? (
              await client.query(
                "SELECT content,paper,key_file FROM practice_versions WHERE exam_id=$1 AND version=$2",
                [exam.id, version],
              )
            ).rows[0]
          : null;
        const content = {
          ...data,
          paperName:
            req.files.paper?.[0].originalname || old?.content.paperName || "",
          keyName:
            req.files.key?.[0].originalname || old?.content.keyName || "",
        };
        if (key && paper && key === paper)
          throw error(400, "Tệp đề và đáp án phải khác nhau.");
        if ((key && !paper && old?.paper) || (paper && !key && old?.key_file)) {
          const previous = (
            await client.query("SELECT data FROM practice_files WHERE id=$1", [
              key ? old.paper : old.key_file,
            ])
          ).rows[0];
          if (previous.data === (key || paper))
            throw error(400, "Tệp đề và đáp án phải khác nhau.");
        }
        const paperId = await storeFile(client, paper, old?.paper);
        const keyId = await storeFile(client, key, old?.key_file);
        const next = version + 1;
        await client.query(
          "INSERT INTO practice_versions (exam_id,version,content,paper,key_file) VALUES ($1,$2,$3,$4,$5)",
          [exam.id, next, JSON.stringify(content), paperId, keyId],
        );
        await client.query(
          "UPDATE practice_exams SET version=$1,updated_at=$2 WHERE id=$3",
          [next, new Date(), exam.id],
        );
        return {
          id: exam.id,
          version: next,
          content,
          code: null,
          aiAvailable: canGrade(config),
        };
      });
      res.json(saved);
    },
  );
  owner.post("/:id/share", async (req, res) => {
    const { action, version } = z
      .strictObject({
        action: z.enum(["open", "close", "rotate"]),
        version: z.number().int(),
      })
      .parse(req.body);
    res.json(
      await transaction(db, async (client) => {
        const exam = await owned(client, req, true);
        if (exam.version !== version)
          throw error(409, "Đề đã thay đổi. Hãy tải lại trang.");
        const result = await current(client, exam);
        if (action !== "close") validateOpening(result.content, config);
        if (action === "rotate" && !exam.share_code)
          throw error(409, "Đề đang đóng.");
        result.code =
          action === "close"
            ? null
            : action === "open" && exam.share_code
              ? exam.share_code
              : randomBytes(32).toString("hex");
        await client.query(
          "UPDATE practice_exams SET share_code=$1,updated_at=$2 WHERE id=$3",
          [result.code, new Date(), exam.id],
        );
        return result;
      }),
    );
  });

  async function shared(client, code, lock = false) {
    if (!/^[a-f0-9]{64}$/.test(code)) throw missing();
    const exam = (
      await client.query(
        "SELECT * FROM practice_exams WHERE share_code=$1" +
          (lock ? " FOR UPDATE" : ""),
        [code],
      )
    ).rows[0];
    if (!exam) throw missing();
    const result = await current(client, exam);
    if (
      result.content.deadline &&
      Date.parse(result.content.deadline) <= Date.now()
    )
      throw missing();
    return result;
  }
  router.get("/join/:code", async (req, res) => {
    const exam = await shared(db, req.params.code);
    const attempts = (
      await db.query(
        "SELECT id,submitted_at,started_at FROM practice_attempts WHERE exam_id=$1 AND session_id=$2 ORDER BY started_at DESC",
        [exam.id, req.session.id],
      )
    ).rows;
    res.json({ content: visible(exam.content), attempts });
  });
  router.post("/join/:code", limiter(80), async (req, res) => {
    const { learner, code } = z
      .strictObject({ learner: text(100).min(1), code: text(60) })
      .parse(req.body);
    const id = await transaction(db, async (client) => {
      const exam = await shared(client, req.params.code, true);
      const { minutes, deadline, requireCode } = exam.content;
      if (requireCode && !code) throw error(400, "Cần nhập mã học viên.");
      const active = (
        await client.query(
          "SELECT id FROM practice_attempts WHERE exam_id=$1 AND session_id=$2 AND submitted_at IS NULL",
          [exam.id, req.session.id],
        )
      ).rows[0];
      if (active) return active.id;
      const now = new Date();
      const end = Math.min(
        minutes ? now.getTime() + minutes * 60000 : Infinity,
        deadline ? Date.parse(deadline) : Infinity,
      );
      const id = randomUUID();
      await client.query(
        "INSERT INTO practice_attempts (id,exam_id,version,session_id,learner,learner_code,started_at,expires_at,history,responses) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)",
        [
          id,
          exam.id,
          exam.version,
          req.session.id,
          learner,
          code,
          now,
          Number.isFinite(end) ? new Date(end) : null,
          "[]",
          "{}",
        ],
      );
      return id;
    });
    res.json({ id });
  });
  router.get("/recent", async (req, res) => {
    const items = (
      await db.query(
        "SELECT a.id,a.learner,a.started_at,a.submitted_at,a.score,v.content FROM practice_attempts a JOIN practice_versions v ON v.exam_id=a.exam_id AND v.version=a.version WHERE a.session_id=$1 ORDER BY a.started_at DESC LIMIT 30",
        [req.session.id],
      )
    ).rows;
    res.json({
      items: items.map(({ content, ...row }) => ({
        ...row,
        title: content.title,
      })),
    });
  });
  router.get("/attempts/:id/file", async (req, res) => {
    const row = await getAttempt(db, req.params.id, req.session.id);
    const file = (
      await db.query(
        "SELECT paper FROM practice_versions WHERE exam_id=$1 AND version=$2",
        [row.exam_id, row.version],
      )
    ).rows[0];
    await sendPdf(db, res, file.paper);
  });
  async function access(req, res) {
    const view = await transaction(db, async (client) => {
      const row = await getAttempt(client, req.params.id, req.session.id, true);
      const now = new Date();
      if (row.submitted_at) return learnerView(row);
      const expired = row.expires_at && row.expires_at <= now;
      if (expired) await submit(client, row, config, row.responses, now);
      else if (req.method === "GET") return learnerView(row);
      else {
        const { revision, responses, finish } = z
          .strictObject({
            revision: z.number().int(),
            responses: z.record(z.string(), z.unknown()),
            finish: z.boolean(),
          })
          .parse(req.body);
        if (revision !== row.revision)
          throw error(409, "Bài đã thay đổi ở tab khác. Tải lại để tiếp tục.");
        for (const [id, value] of Object.entries(responses)) {
          const index = Number(id) - 1;
          const q = row.content.questions[index];
          if (
            !q ||
            String(index + 1) !== id ||
            !validResponse(scoringQuestion(q, index), value)
          )
            throw error(400, "Câu trả lời không hợp lệ.");
          if (
            q.type === "true_false" &&
            (typeof value !== "object" ||
              Array.isArray(value) ||
              value === null)
          )
            throw error(400, "Câu trả lời đúng/sai không hợp lệ.");
        }
        if (finish) await submit(client, row, config, responses, now);
        else {
          await client.query(
            "UPDATE practice_attempts SET responses=$1,revision=revision+1 WHERE id=$2",
            [JSON.stringify(responses), row.id],
          );
          row.responses = responses;
          row.revision++;
          return learnerView(row);
        }
      }
      return learnerView(await getAttempt(client, row.id, req.session.id));
    });
    res.json(view);
  }
  router.get("/attempts/:id", access);
  router.put("/attempts/:id", access);

  owner.get("/:id/grades", async (req, res) => {
    const exam = await owned(db, req);
    const items = (
      await db.query(
        "SELECT id,learner,learner_code,started_at,submitted_at,score,grades,version FROM practice_attempts WHERE exam_id=$1 ORDER BY started_at DESC",
        [exam.id],
      )
    ).rows;
    res.json({ items, aiCalls: exam.ai_calls });
  });
  owner.get("/:id/grades/:attempt", async (req, res) => {
    const exam = await owned(db, req);
    const row = await getAttempt(db, req.params.attempt);
    if (row.exam_id !== exam.id) throw missing();
    res.json(row);
  });
  owner.put("/:id/grades/:attempt", async (req, res) => {
    const { index, awarded, reason, revision } = z
      .strictObject({
        index: z.number().int().nonnegative(),
        awarded: z.number().min(0).multipleOf(0.01),
        reason: text(1000).min(1),
        revision: z.number().int(),
      })
      .parse(req.body);
    const exam = await owned(db, req);
    await transaction(db, async (client) => {
      const row = await getAttempt(client, req.params.attempt, null, true);
      if (row.exam_id !== exam.id || !row.submitted_at) throw missing();
      if (row.history.length !== revision)
        throw error(409, "Điểm vừa thay đổi. Hãy tải lại trang.");
      if (!row.grades[index] || awarded > row.content.questions[index].points)
        throw error(400, "Điểm vượt giới hạn.");
      await saveGrade(
        client,
        row,
        index,
        { awarded, status: "manual", reason },
        req.user.email,
      );
    });
    res.json({ ok: true });
  });
}

export async function processPractice(db, config) {
  const expired = (
    await db.query(
      "SELECT id FROM practice_attempts WHERE submitted_at IS NULL AND expires_at<=$1 ORDER BY expires_at LIMIT 50",
      [new Date()],
    )
  ).rows;
  for (const { id } of expired) {
    await transaction(db, async (client) => {
      const row = await getAttempt(client, id, null, true);
      if (!row.submitted_at)
        await submit(client, row, config, row.responses, new Date());
    });
  }
  await processJob(db, config, getAttempt, saveGrade);
}
