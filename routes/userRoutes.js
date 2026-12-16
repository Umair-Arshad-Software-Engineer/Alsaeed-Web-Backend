// routes/userRoutes.js — staff accounts (admin only)
const express = require('express');
const router = express.Router();
const { protect, adminOnly } = require('../middleware/auth');
const { getStaff, createStaff, updateStaff, deleteStaff } = require('../controllers/userController');

router.use(protect, adminOnly);

router.get('/', getStaff);
router.post('/', createStaff);
router.patch('/:id', updateStaff);
router.delete('/:id', deleteStaff);

module.exports = router;
