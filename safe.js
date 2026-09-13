export const createPayment = catchAsync(async (req, res, next) => {
  const { orderId } = req.params;

  const paymentMethod = 'card';

  if (!orderId) {
    return next(new AppError('Order ID is required', 400));
  }

  const token = req.headers.authorization;

  const response = await axios.get(
    `${process.env.ORDER_SERVICE_URL}/api/v1/orders`,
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

  const order = orders.find((order) => order._id === orderId);

  if (!order) {
    return next(new AppError('Order not found', 404));
  }

  if (order.paymentStatus === 'paid') {
    return next(new AppError('Order has already been paid', 400));
  }

  const existPayment = await Payment.findOne({
    order: order._id,
  });

  if (existPayment) {
    return next(new AppError('Payment already exists for this order', 400));
  }

  const payment = await Payment.create({
    order: order._id,
    user: order.user,
    amount: order.totalPrice,
    paymentMethod,
    status: 'pending',
  });

  const session = await stripe.checkout.sessions.create({
    payment_method_types: ['card'],

    mode: 'payment',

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

  payment.sessionId = session.id;

  // Replace this with Paystack later
  const paymentSuccessful = true;

  if (!paymentSuccessful) {
    payment.status = 'fail';
    await payment.save();

    return next(new AppError('Payment failed', 400));
  }

  payment.status = 'successful';
  payment.transactionId = `TXN-ID-${Date.now()}`;

  await payment.save();

  await axios.patch(
    `${process.env.ORDER_SERVICE_URL}/api/v1/orders/${order._id}/payment`,
    {
      paymentStatus: 'paid',
      paymentId: payment._id,
    },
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

  const user = userResponse.data.data.user;

  publishPaymentEvent('payment.successful', {
    order,
    payment,
    user: user._id,
    name: user.name,
    email: user.email,
  });

  res.status(201).json({
    status: 'success',
    message: 'Payment successful',
    data: {
      url: session.url,
    },
  });
});
