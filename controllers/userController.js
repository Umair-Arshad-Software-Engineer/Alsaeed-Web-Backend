// controllers/userController.js
// Admin panel staff accounts: admins and order managers.
// Only an admin can use these.
const { Op } = require('sequelize');
const { User } = require('../models');
const { STAFF_ROLES } = require('../middleware/auth');

const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || '').trim());

const publicUser = (u) => ({
  id: u.id,
  email: u.email,
  role: u.role,
  isActive: u.isActive !== false,
  lastLogin: u.lastLogin,
  createdAt: u.createdAt,
});

// Never leave the shop without an active admin
async function wouldRemoveLastAdmin(user, next) {
  if (user.role !== 'admin' || user.isActive === false) return false;
  const losesAdmin = next.deleted || next.role !== 'admin' || next.isActive === false;
  if (!losesAdmin) return false;
  const others = await User.count({
    where: { role: 'admin', isActive: true, id: { [Op.ne]: user.id } },
  });
  return others === 0;
}

// GET /api/users
const getStaff = async (req, res) => {
  try {
    const users = await User.findAll({
      where: { role: { [Op.in]: STAFF_ROLES } },
      order: [['role', 'ASC'], ['createdAt', 'ASC']],
    });
    res.json({ success: true, users: users.map(publicUser) });
  } catch (error) {
    console.error('Get staff error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// POST /api/users   { email, password, role }
const createStaff = async (req, res) => {
  try {
    const email = String(req.body.email || '').trim().toLowerCase();
    const password = String(req.body.password || '');
    const role = req.body.role || 'order_manager';

    if (!isEmail(email)) {
      return res.status(400).json({ success: false, message: 'Please enter a valid email' });
    }
    if (password.length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }
    if (!STAFF_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: 'Unknown role' });
    }
    if (await User.findOne({ where: { email } })) {
      return res.status(400).json({ success: false, message: 'This email already has an account' });
    }

    const user = await User.create({ email, password, role, isActive: true });
    res.status(201).json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error('Create staff error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// PATCH /api/users/:id   { role?, isActive?, password? }
const updateStaff = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user || !STAFF_ROLES.includes(user.role)) {
      return res.status(404).json({ success: false, message: 'Staff account not found' });
    }

    const { role, isActive, password } = req.body;
    const isSelf = user.id === req.user.id;

    if (isSelf && ((role && role !== user.role) || isActive === false)) {
      return res.status(400).json({
        success: false,
        message: 'You can’t change your own role or deactivate yourself',
      });
    }
    if (role !== undefined && !STAFF_ROLES.includes(role)) {
      return res.status(400).json({ success: false, message: 'Unknown role' });
    }
    if (password !== undefined && String(password).length < 8) {
      return res.status(400).json({ success: false, message: 'Password must be at least 8 characters' });
    }

    const next = {
      role: role ?? user.role,
      isActive: isActive === undefined ? user.isActive : !!isActive,
    };
    if (await wouldRemoveLastAdmin(user, next)) {
      return res.status(400).json({ success: false, message: 'At least one active admin is needed' });
    }

    user.role = next.role;
    user.isActive = next.isActive;
    if (password !== undefined) user.password = String(password); // hashed by the model hook
    await user.save();

    res.json({ success: true, user: publicUser(user) });
  } catch (error) {
    console.error('Update staff error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// DELETE /api/users/:id
const deleteStaff = async (req, res) => {
  try {
    const user = await User.findByPk(req.params.id);
    if (!user || !STAFF_ROLES.includes(user.role)) {
      return res.status(404).json({ success: false, message: 'Staff account not found' });
    }
    if (user.id === req.user.id) {
      return res.status(400).json({ success: false, message: 'You can’t delete your own account' });
    }
    if (await wouldRemoveLastAdmin(user, { deleted: true })) {
      return res.status(400).json({ success: false, message: 'At least one active admin is needed' });
    }
    await user.destroy();
    res.json({ success: true });
  } catch (error) {
    console.error('Delete staff error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

module.exports = { getStaff, createStaff, updateStaff, deleteStaff };
