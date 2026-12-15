const router = require("express").Router();

const { auth } = require("../../../shared/middlewares/auth");

const {
    createHomework,
    getTeacherHomework,
    updateHomework,
    updateHomeworkStatus,
    getStudentHomework,
    getStudentHomeworkById,
} = require("../controllers/homework/homework.controller");

// Teacher APIs
router.post("/teacher", auth(), createHomework);
router.get("/teacher", auth(), getTeacherHomework);
router.put("/teacher/:id", auth(), updateHomework);
router.patch("/teacher/:id/status", auth(), updateHomeworkStatus);

// Student APIs
router.get("/student", auth(), getStudentHomework);
router.get("/student/:id", auth(), getStudentHomeworkById);

module.exports = router;
