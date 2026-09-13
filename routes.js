import express from 'express';

import { protect, restrictTo } from './middelware.js';
import {
  createPayment,
  getMonthlyRevenue,
  getPaymentDashboardStats,
  getPaymentSuccess,
} from './controller.js';
import { verifyServiceToken } from './serviceAuth.js';

const router = express.Router();

router.route('/:orderId').post(protect, createPayment);

router.route('/success').get(protect, getPaymentSuccess);

router.route('/admin/dashboard').get(protect, getPaymentDashboardStats);

router
  .route('/admin/analytics/monthly-revenue')
  .get(protect, getMonthlyRevenue);

export default router;
