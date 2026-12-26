import { Router, type IRouter } from "express";
import healthRouter from "./health";
import authRouter from "./auth";
import profileRouter from "./profile";
import broadcastsRouter from "./broadcasts";
import statsRouter from "./stats";
import usersRouter from "./users";
import lineWebhookRouter from "./line-webhook";
import richMenuRouter from "./rich-menu";
import debugRouter from "./debug";
import lifeRouter from "./life";
import townRouter from "./town";
import boardsRouter from "./boards";
import railRouter from "./rail";
import garbageSeedRouter from "./garbage-seed";
import agentBridgeRouter from "./agent-bridge";

const router: IRouter = Router();

router.use(healthRouter);
router.use(authRouter);
router.use(profileRouter);
router.use(broadcastsRouter);
router.use(statsRouter);
router.use(usersRouter);
router.use(lineWebhookRouter);
router.use(richMenuRouter);
router.use(debugRouter);
router.use(lifeRouter);
router.use(townRouter);
router.use(boardsRouter);
router.use(railRouter);
router.use(garbageSeedRouter);
router.use(agentBridgeRouter);

export default router;
