import express from 'express';

import { protect, restrictTo } from './middelware.js';
import { stripeWebhook } from './controller.js';
import { verifyServiceToken } from './serviceAuth.js';

const router = express.Router();

router.post('/stripe', stripeWebhook);

export default router;
