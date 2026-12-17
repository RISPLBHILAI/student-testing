
const db = require("../../../../shared/db/mysql");
const logger = require("../../../../shared/utils/logger");
const {
    sendSuccess,
    sendError,
} = require("../../../../shared/utils/response");

const HOMEWORK_BASE_URL = "http://54.226.68.141/erp/adminpanel/homework/";

/*
|--------------------------------------------------------------------------
| Response helpers
|--------------------------------------------------------------------------
*/

const success = (res, message, data = {}) => {
    return sendSuccess(res, data, message);
};

const failure = (res, statusCode, message) => {
    return sendError(res, message, statusCode);
};

/*
|--------------------------------------------------------------------------
| Common helpers
|--------------------------------------------------------------------------
*/

const getUserId = (req) => {
    return req.user?.user_id || null;
};

const buildAttachmentUrls = (attachments) => {
    let list = attachments;

    if (typeof list === "string") {
        try {
            list = JSON.parse(list);
        } catch {
            return [];
        }
    }

    if (!Array.isArray(list)) return [];

    return list.map((file) => ({
        ...file,
        url: file?.file_name
            ? `${HOMEWORK_BASE_URL}${String(file.file_name).replace(/^\/+/, "")}`
            : null,
    }));
};

const withAttachmentUrls = (row) => ({
    ...row,
    attachments: buildAttachmentUrls(row.attachments),
});

const parseAttachments = (attachments) => {
    if (attachments == null) return [];

    if (!Array.isArray(attachments)) {
        throw new Error("Attachments must be an array.");
    }

    if (attachments.length > 5) {
        throw new Error("Maximum 5 attachments are allowed.");
    }

    return attachments.map((file) => {
        if (!file || typeof file !== "object" || !file.file_name) {
            throw new Error("Invalid attachment information.");
        }

        return {
            file_name: String(file.file_name),
            original_name: file.original_name || null,
            mime_type: file.mime_type || null,
            kind: file.kind || "file",
            size: file.size == null ? null : Number(file.size),
        };
    });
};

const validateHomeworkInput = (body) => {
    const requiredFields = [
        "title",
        "subject_id",
        "subject_name",
        "assigned_date",
    ];

    for (const field of requiredFields) {
        if (
            body[field] === undefined ||
            body[field] === null ||
            body[field] === ""
        ) {
            throw new Error(`${field} is required.`);
        }
    }

    if (String(body.title).length > 150) {
        throw new Error("Title cannot exceed 150 characters.");
    }

    if (
        body.description != null &&
        String(body.description).length > 500
    ) {
        throw new Error("Description cannot exceed 500 characters.");
    }
};

/*
|--------------------------------------------------------------------------
| Teacher authorization integration point
|--------------------------------------------------------------------------
|
| IMPORTANT:
| We do not yet know the teacher-subject/class allocation table.
|
| The other developer must implement this function using the actual
| teacher allocation tables.
|
| It must verify that:
| 1. The authenticated teacher is assigned to the requested class.
| 2. The teacher is assigned to the requested subject.
| 3. The requested section/group is valid for that allocation.
|
| Do not simply return true in production.
*/

const verifyTeacherAssignment = async (teacherId, academicData) => {
    throw new Error(
        "Teacher allocation verification is not configured. " +
        "Connect this function to the actual teacher allocation tables."
    );
};

/*
|--------------------------------------------------------------------------
| Get student's academic context
|--------------------------------------------------------------------------
*/

const getStudentAcademicContext = async (studentId) => {
    const [studentRows] = await db.query(
        `SELECT
            clg_id,
            cor_id,
            branch_id,
            sem_year_id AS sem_id
         FROM stud_current_sem_year
         WHERE stud_id = ?
         LIMIT 1`,
        [studentId]
    );

    if (!studentRows || studentRows.length === 0) {
        return null;
    }

    const student = studentRows[0];

    const [sessionRows] = await db.query(
        `SELECT session
         FROM all_active_semester_year
         WHERE clg_id = ?
           AND cor_id = ?
           AND branch_id = ?
           AND sem_id = ?
         ORDER BY session DESC
         LIMIT 1`,
        [
            student.clg_id,
            student.cor_id,
            student.branch_id,
            student.sem_id,
        ]
    );

    if (!sessionRows || sessionRows.length === 0) {
        return null;
    }

    return {
        college_id: student.clg_id,
        course_id: student.cor_id,
        branch_id: student.branch_id,
        semester_id: student.sem_id,
        session: sessionRows[0].session,

        // Section mapping has not yet been confirmed.
        // The student API will initially return whole-class homework only.
        section_id: null,
    };
};

