/**
 * GET /communications?month=2026-11   (month optional, defaults to current month)
 *
 * Shows the logged-in parent how many times the school contacted them in one
 * month (WhatsApp, app notifications, phone calls) plus a newest-first
 * timeline. Student id and mobile come from the login token, so a parent can
 * only ever see their own record.
 */

const db = require("../../../../shared/db/mysql");
const logger = require("../../../../shared/utils/logger");
const { sendSuccess, sendError } = require("../../../../shared/utils/response");

const MAX_PER_SOURCE = 500;
const isOtp = (...texts) => texts.some((t) => /otp/i.test(String(t || "")));

// Current month in India time, e.g. "2026-12"
const currentMonth = () =>
    new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" }).slice(0, 7);

async function getCommunications(req, res) {
    try {
        const studId = req.user.user_id;
        const mobile = String(req.user.mobile || "").replace(/\D/g, "").slice(-10);
        const month = req.query.month || currentMonth();

        if (!studId) return sendError(res, "Student ID not found in session", 401);
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
            return sendError(res, "month must be YYYY-MM, e.g. 2026-11", 400);
        }

        // Every query uses: col >= start AND col < start + 1 month
        const start = `${month}-01`;

        const [[push], [calls], [whatsapp]] = await Promise.all([
            db.query(
                `SELECT id, heading, sub_heading, description, sent_at
                 FROM notification_portal.notifications
                 WHERE user_id = ? AND platform = 'STUD' AND user_type = 'student'
                   AND sent_at >= ? AND sent_at < DATE_ADD(?, INTERVAL 1 MONTH)
                 ORDER BY sent_at DESC LIMIT ${MAX_PER_SOURCE}`,
                [studId, start, start]
            ),
            db.query(
                `SELECT id, response_date
                 FROM srgi_portal.srm_student_calling_response
                 WHERE stud_id = ?
                   AND response_date >= ? AND response_date < DATE_ADD(?, INTERVAL 1 MONTH)
                 ORDER BY response_date DESC LIMIT ${MAX_PER_SOURCE}`,
                [studId, start, start]
            ),
            mobile
                ? db.query(
                      `SELECT id, pagename, template_detail, date_time
                       FROM srgi_portal.whatsapp_log
                       WHERE mobile_no IN (?, ?)
                         AND date_time >= ? AND date_time < DATE_ADD(?, INTERVAL 1 MONTH)
                       ORDER BY date_time DESC LIMIT ${MAX_PER_SOURCE}`,
                      [mobile, `91${mobile}`, start, start]
                  )
                : [[]],
        ]);

        // Login OTPs are not "the school contacting you" — leave them out
        const messages = whatsapp.filter((r) => !isOtp(r.pagename, r.template_detail));

        const timeline = [
            ...push.map((r) => ({
                channel: "notification",
                id: r.id,
                at: r.sent_at,
                title: [r.heading, r.sub_heading].filter(Boolean).join(" - "),
                body: r.description,
            })),
            ...messages.map((r) => ({
                channel: "whatsapp",
                id: r.id,
                at: r.date_time,
                title: r.pagename || "WhatsApp message",
                body: r.template_detail,
            })),
            ...calls.map((r) => ({
                channel: "call",
                id: r.id,
                at: r.response_date,
                title: "Phone call from school",
                body: null, // staff remarks are internal, not shown to parents
            })),
        ].sort((a, b) => new Date(b.at) - new Date(a.at));

        return sendSuccess(res, {
            month,
            total: timeline.length,
            counts: { notification: push.length, whatsapp: messages.length, call: calls.length },
            timeline,
        }, "Communications fetched successfully");
    } catch (err) {
        logger.error(`[Communication] getCommunications error: ${err.message}`);
        return sendError(res, "Failed to fetch communications", 500);
    }
}

module.exports = { getCommunications };
