
const express = require("express");
const router = express.Router();

const {
    getFeedbacks,
    createFeedback,
    deleteFeedback,
} = require("../controllers/complaint/feedback.controller");

const { auth } = require("../../../shared/middlewares/auth");

// GET all feedbacks
router.get("/", auth(), getFeedbacks);

// Submit feedback
router.post("/", auth(), createFeedback);

// Delete pending feedback
router.delete("/:id", auth(), deleteFeedback);

module.exports = router;