/*
|--------------------------------------------------------------------------
| 1. CREATE HOMEWORK - TEACHER
|--------------------------------------------------------------------------
| POST /teacher
*/

const createHomework = async (req, res) => {
    try {
        const teacherId = getUserId(req);

        if (!teacherId) {
            return failure(res, 401, "Authentication required.");
        }

        validateHomeworkInput(req.body);

        const {
            title,
            description,
            subject_id,
            subject_name,
            subject_type,
            college_id,
            course_id,
            branch_id,
            semester_id,
            session,
            section_id,
            lecture_no,
            assigned_date,
            time_from,
            time_to,
            is_engagement,
            due_date,
            client_request_id,
        } = req.body;

        if (
            !college_id ||
            !course_id ||
            !branch_id ||
            !semester_id ||
            !session
        ) {
            return failure(
                res,
                400,
                "Class and session information is required."
            );
        }

        if (!client_request_id) {
            return failure(
                res,
                400,
                "client_request_id is required."
            );
        }

        const academicData = {
            college_id,
            course_id,
            branch_id,
            semester_id,
            session,
            subject_id,
            section_id: section_id || null,
        };

        // Must be connected to the real teacher allocation tables.
        await verifyTeacherAssignment(teacherId, academicData);

        const attachments = parseAttachments(req.body.attachments);

        /*
         * Teacher name should be resolved from the authenticated teacher
         * profile by the other developer, rather than trusted from req.body.
         *
         * Replace this placeholder with the actual teacher-profile query.
         */
        const teacherName = req.user?.name;

        if (!teacherName) {
            return failure(
                res,
                400,
                "Teacher profile name could not be resolved."
            );
        }

        const [result] = await db.query(
            `INSERT INTO homework (
                client_request_id,
                title,
                description,
                attachments,
                subject_id,
                subject_name,
                subject_type,
                teacher_id,
                teacher_name,
                session,
                college_id,
                course_id,
                branch_id,
                semester_id,
                section_id,
                lecture_no,
                assigned_date,
                time_from,
                time_to,
                is_engagement,
                due_date,
                is_active
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [
                client_request_id,
                title,
                description || null,
                JSON.stringify(attachments),
                subject_id,
                subject_name,
                subject_type || null,
                teacherId,
                teacherName,
                session,
                college_id,
                course_id,
                branch_id,
                semester_id,
                section_id || null,
                lecture_no || null,
                assigned_date,
                time_from || null,
                time_to || null,
                is_engagement ? 1 : 0,
                due_date || null,
            ]
        );

        return success(res, "Homework created successfully.", {
            id: result.insertId,
        });

    } catch (error) {
        logger.error("Create homework error:", error);

        if (error.message.includes("not configured")) {
            return failure(res, 501, error.message);
        }

        if (error.message.includes("required") ||
            error.message.includes("Maximum") ||
            error.message.includes("Invalid") ||
            error.message.includes("cannot exceed")) {
            return failure(res, 400, error.message);
        }

        return failure(res, 500, "Unable to create homework.");
    }
};

/*
|--------------------------------------------------------------------------
| 2. GET TEACHER HOMEWORK
|--------------------------------------------------------------------------
| GET /teacher
*/

const getTeacherHomework = async (req, res) => {
    try {
        const teacherId = getUserId(req);

        if (!teacherId) {
            return failure(res, 401, "Authentication required.");
        }

        const [rows] = await db.query(
            `SELECT *
             FROM homework
             WHERE teacher_id = ?
             ORDER BY assigned_date DESC, id DESC`,
            [teacherId]
        );

        return success(
            res,
            "Teacher homework fetched successfully.",
            rows.map(withAttachmentUrls)
        );

    } catch (error) {
        logger.error("Get teacher homework error:", error);
        return failure(res, 500, "Unable to fetch teacher homework.");
    }
};

/*
|--------------------------------------------------------------------------
| 3. UPDATE HOMEWORK - TEACHER
|--------------------------------------------------------------------------
| PUT /teacher/:id
*/

const updateHomework = async (req, res) => {
    try {
        const teacherId = getUserId(req);
        const homeworkId = Number(req.params.id);

        if (!teacherId) {
            return failure(res, 401, "Authentication required.");
        }

        if (!Number.isInteger(homeworkId) || homeworkId <= 0) {
            return failure(res, 400, "Invalid homework ID.");
        }

        const [existingRows] = await db.query(
            `SELECT *
             FROM homework
             WHERE id = ? AND teacher_id = ?
             LIMIT 1`,
            [homeworkId, teacherId]
        );

        if (!existingRows || existingRows.length === 0) {
            return failure(res, 404, "Homework not found.");
        }

        const existing = existingRows[0];
        const body = req.body;

        const attachments =
            body.attachments === undefined
                ? existing.attachments
                : JSON.stringify(parseAttachments(body.attachments));

        const [result] = await db.query(
            `UPDATE homework
             SET
                title = ?,
                description = ?,
                attachments = ?,
                subject_name = ?,
                subject_type = ?,
                lecture_no = ?,
                assigned_date = ?,
                time_from = ?,
                time_to = ?,
                is_engagement = ?,
                due_date = ?
             WHERE id = ? AND teacher_id = ?`,
            [
                body.title ?? existing.title,
                body.description ?? existing.description,
                attachments,
                body.subject_name ?? existing.subject_name,
                body.subject_type ?? existing.subject_type,
                body.lecture_no ?? existing.lecture_no,
                body.assigned_date ?? existing.assigned_date,
                body.time_from ?? existing.time_from,
                body.time_to ?? existing.time_to,
                body.is_engagement === undefined
                    ? existing.is_engagement
                    : (body.is_engagement ? 1 : 0),
                body.due_date ?? existing.due_date,
                homeworkId,
                teacherId,
            ]
        );

        return success(res, "Homework updated successfully.", {
            id: homeworkId,
            affectedRows: result.affectedRows,
        });

    } catch (error) {
        logger.error("Update homework error:", error);
        return failure(res, 500, "Unable to update homework.");
    }
};

/*
|--------------------------------------------------------------------------
| 4. ACTIVATE / DEACTIVATE HOMEWORK - TEACHER
|--------------------------------------------------------------------------
| PATCH /teacher/:id/status
*/

const updateHomeworkStatus = async (req, res) => {
    try {
        const teacherId = getUserId(req);
        const homeworkId = Number(req.params.id);
        const { is_active } = req.body;

        if (!teacherId) {
            return failure(res, 401, "Authentication required.");
        }

        if (!Number.isInteger(homeworkId) || homeworkId <= 0) {
            return failure(res, 400, "Invalid homework ID.");
        }

        if (![0, 1, true, false].includes(is_active)) {
            return failure(
                res,
                400,
                "is_active must be 0, 1, true, or false."
            );
        }

        const [result] = await db.query(
            `UPDATE homework
             SET is_active = ?
             WHERE id = ? AND teacher_id = ?`,
            [is_active ? 1 : 0, homeworkId, teacherId]
        );

        if (result.affectedRows === 0) {
            return failure(res, 404, "Homework not found.");
        }

        return success(res, "Homework status updated successfully.", {
            id: homeworkId,
            is_active: is_active ? 1 : 0,
        });

    } catch (error) {
        logger.error("Update homework status error:", error);
        return failure(res, 500, "Unable to update homework status.");
    }
};

/*
|--------------------------------------------------------------------------
| 5. GET STUDENT HOMEWORK
|--------------------------------------------------------------------------
| GET /student
*/

const getStudentHomework = async (req, res) => {
    try {
        console.log("[getStudentHomework] Request received");

        const studentId = getUserId(req);
        console.log("[getStudentHomework] studentId:", studentId);

        if (!studentId) {
            console.log("[getStudentHomework] Authentication failed");
            return failure(res, 401, "Authentication required.");
        }

        const academic = await getStudentAcademicContext(studentId);
        console.log("[getStudentHomework] academic context:", academic);

        if (!academic) {
            console.log("[getStudentHomework] Academic context not found for studentId:", studentId);
            return failure(
                res,
                404,
                "Student academic information or active session not found."
            );
        }

        const [rows] = await db.query(
            `SELECT
                id,
                title,
                description,
                attachments,
                subject_id,
                subject_name,
                subject_type,
                teacher_name,
                section_id,
                lecture_no,
                assigned_date,
                time_from,
                time_to,
                is_engagement,
                due_date,
                updated_at
             FROM homework
             WHERE college_id = ?
               AND course_id = ?
               AND branch_id = ?
               AND semester_id = ?
               AND session = ?
               AND is_active = 1
             ORDER BY assigned_date DESC, id DESC`,
            [
                academic.college_id,
                academic.course_id,
                academic.branch_id,
                academic.semester_id,
                academic.session,
            ]
        );

        console.log("[getStudentHomework] homework count:", rows ? rows.length : 0);

        return success(res, "Student homework fetched successfully.", {
            academic,
            homework: rows.map(withAttachmentUrls),
        });

    } catch (error) {
        console.log("[getStudentHomework] ERROR:", error.message);
        console.log(error.stack);
        logger.error("Get student homework error:", error);
        return failure(res, 500, "Unable to fetch student homework.");
    }
};

/*
|--------------------------------------------------------------------------
| 6. GET SINGLE STUDENT HOMEWORK
|--------------------------------------------------------------------------
| GET /student/:id
*/

const getStudentHomeworkById = async (req, res) => {
    try {
        console.log("[getStudentHomeworkById] Request received, params.id:", req.params.id);

        const studentId = getUserId(req);
        const homeworkId = Number(req.params.id);
        console.log("[getStudentHomeworkById] studentId:", studentId, "homeworkId:", homeworkId);

        if (!studentId) {
            console.log("[getStudentHomeworkById] Authentication failed");
            return failure(res, 401, "Authentication required.");
        }

        if (!Number.isInteger(homeworkId) || homeworkId <= 0) {
            console.log("[getStudentHomeworkById] Invalid homework ID:", req.params.id);
            return failure(res, 400, "Invalid homework ID.");
        }

        const academic = await getStudentAcademicContext(studentId);
        console.log("[getStudentHomeworkById] academic context:", academic);

        if (!academic) {
            console.log("[getStudentHomeworkById] Academic context not found for studentId:", studentId);
            return failure(
                res,
                404,
                "Student academic information or active session not found."
            );
        }

        const [rows] = await db.query(
            `SELECT
                id,
                title,
                description,
                attachments,
                subject_id,
                subject_name,
                subject_type,
                teacher_name,
                section_id,
                lecture_no,
                assigned_date,
                time_from,
                time_to,
                is_engagement,
                due_date,
                updated_at
             FROM homework
             WHERE id = ?
               AND college_id = ?
               AND course_id = ?
               AND branch_id = ?
               AND semester_id = ?
               AND session = ?
               AND is_active = 1
               
             LIMIT 1`,
            [
                homeworkId,
                academic.college_id,
                academic.course_id,
                academic.branch_id,
                academic.semester_id,
                academic.session,
            ]
        );

        console.log("[getStudentHomeworkById] rows found:", rows ? rows.length : 0);

        if (!rows || rows.length === 0) {
            console.log("[getStudentHomeworkById] Homework not found, homeworkId:", homeworkId);
            return failure(res, 404, "Homework not found.");
        }

        console.log("[getStudentHomeworkById] Success, homeworkId:", homeworkId);

        return success(
            res,
            "Homework details fetched successfully.",
            withAttachmentUrls(rows[0])
        );

    } catch (error) {
        console.log("[getStudentHomeworkById] ERROR:", error.message);
        console.log(error.stack);
        logger.error("Get student homework by ID error:", error);
        return failure(res, 500, "Unable to fetch homework details.");
    }
};

module.exports = {
    createHomework,
    getTeacherHomework,
    updateHomework,
    updateHomeworkStatus,
    getStudentHomework,
    getStudentHomeworkById,
};
