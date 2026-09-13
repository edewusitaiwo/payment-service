import { EXCHANGE_NAME, getChannel } from '../utils/rabbitmq.js';

export const publishPaymentEvent = (routingKey, data, payment) => {
  const channel = getChannel();

  if (!channel) {
    throw new Error('Rabbit channel has not been initialized');
  }

  channel.publish(
    EXCHANGE_NAME,
    routingKey,
    Buffer.from(
      JSON.stringify({
        user: data.user,
        name: data.userName,
        email: data.email,
        payment: {
          paymentId: data._id,
          transactionId: data.transactionId,
          amount: data.amount,
          paymentMethod: data.paymentMethod,
          status: data.status,
        },
        order: {
          order: data.order,
          orderID: data.orderID,
          totalPrice: data.amount,
          paymentStatus: data.status,
          items: payment.items,
        },
      }),
    ),
  );
};
