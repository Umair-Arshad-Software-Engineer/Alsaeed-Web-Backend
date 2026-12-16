// controllers/orderController.js
const { Order, OrderItem, Product, Customer, User } = require('../models');
const { generateOrderId, formatTimestamp } = require('../utils/helpers');
const { sendOrderNotification } = require('../utils/orderMailer');
const { Op } = require('sequelize');
const { validationResult } = require('express-validator');
const { DELIVERY, BRANCHES, nearestBranch } = require('../utils/delivery');

const round2 = (n) => Math.round(Number(n) * 100) / 100;

// Checks the delivery choice and items, and works out the delivery charge.
// Returns { error } or { delivery: {...} }.
async function resolveDelivery(body, items) {
  const type = body.deliveryType || 'rider';
  const lat = body.customerLat != null ? Number(body.customerLat) : null;
  const lng = body.customerLng != null ? Number(body.customerLng) : null;
  const hasCoords = Number.isFinite(lat) && Number.isFinite(lng);

  // Items: must have a price, and must be deliverable unless picked up
  const notPriced = [];
  const pickupOnly = [];
  for (const item of items) {
    const unit = Number(item.finalPrice ?? item.price);
    if (!(unit > 0)) notPriced.push(item.name);
    const productId = item.originalProductId || item.id;
    if (productId && type !== 'pickup') {
      const product = await Product.findByPk(productId, { attributes: ['id', 'isDeliverable'] });
      if (product && product.isDeliverable === false) pickupOnly.push(item.name);
    }
  }
  if (notPriced.length) {
    return { error: `These items have no online price and can't be ordered: ${notPriced.join(', ')}` };
  }
  if (pickupOnly.length) {
    return { error: `These items are available for branch pickup only: ${pickupOnly.join(', ')}` };
  }

  let branchName = body.deliveryBranch || null;
  let distance = null;
  if (hasCoords) {
    const near = nearestBranch(lat, lng);
    if (near) {
      distance = round2(near.distanceKm);
      if (type === 'rider') branchName = near.name;
    }
  }

  if (type === 'rider') {
    if (distance != null && distance > DELIVERY.localRadiusKm + DELIVERY.radiusToleranceKm) {
      return {
        error: `Your location is ${distance} km from our nearest branch. Rider delivery is only within ${DELIVERY.localRadiusKm} km; please choose ${DELIVERY.courier} delivery.`,
      };
    }
  }
  if (type === 'pickup') {
    const known = BRANCHES.some((b) => b.name === branchName);
    if (!known) return { error: 'Please choose a pickup branch.' };
  }

  return {
    delivery: {
      deliveryType: type,
      deliveryCharge: type === 'rider' ? DELIVERY.localFee : 0,
      deliveryBranch: branchName,
      deliveryDistanceKm: distance,
      customerLat: hasCoords ? lat : null,
      customerLng: hasCoords ? lng : null,
    },
  };
}

