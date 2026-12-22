const db = require("../../../../shared/db/mysql");
const logger = require("../../../../shared/utils/logger");
const { sendSuccess, sendError } = require("../../../../shared/utils/response");

// Feedback lives in the same table as complaints, distinguished by type.
const TABLE = "scp_student_complaint_file";
const TYPE = "Feedback";

// Must match the complaint_category enum on the table
const CATEGORIES = [
    "Fees", "Attendance", "Hostel", "Admission", "Library",
    "Transport", "Academic", "Exams", "Other", "Infrastructure",
];

// Generate unique feedback ID (same format as complaints, FDB prefix)
const generateFeedbackID = () => {
    const now = new Date();
    const dateTime = now.getFullYear().toString() +
        String(now.getMonth() + 1).padStart(2, '0') +
        String(now.getDate()).padStart(2, '0') +
        String(now.getHours()).padStart(2, '0') +
        String(now.getMinutes()).padStart(2, '0') +
        String(now.getSeconds()).padStart(2, '0');
    const random = Math.floor(1000 + Math.random() * 9000);
    return `FDB-${dateTime}-${random}`;
};

// Get current datetime in MySQL format
const getCurrentDateTime = () => {
    return new Date().toISOString().slice(0, 19).replace('T', ' ');
};

const formatFeedback = (row) => ({
    id: row.id,
    feedback_id: row.complaint_id,
    category: row.complaint_category,
    subcategory: row.subcategory,
    description: row.complaint_description,
    status: row.status,
    response: row.resolver_department_remark || null,
    resolved_at: row.resolved_datetime,
    can_delete: row.status === 'Pending',
    created_at: row.created_at,
});

// GET /feedbacks
async function getFeedbacks(req, res) {
    try {
        const studentId = req.user.user_id;

        logger.info(`[Feedback] Fetching feedbacks for student: ${studentId}`);

        const [rows] = await db.query(
            `SELECT id, complaint_id, complaint_category, subcategory,
                    complaint_description, status, resolver_department_remark,
                    resolved_datetime, created_at
             FROM ${TABLE}
             WHERE type = ? AND active_status = 1 AND created_by = ?
             ORDER BY id DESC`,
            [TYPE, studentId]
        );

        const feedbacks = rows.map(formatFeedback);

        return sendSuccess(res, {
            feedbacks,
            count: feedbacks.length,
        }, 'Feedbacks fetched successfully');

    } catch (err) {
        logger.error(`[Feedback] getFeedbacks error: ${err.message}`);
        return sendError(res, 'Unable to fetch feedbacks. Please try again.', 500);
    }
}

// POST /feedbacks
async function createFeedback(req, res) {
    try {
        const studentId = req.user.user_id;
        const { category, subcategory, description } = req.body || {};

        logger.info(`[Feedback] Creating feedback for student: ${studentId}`);

        if (!category || !CATEGORIES.includes(category)) {
            return sendError(res, `Category must be one of: ${CATEGORIES.join(', ')}`, 400);
        }

        if (typeof description !== 'string' || !description.trim()) {
            return sendError(res, 'Feedback description is required', 400);
        }

        if (description.trim().length > 1000) {
            return sendError(res, 'Description cannot exceed 1000 characters', 400);
        }

        if (subcategory !== undefined && subcategory !== null &&
            (typeof subcategory !== 'string' || subcategory.length > 150)) {
            return sendError(res, 'Subcategory must be text up to 150 characters', 400);
        }

        const feedbackId = generateFeedbackID();
        const dateTime = getCurrentDateTime();

        const [result] = await db.query(
            `INSERT INTO ${TABLE}
             (complaint_id, complaint_title, complaint_description, complaint_category,
              subcategory, type, status, priority, created_at, created_by, active_status)
             VALUES (?, '', ?, ?, ?, ?, 'Pending', '', ?, ?, 1)`,
            [feedbackId, description.trim(), category, subcategory?.trim() || null, TYPE, dateTime, studentId]
        );

        logger.info(`[Feedback] Feedback created for student: ${studentId}, feedback_id: ${feedbackId}`);

        return sendSuccess(res, {
            id: result.insertId,
            feedback_id: feedbackId,
        }, 'Feedback submitted successfully');

    } catch (err) {
        logger.error(`[Feedback] createFeedback error: ${err.message}`);
        return sendError(res, 'Unable to submit feedback. Please try again.', 500);
    }
}

// DELETE /feedbacks/:id  (soft delete, pending only)
async function deleteFeedback(req, res) {
    try {
        const studentId = req.user.user_id;
        const id = Number(req.params.id);

        if (!Number.isInteger(id) || id <= 0) {
            return sendError(res, 'Invalid feedback ID', 400);
        }

        logger.info(`[Feedback] Deleting feedback. ID: ${id}, student: ${studentId}`);

        const [rows] = await db.query(
            `SELECT id, status FROM ${TABLE}
             WHERE id = ? AND type = ? AND created_by = ? AND active_status = 1`,
            [id, TYPE, studentId]
        );

        if (rows.length === 0) {
            return sendError(res, 'Feedback not found', 404);
        }

        if (rows[0].status !== 'Pending') {
            return sendError(res, 'Only pending feedback can be deleted', 400);
        }

        await db.query(
            `UPDATE ${TABLE}
             SET active_status = 0, deleted_at = ?, deleted_by = ?
             WHERE id = ?`,
            [getCurrentDateTime(), studentId, id]
        );

        logger.info(`[Feedback] Feedback deleted. ID: ${id}, student: ${studentId}`);

        return sendSuccess(res, { id }, 'Feedback deleted successfully');

    } catch (err) {
        logger.error(`[Feedback] deleteFeedback error: ${err.message}`);
        return sendError(res, 'Failed to delete feedback. Please try again.', 500);
    }
}

module.exports = {
    getFeedbacks,
    createFeedback,
    deleteFeedback,
};
