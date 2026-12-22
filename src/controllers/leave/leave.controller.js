
const db = require("../../../../shared/db/mysql");
const logger = require("../../../../shared/utils/logger");
const {
  sendSuccess,
  sendError,
} = require("../../../../shared/utils/response");

const success = (res, message, data = {}) =>
  sendSuccess(res, data, message);

const failure = (res, statusCode, message) =>
  sendError(res, message, statusCode);

const LEAVE_LIMIT_DAYS = 15;
const MAX_DAYS_PER_REQUEST = 30;

const LEAVE_STATUSES = [
  "Pending",
  "Approved",
  "Rejected",
  "Cancelled",
];

const LEAVE_COLUMNS = `
  id,
  student_id,
  DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
  DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
  total_days,
  reason,
  status,
  remarks,
  reviewed_by,
  reviewed_at,
  created_at
`;

const getStudentId = (req) => req.user?.user_id || null;

// Validate date in YYYY-MM-DD format
const parseDate = (value) => {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return null;
  }

  const [year, month, day] = value.split("-").map(Number);

  const date = new Date(Date.UTC(year, month - 1, day));

  const isReal =
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;

  return isReal ? date : null;
};

// Calculate inclusive leave days
const daysBetween = (start, end) =>
  Math.round((end - start) / 86400000) + 1;

// Build leave progress timeline
const buildTimeline = (status) => {
  const submitted = {
    label: "Application submitted",
    state: "done",
  };

  if (status === "Pending") {
    return [
      submitted,
      {
        label: "Class teacher review",
        state: "active",
      },
      {
        label: "Final decision",
        state: "todo",
      },
    ];
  }

  if (status === "Approved") {
    return [
      submitted,
      {
        label: "Class teacher review",
        state: "done",
      },
      {
        label: "Leave approved",
        state: "done",
      },
    ];
  }

  if (status === "Rejected") {
    return [
      submitted,
      {
        label: "Class teacher review",
        state: "done",
      },
      {
        label: "Leave rejected",
        state: "bad",
      },
    ];
  }

  return [
    submitted,
    {
      label: "Cancelled by you",
      state: "bad",
    },
  ];
};

// Format database row for frontend
const formatLeave = (row, withTimeline = false) => {
  const leave = {
    id: row.id,
    code: "LV" + String(row.id).padStart(5, "0"),
    startDate: row.start_date,
    endDate: row.end_date,
    totalDays: row.total_days,
    reason: row.reason,
    status: row.status,
    remarks: row.remarks,
    reviewedAt: row.reviewed_at
      ? new Date(row.reviewed_at).toISOString()
      : null,
    createdAt: row.created_at
      ? new Date(row.created_at).toISOString()
      : null,
  };

  if (withTimeline) {
    leave.timeline = buildTimeline(row.status);
  }

  return leave;
};

// Get used leave days for a particular year
const getUsedDays = async (studentId, year) => {
  const [rows] = await db.query(
    `SELECT COALESCE(SUM(total_days), 0) AS used
     FROM student_leave_requests
     WHERE student_id = ?
       AND YEAR(start_date) = ?
       AND status IN ('Pending', 'Approved')`,
    [studentId, year]
  );

  return Number(rows[0].used);
};

// Validate leave ID
const parseLeaveId = (req) => {
  const id = Number(req.params.id);

  return Number.isInteger(id) && id > 0 ? id : null;
};

// =====================================================
// CREATE LEAVE APPLICATION
// POST /leave
// =====================================================
const createLeave = async (req, res) => {
  const studentId = getStudentId(req);

  if (!studentId) {
    return failure(res, 401, "Unauthorized access");
  }

  const { startDate, endDate } = req.body || {};

  const reason =
    typeof req.body?.reason === "string"
      ? req.body.reason.trim()
      : "";

  const start = parseDate(startDate);
  const end = parseDate(endDate);

  if (!start || !end) {
    return failure(
      res,
      422,
      "Start and end dates must be valid (YYYY-MM-DD)"
    );
  }

  if (end < start) {
    return failure(
      res,
      422,
      "End date cannot be earlier than start date"
    );
  }

  const totalDays = daysBetween(start, end);

  if (totalDays > MAX_DAYS_PER_REQUEST) {
    return failure(
      res,
      422,
      `A single request cannot be longer than ${MAX_DAYS_PER_REQUEST} days`
    );
  }

  if (reason.length < 5 || reason.length > 500) {
    return failure(
      res,
      422,
      "Reason must be between 5 and 500 characters"
    );
  }

  try {
    // 1. Check annual leave balance
    const year = Number(startDate.slice(0, 4));

    const used = await getUsedDays(studentId, year);
    const remaining = LEAVE_LIMIT_DAYS - used;

    if (totalDays > remaining) {
      return failure(
        res,
        422,
        remaining > 0
          ? `You can take only ${remaining} more day(s) of leave in ${year}`
          : `You have used all ${LEAVE_LIMIT_DAYS} leave days for ${year}`
      );
    }

    // 2. Check overlapping leave applications
    const [overlap] = await db.query(
      `SELECT id
       FROM student_leave_requests
       WHERE student_id = ?
         AND status IN ('Pending', 'Approved')
         AND start_date <= ?
         AND end_date >= ?
       LIMIT 1`,
      [studentId, endDate, startDate]
    );

    if (overlap.length > 0) {
      return failure(
        res,
        409,
        "You already have a pending or approved leave on these dates"
      );
    }

    // 3. Insert leave application
    const [result] = await db.query(
      `INSERT INTO student_leave_requests
        (student_id, start_date, end_date, total_days, reason)
       VALUES (?, ?, ?, ?, ?)`,
      [studentId, startDate, endDate, totalDays, reason]
    );

    // 4. Fetch inserted record
    const [rows] = await db.query(
      `SELECT ${LEAVE_COLUMNS}
       FROM student_leave_requests
       WHERE id = ?`,
      [result.insertId]
    );

    return success(
      res,
      "Leave application submitted successfully",
      {
        leave: formatLeave(rows[0], true),
      }
    );
  } catch (error) {
    logger.error("Create leave error:", error);
    return failure(res, 500, "Failed to submit leave application");
  }
};

