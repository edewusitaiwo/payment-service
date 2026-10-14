import Payment from './model.js';
import catchAsync from './utils/catchAsync.js';
import AppError from './utils/appError.js';
import axios from 'axios';
import Stripe from './utils/stripe.js';

import { getChannel, EXCHANGE_NAME } from './utils/rabbitmq.js';
import { publishPaymentEvent } from './helpers/publishPaymentEvent.js';

export const createPayment = catchAsync(async (req, res, next) => {
  const { orderId } = req.params;

  if (!orderId) {
    return next(new AppError('Order ID is required', 400));
  }

  const token = req.headers.authorization;

  // Get user's orders
  const response = await axios.get(
    `${process.env.ORDER_SERVICE_URL}/api/v1/orders`,
    {
      headers: {
        Authorization: token,
      },
    },
  );
  const userResponse = await axios.get(
    `${process.env.USER_SERVICE_URL}/api/v1/users/me`,
    {
      headers: {
        Authorization: token,
      },
    },
  );

  const orders = response.data.data.order;

  if (!orders || orders.length === 0) {
    return next(new AppError('You do not have any orders', 404));
  }

  // Find the requested order
  const order = orders.find((order) => order._id === orderId);

  if (!order) {
    return next(new AppError('Order not found', 404));
  }

  // Check payment status
  if (order.paymentStatus === 'paid') {
    return next(new AppError('Order has already been paid', 400));
  }

  // Check if payment already exists
  const existingPayment = await Payment.findOne({
    order: order._id,
  });

  if (existingPayment && existingPayment.status === 'paid') {
    return next(new AppError('Payment already exists for this order', 400));
  }

  const user = userResponse.data.data.user;
  const userName = user.name;
  const email = user.email;
  const orderID = order.orderID;

  const transactionId = `TN-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`;

  // Create pending payment
  const payment = await Payment.create({
    order: order._id,
    user: order.user,
    transactionId,
    amount: order.totalPrice,
    paymentMethod: 'card',
    status: 'pending',
    authToken: token,
    userName,
    email,
    orderID,
  });

  // Create Stripe Checkout Session
  const session = await Stripe.checkout.sessions.create({
    payment_method_types: ['card'],
    mode: 'payment',

    automatic_tax: { enabled: false },

    payment_method_options: {
      card: {
        // setup_future_usage: undefined,
        request_three_d_secure: 'automatic',
      },
    },

    submit_type: 'pay',

    line_items: [
      {
        price_data: {
          currency: 'ngn',

          product_data: {
            name: `Order ${order.orderID}`,
          },

          unit_amount: order.totalPrice * 100,
        },

        quantity: 1,
      },
    ],

    metadata: {
      orderId: order._id.toString(),
      paymentId: payment._id.toString(),
    },

    success_url: `${process.env.FRONTEND_URL}/payments/success?session_id={CHECKOUT_SESSION_ID}`,

    cancel_url: `${process.env.FRONTEND_URL}/order/checkout`,
  });

  // Save Stripe session ID
  payment.sessionId = session.id;

  await payment.save();

  // Return Stripe Checkout URL
  res.status(201).json({
    status: 'success',
    message: 'Payment session created',
    data: {
      url: session.url,
    },
  });
});

export const stripeWebhook = async (req, res) => {
  const signature = req.headers['stripe-signature'];

  let event;

  try {
    event = Stripe.webhooks.constructEvent(
      req.body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET,
    );
  } catch (error) {
    return res.status(400).send(`Webhook Error: ${error.message}`);
  }

  try {
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;

      const { orderId, paymentId } = session.metadata;

      // 1. Get payment
      const payment = await Payment.findById(paymentId).select('+authToken');

      if (!payment) {
        throw new Error('Payment not found');
      }

      // 2. Mark payment as paid
      payment.status = 'paid';

      await payment.save();

      const token = payment.authToken;

      // 3. Tell Order Service to mark order as paid
      const orderResponse = await axios.patch(
        `${process.env.ORDER_SERVICE_URL}/api/v1/orders/${orderId}/payment`,
        {
          paymentStatus: 'paid',
          paymentId: payment._id.toString(),
        },
        {
          headers: {
            Authorization: token,
            'x-service-token': process.env.SERVICE_TOKEN,
          },
        },
      );

      const order = orderResponse.data.data.order;

      // 5. Publish the payment event
      publishPaymentEvent('payment.successful', payment, order);
    }

    res.status(200).json({
      received: true,
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: error.message,
    });
  }
};

