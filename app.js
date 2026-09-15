import 'dotenv/config';
import express from 'express';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import morgan from 'morgan';
import compression from 'compression';

import paymentRouter from './routes.js';
import webhookRoutes from './webhookRoute.js';
import globalErrorHandler from './errorController.js';

const app = express();

app.use(
  '/api/v1/webhooks',
  express.raw({ type: 'application/json' }),
  webhookRoutes,
);

app.use(express.json());

app.use('/api/v1/payments', paymentRouter);

app.use(helmet());
app.use(morgan('dev'));
app.use(compression());

// const limiter = rateLimit({
//   windowMs: 15 * 60 * 1000,
//   max: 100,
// });

app.use(globalErrorHandler);

app.get('/', (req, res) => {
  res.json({
    message: 'Payment Service is running',
  });
});

export default app;