// @desc    Get all orders
// @route   GET /api/orders
// @access  Private (Admin only)
const getOrders = async (req, res) => {
  try {
    const { status, date, limit = 50, offset = 0 } = req.query;

    const whereClause = {};
    if (status) whereClause.status = status;
    if (date) whereClause.date = date;

    const { count, rows } = await Order.findAndCountAll({
      where: whereClause,
      include: [
        { model: OrderItem, as: 'items' },
        { model: Customer, as: 'customer' },
        {
          model: User,
          as: 'admin',
          attributes: ['id', 'email'],
        },
      ],
      limit: parseInt(limit),
      offset: parseInt(offset),
      order: [['createdAt', 'DESC']],
    });

    res.json({
      success: true,
      orders: rows,
      pagination: {
        total: count,
        limit: parseInt(limit),
        offset: parseInt(offset),
      },
    });
  } catch (error) {
    console.error('Get orders error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get single order
// @route   GET /api/orders/:id
// @access  Private (Admin only)
const getOrder = async (req, res) => {
  try {
    const order = await Order.findByPk(req.params.id, {
      include: [
        { model: OrderItem, as: 'items' },
        { model: Customer, as: 'customer' },
      ],
    });

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    res.json({ success: true, order });
  } catch (error) {
    console.error('Get order error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Create order
// @route   POST /api/orders
// @access  Public
const createOrder = async (req, res) => {
  try {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({ success: false, errors: errors.array() });
    }

    const {
      customerName,
      customerPhone,
      customerEmail,
      customerAddress,
      postalCode,
      items,
      subtotal,
      discount,
    } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, message: 'Your cart is empty.' });
    }

    const checked = await resolveDelivery(req.body, items);
    if (checked.error) {
      return res.status(400).json({ success: false, message: checked.error });
    }
    const { delivery } = checked;

    // Total is worked out here, so the delivery charge can't be skipped
    const total = round2(
      Math.max(0, Number(subtotal) || 0) - (Number(discount) || 0) + delivery.deliveryCharge
    );
    const address =
      delivery.deliveryType === 'pickup'
        ? customerAddress || `Pickup at ${delivery.deliveryBranch}`
        : customerAddress;

    const orderId = generateOrderId();
    const now = new Date();
    const { date, time } = formatTimestamp(now.getTime());

    // Find or create customer
    let customer = await Customer.findOne({ where: { phone: customerPhone } });
    if (!customer) {
      customer = await Customer.create({
        phone: customerPhone,
        name: customerName,
        email: customerEmail || '',
        address,
        orderCount: 0,
        totalSpent: 0,
      });
    } else {
      await customer.update({
        name: customerName || customer.name,
        email: customerEmail || customer.email,
        address: delivery.deliveryType === 'pickup' ? customer.address : address || customer.address,
      });
    }

    // Create order
    const order = await Order.create({
      orderId,
      customerName,
      customerPhone,
      customerEmail: customerEmail || '',
      customerAddress: address,
      postalCode: postalCode || '',
      subtotal,
      discount: discount || 0,
      total,
      ...delivery,
      status: 'pending',
      paymentStatus: 'awaiting_confirmation',
      date,
      time,
      timestamp: now.getTime(),
      customerId: customer.id,
    });

    // Create order items
    const orderItems = [];
    for (const item of items) {
      let product = null;
      if (item.originalProductId || item.id) {
        product = await Product.findByPk(item.originalProductId || item.id);
      }

      const orderItem = await OrderItem.create({
        name: item.name,
        description: item.description || '',
        price: item.price,
        quantity: item.quantity,
        discountRate: item.discountRate || 0,
        discountApply: item.discountApply || false,
        finalPrice: item.finalPrice || item.price,
        totalPrice: item.totalPrice || item.price * item.quantity,
        // ── Variant context ──
        variantLabel: item.variantLabel || '',
        flavour: item.flavour || '', // ← NEW
        originalProductId: item.originalProductId || item.id || null,
        orderId: order.id,
        productId: product ? product.id : null,
      });
      orderItems.push(orderItem);
    }

    // Update customer stats
    await customer.increment('orderCount');
    await customer.increment('totalSpent', { by: total });
    await customer.update({ lastOrderDate: now });

    // Re-fetch with items so the client gets the persisted versions
    const fullOrder = await Order.findByPk(order.id, {
      include: [{ model: OrderItem, as: 'items' }],
    });

    // Email the shop owner about the new order.
    // Not awaited on purpose: a slow or failed email must never delay or
    // break the customer's order. sendOrderNotification never throws.
    sendOrderNotification(fullOrder.toJSON());

    res.status(201).json({
      success: true,
      order: fullOrder,
      items: orderItems,
    });
  } catch (error) {
    console.error('Create order error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update order status
// @route   PATCH /api/orders/:id/status
// @access  Private (Admin only)
const updateOrderStatus = async (req, res) => {
  try {
    const { status } = req.body;
    const order = await Order.findByPk(req.params.id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    await order.update({ status, adminId: req.user.id });
    res.json({ success: true, order });
  } catch (error) {
    console.error('Update order status error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Update payment status
// @route   PATCH /api/orders/:id/payment
// @access  Private (Admin only)
const updatePaymentStatus = async (req, res) => {
  try {
    const { paymentStatus } = req.body;
    const order = await Order.findByPk(req.params.id);

    if (!order) {
      return res.status(404).json({ success: false, message: 'Order not found' });
    }

    await order.update({ paymentStatus, adminId: req.user.id });
    res.json({ success: true, order });
  } catch (error) {
    console.error('Update payment status error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Get order statistics
// @route   GET /api/orders/stats
// @access  Private (Admin only)
const getOrderStats = async (req, res) => {
  try {
    const totalOrders = await Order.count();
    const pendingOrders = await Order.count({ where: { status: 'pending' } });
    const processingOrders = await Order.count({ where: { status: 'processing' } });
    const deliveredOrders = await Order.count({ where: { status: 'delivered' } });

    const totalRevenue =
      (await Order.sum('total', {
        where: { status: { [Op.in]: ['delivered', 'processing'] } },
      })) || 0;

    res.json({
      success: true,
      stats: {
        totalOrders,
        pendingOrders,
        processingOrders,
        deliveredOrders,
        totalRevenue,
      },
    });
  } catch (error) {
    console.error('Get order stats error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

// @desc    Tiny check for new orders (the admin panel asks every few seconds)
// @route   GET /api/orders/summary
// @access  Private (admin, order manager)
const getOrderSummary = async (req, res) => {
  try {
    const [latest, pendingOrders, totalOrders] = await Promise.all([
      Order.findOne({
        attributes: ['id', 'orderId', 'customerName', 'total', 'createdAt'],
        order: [['createdAt', 'DESC']],
      }),
      Order.count({ where: { status: 'pending' } }),
      Order.count(),
    ]);
    res.set('Cache-Control', 'no-store');
    res.json({ success: true, totalOrders, pendingOrders, latest });
  } catch (error) {
    console.error('Get order summary error:', error);
    res.status(500).json({ success: false, message: 'Server error' });
  }
};

module.exports = {
  getOrderSummary,
  getOrders,
  getOrder,
  createOrder,
  updateOrderStatus,
  updatePaymentStatus,
  getOrderStats,
};