// =====================================================
// GET LEAVE BALANCE
// GET /leave/balance?year=2026
// =====================================================
const getLeaveBalance = async (req, res) => {
  const studentId = getStudentId(req);

  if (!studentId) {
    return failure(res, 401, "Unauthorized access");
  }

  const year = req.query.year
    ? Number(req.query.year)
    : new Date().getFullYear();

  if (!Number.isInteger(year) || year < 1900 || year > 9999) {
    return failure(res, 422, "Invalid year");
  }

  try {
    const used = await getUsedDays(studentId, year);

    return success(res, "Leave balance fetched successfully", {
      year,
      limit: LEAVE_LIMIT_DAYS,
      used,
      remaining: Math.max(LEAVE_LIMIT_DAYS - used, 0),
    });
  } catch (error) {
    logger.error("Get leave balance error:", error);
    return failure(res, 500, "Failed to fetch leave balance");
  }
};

// =====================================================
// GET ALL STUDENT LEAVES
// GET /leave?status=Pending
// =====================================================
const getStudentLeaves = async (req, res) => {
  const studentId = getStudentId(req);

  if (!studentId) {
    return failure(res, 401, "Unauthorized access");
  }

  const { status } = req.query;

  if (
    status !== undefined &&
    !LEAVE_STATUSES.includes(status)
  ) {
    return failure(
      res,
      422,
      `Status must be one of: ${LEAVE_STATUSES.join(", ")}`
    );
  }

  try {
    const params = [studentId];

    let where = "student_id = ?";

    if (status) {
      where += " AND status = ?";
      params.push(status);
    }

    const [rows] = await db.query(
      `SELECT ${LEAVE_COLUMNS}
       FROM student_leave_requests
       WHERE ${where}
       ORDER BY created_at DESC, id DESC`,
      params
    );

    return success(res, "Leave applications fetched successfully", {
      leaves: rows.map((row) => formatLeave(row)),
    });
  } catch (error) {
    logger.error("Get student leaves error:", error);
    return failure(res, 500, "Failed to fetch leave applications");
  }
};

// =====================================================
// GET SINGLE LEAVE
// GET /leave/:id
// =====================================================
const getStudentLeaveById = async (req, res) => {
  const studentId = getStudentId(req);
  const id = parseLeaveId(req);

  if (!studentId) {
    return failure(res, 401, "Unauthorized access");
  }

  if (!id) {
    return failure(res, 422, "Invalid leave id");
  }

  try {
    const [rows] = await db.query(
      `SELECT ${LEAVE_COLUMNS}
       FROM student_leave_requests
       WHERE id = ? AND student_id = ?`,
      [id, studentId]
    );

    if (rows.length === 0) {
      return failure(res, 404, "Leave request not found");
    }

    return success(
      res,
      "Leave details fetched successfully",
      {
        leave: formatLeave(rows[0], true),
      }
    );
  } catch (error) {
    logger.error("Get student leave details error:", error);
    return failure(res, 500, "Failed to fetch leave details");
  }
};

// =====================================================
// CANCEL LEAVE
// PATCH /leave/:id/cancel
// =====================================================
const cancelLeave = async (req, res) => {
  const studentId = getStudentId(req);
  const id = parseLeaveId(req);

  if (!studentId) {
    return failure(res, 401, "Unauthorized access");
  }

  if (!id) {
    return failure(res, 422, "Invalid leave id");
  }

  try {
    const [result] = await db.query(
      `UPDATE student_leave_requests
       SET status = 'Cancelled'
       WHERE id = ?
         AND student_id = ?
         AND status = 'Pending'`,
      [id, studentId]
    );

    if (result.affectedRows === 0) {
      const [existing] = await db.query(
        `SELECT status
         FROM student_leave_requests
         WHERE id = ? AND student_id = ?`,
        [id, studentId]
      );

      if (existing.length === 0) {
        return failure(res, 404, "Leave request not found");
      }

      return failure(
        res,
        403,
        `Only pending requests can be cancelled. This one is ${existing[0].status}`
      );
    }

    const [rows] = await db.query(
      `SELECT ${LEAVE_COLUMNS}
       FROM student_leave_requests
       WHERE id = ?`,
      [id]
    );

    return success(res, "Leave request cancelled successfully", {
      leave: formatLeave(rows[0], true),
    });
  } catch (error) {
    logger.error("Cancel leave error:", error);
    return failure(res, 500, "Failed to cancel leave request");
  }
};

module.exports = {
  createLeave,
  getLeaveBalance,
  getStudentLeaves,
  getStudentLeaveById,
  cancelLeave,
};
