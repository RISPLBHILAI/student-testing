const router = require('express').Router();
const { auth } = require('../../../shared/middlewares/auth');
const { getCommunications } = require('../controllers/student/communication.controller');

/// How many times (and when) the school contacted this parent in a month
/// ?month=YYYY-MM (optional, defaults to the current month)
router.get('/', auth(), getCommunications);

module.exports = router;