export const getPaymentSuccess = catchAsync(async (req, res, next) => {
  const { session_id } = req.query;

  if (!session_id) {
    return next(new AppError('Session ID is required', 400));
  }

  const session = await Stripe.checkout.sessions.retrieve(session_id);

  if (session.payment_status !== 'paid') {
    return next(new AppError('Payment has not been completed', 400));
  }

  const payment = await Payment.findById(session.metadata.paymentId);

  if (!payment) {
    return next(new AppError('Payment not found', 404));
  }

  const token = req.headers.authorization;

  const orderRes = await axios.get(
    `${process.env.ORDER_SERVICE_URL}/api/v1/orders/${session.metadata.orderId}`,

    {
      headers: {
        Authorization: token,
      },
    },
  );

  res.status(200).json({
    status: 'success',
    data: {
      session,
      payment,
      order: orderRes.data.data.order,
    },
  });
});

export const getPaymentDashboardStats = catchAsync(async (req, res) => {
  const now = new Date();

  // -----------------------------------------
  // DATE RANGES
  // -----------------------------------------

  const currentYearStart = new Date(now.getFullYear(), 0, 1);

  const previousYearStart = new Date(now.getFullYear() - 1, 0, 1);

  const previousYearSameDate = new Date(
    now.getFullYear() - 1,
    now.getMonth(),
    now.getDate(),
    23,
    59,
    59,
    999,
  );

  // -----------------------------------------
  // OVERALL PAYMENT STATS
  // -----------------------------------------

  const [stats] = await Payment.aggregate([
    {
      $group: {
        _id: null,

        totalPayments: {
          $sum: 1,
        },

        totalRevenue: {
          $sum: {
            $cond: [{ $eq: ['$status', 'paid'] }, '$amount', 0],
          },
        },

        successfulPayments: {
          $sum: {
            $cond: [{ $eq: ['$status', 'paid'] }, 1, 0],
          },
        },

        pendingPayments: {
          $sum: {
            $cond: [{ $eq: ['$status', 'pending'] }, 1, 0],
          },
        },

        failedPayments: {
          $sum: {
            $cond: [{ $eq: ['$status', 'failed'] }, 1, 0],
          },
        },

        refundedPayments: {
          $sum: {
            $cond: [{ $eq: ['$status', 'refunded'] }, 1, 0],
          },
        },
      },
    },
  ]);

  // -----------------------------------------
  // CURRENT YEAR REVENUE
  // -----------------------------------------

  const [currentRevenue] = await Payment.aggregate([
    {
      $match: {
        status: 'paid',
        createdAt: {
          $gte: currentYearStart,
          $lte: now,
        },
      },
    },
    {
      $group: {
        _id: null,
        revenue: {
          $sum: '$amount',
        },
      },
    },
  ]);

  // -----------------------------------------
  // PREVIOUS YEAR SAME PERIOD REVENUE
  // -----------------------------------------

  const [previousRevenue] = await Payment.aggregate([
    {
      $match: {
        status: 'paid',
        createdAt: {
          $gte: previousYearStart,
          $lte: previousYearSameDate,
        },
      },
    },
    {
      $group: {
        _id: null,
        revenue: {
          $sum: '$amount',
        },
      },
    },
  ]);

  // -----------------------------------------
  // REVENUE GROWTH
  // -----------------------------------------

  const currentYearRevenue = currentRevenue?.revenue || 0;
  const lastYearRevenue = previousRevenue?.revenue || 0;

  let revenueGrowth = 0;

  if (lastYearRevenue > 0) {
    revenueGrowth =
      ((currentYearRevenue - lastYearRevenue) / lastYearRevenue) * 100;
  }

  // -----------------------------------------
  // RESPONSE
  // -----------------------------------------

  res.status(200).json({
    status: 'success',

    data: {
      stats: {
        totalPayments: stats?.totalPayments || 0,

        totalRevenue: stats?.totalRevenue || 0,

        successfulPayments: stats?.successfulPayments || 0,

        pendingPayments: stats?.pendingPayments || 0,

        failedPayments: stats?.failedPayments || 0,

        refundedPayments: stats?.refundedPayments || 0,

        revenueGrowth: Number(revenueGrowth.toFixed(1)),
      },
    },
  });
});

export const getMonthlyRevenue = catchAsync(async (req, res, next) => {
  const currentYear = new Date().getFullYear();

  const monthlyRevenue = await Payment.aggregate([
    {
      $match: {
        status: 'paid',
        createdAt: {
          $gte: new Date(`${currentYear}-01-01`),
          $lt: new Date(`${currentYear + 1}-01-01`),
        },
      },
    },

    {
      $group: {
        _id: {
          $month: '$createdAt',
        },

        revenue: {
          $sum: '$amount',
        },
      },
    },

    {
      $sort: {
        _id: 1,
      },
    },
  ]);

  const months = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
  ];

  const formattedRevenue = months.map((month, index) => {
    const found = monthlyRevenue.find((item) => item._id === index + 1);

    return {
      month,
      revenue: found?.revenue || 0,
    };
  });

  res.status(200).json({
    status: 'success',
    data: {
      monthlyRevenue: formattedRevenue,
    },
  });
});
