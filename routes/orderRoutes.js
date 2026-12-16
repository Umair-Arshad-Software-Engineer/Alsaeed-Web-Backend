const express = require('express');
const router = express.Router();
const { body } = require('express-validator');
const { 
  getOrders, 
  getOrder, 
  createOrder, 
  updateOrderStatus, 
  updatePaymentStatus,
  getOrderStats,
  getOrderSummary,
} = require('../controllers/orderController');
const { protect, allowRoles } = require('../middleware/auth');

// Admins and order managers can see and update orders
const orderStaff = allowRoles('admin', 'order_manager');

// Validation rules
const orderValidation = [
  body('customerName').notEmpty().withMessage('Customer name is required'),
  body('customerPhone').notEmpty().withMessage('Customer phone is required'),
  body('customerAddress')
    .if(body('deliveryType').not().equals('pickup'))
    .notEmpty()
    .withMessage('Customer address is required'),
  body('items').isArray().withMessage('Items must be an array'),
  body('total').isNumeric().withMessage('Total must be a number'),
  body('deliveryType')
    .optional()
    .isIn(['rider', 'tcs', 'pickup'])
    .withMessage('Unknown delivery type'),
];

// Public routes
router.post('/', orderValidation, createOrder);

// Staff routes
router.get('/', protect, orderStaff, getOrders);
router.get('/stats', protect, orderStaff, getOrderStats);
router.get('/summary', protect, orderStaff, getOrderSummary); // must be before '/:id'
router.get('/:id', protect, orderStaff, getOrder);
router.patch('/:id/status', protect, orderStaff, updateOrderStatus);
router.patch('/:id/payment', protect, orderStaff, updatePaymentStatus);

module.exports = router;