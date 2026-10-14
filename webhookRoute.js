import express from 'express';

import { stripeWebhook } from './controller.js';

const router = express.Router();

router.post('/stripe', stripeWebhook);

export default router;
