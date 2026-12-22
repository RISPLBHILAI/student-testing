
const db = require("../../../../shared/db/mysql");
const logger = require("../../../../shared/utils/logger");

const {
    sendSuccess,
    sendError,
} = require("../../../../shared/utils/response");

// --------------------------------------------------
// Response helpers
// --------------------------------------------------

const success = (res, message, data = {}) => {
    return sendSuccess(res, data, message);
};

const failure = (res, statusCode, message) => {
    return sendError(res, message, statusCode);
};

// --------------------------------------------------
// Common helpers
// --------------------------------------------------

const getUserId = (req) => {
    return req.user?.user_id || null;
};

const validateFeedbackInput = (body) => {
    const { category, description } = body || {};

    if (
        !category ||
        typeof description !== "string" ||
        !description.trim()
    ) {
        throw new Error("Category and description are required.");
    }
};

// ==================================================
// 1. GET ALL FEEDBACKS
// ==================================================
// GET /feedbacks

const getFeedbacks = async (req, res) => {
    try {
        const userId = getUserId(req);

        if (!userId) {
            return failure(res, 401, "Authentication required.");
        }

        const [rows] = await db.query(
            `SELECT *
             FROM feedbacks
             ORDER BY id DESC`
        );

        const feedbacks = rows.map((row) => ({
            ...row,
            created_at: row.created_at
                ? new Date(row.created_at).toISOString()
                : null,
            can_delete: row.status === "pending",
        }));

        return success(
            res,
            "Feedbacks fetched successfully.",
            { feedbacks }
        );

    } catch (error) {
        logger.error("Get feedbacks error:", error);
        return failure(res, 500, "Unable to fetch feedbacks.");
    }
};

// ==================================================
// 2. CREATE FEEDBACK
// ==================================================
// POST /feedbacks

const createFeedback = async (req, res) => {
    try {
        const userId = getUserId(req);

        if (!userId) {
            return failure(res, 401, "Authentication required.");
        }

        validateFeedbackInput(req.body);

        const {
            category,
            description,
            subcategory,
        } = req.body;

        const [result] = await db.query(
            `INSERT INTO feedbacks
                (category, subcategory, description)
             VALUES (?, ?, ?)`,
            [
                category,
                subcategory || null,
                description.trim(),
            ]
        );

        const feedbackId =
            "FDB" + String(result.insertId).padStart(5, "0");

        await db.query(
            `UPDATE feedbacks
             SET feedback_id = ?
             WHERE id = ?`,
            [feedbackId, result.insertId]
        );

        return success(
            res,
            "Feedback submitted successfully.",
            {
                id: result.insertId,
                feedback_id: feedbackId,
            }
        );

    } catch (error) {
        logger.error("Create feedback error:", error);

        if (error.message.includes("required")) {
            return failure(res, 400, error.message);
        }

        return failure(res, 500, "Unable to submit feedback.");
    }
};

// ==================================================
// 3. DELETE FEEDBACK
// ==================================================
// DELETE /feedbacks/:id
// Only pending feedback can be deleted.

const deleteFeedback = async (req, res) => {
    try {
        const userId = getUserId(req);
        const feedbackId = Number(req.params.id);

        if (!userId) {
            return failure(res, 401, "Authentication required.");
        }

        if (!Number.isInteger(feedbackId) || feedbackId <= 0) {
            return failure(res, 400, "Invalid feedback ID.");
        }

        const [rows] = await db.query(
            `SELECT *
             FROM feedbacks
             WHERE id = ?
             LIMIT 1`,
            [feedbackId]
        );

        if (!rows || rows.length === 0) {
            return failure(res, 404, "Feedback not found.");
        }

        if (rows[0].status !== "pending") {
            return failure(
                res,
                403,
                "This feedback is being processed."
            );
        }

        await db.query(
            `DELETE FROM feedbacks
             WHERE id = ?`,
            [feedbackId]
        );

        return success(
            res,
            "Feedback deleted successfully."
        );

    } catch (error) {
        logger.error("Delete feedback error:", error);
        return failure(res, 500, "Unable to delete feedback.");
    }
};

// ==================================================
// 4. UPDATE FEEDBACK STATUS
// ==================================================
// PATCH /feedbacks/:id/status

const updateFeedbackStatus = async (req, res) => {
    try {
        const userId = getUserId(req);
        const feedbackId = Number(req.params.id);

        if (!userId) {
            return failure(res, 401, "Authentication required.");
        }

        if (!Number.isInteger(feedbackId) || feedbackId <= 0) {
            return failure(res, 400, "Invalid feedback ID.");
        }

        const {
            status,
            resolver_department,
            response,
        } = req.body || {};

        const [rows] = await db.query(
            `SELECT *
             FROM feedbacks
             WHERE id = ?
             LIMIT 1`,
            [feedbackId]
        );

        if (!rows || rows.length === 0) {
            return failure(res, 404, "Feedback not found.");
        }

        const existing = rows[0];

        await db.query(
            `UPDATE feedbacks
             SET status = ?,
                 resolver_department = ?,
                 response = ?
             WHERE id = ?`,
            [
                status ?? existing.status,
                resolver_department ?? existing.resolver_department,
                response ?? existing.response,
                feedbackId,
            ]
        );

        return success(
            res,
            "Feedback updated successfully.",
            { id: feedbackId }
        );

    } catch (error) {
        logger.error("Update feedback status error:", error);
        return failure(res, 500, "Unable to update feedback.");
    }
};

// ==================================================
// EXPORT CONTROLLER FUNCTIONS
// ==================================================

module.exports = {
    getFeedbacks,
    createFeedback,
    deleteFeedback,
    updateFeedbackStatus,
};
