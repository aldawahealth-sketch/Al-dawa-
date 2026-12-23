import { Router } from 'express';
import { wrap } from '../utils/asyncHandler.js';
import { createContactMessage } from '../controllers/adminExtraController.js';
const router = Router();
router.post('/', wrap(createContactMessage));
export default router;
