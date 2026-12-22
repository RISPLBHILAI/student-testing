
const express = require("express");
const router = express.Router();

const {
  createLeave,
  getLeaveBalance,
  getStudentLeaves,
  getStudentLeaveById,
  cancelLeave,
} = require("../controllers/leave/leave.controller");

const {
  auth,
} = require("../../../shared/middlewares/auth");

// Apply for leave
router.post("/", auth(), createLeave);

// Leave balance
// Keep this above /:id
router.get("/balance", auth(), getLeaveBalance);

// Get all leave applications
router.get("/", auth(), getStudentLeaves);

// Get leave application details
router.get("/:id", auth(), getStudentLeaveById);

// Cancel pending leave application
router.patch("/:id/cancel", auth(), cancelLeave);

module.exports = router;
