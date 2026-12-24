import { Router } from "express";
import { register } from "../controllers/auth.controller";

const router = Router();

// Register a user and receive an API key (shown once)
router.post("/register", register);

export default router;
