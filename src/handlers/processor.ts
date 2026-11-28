import { createBatchHandler } from "../processing";
import { repository } from "../repositories/runtime";

export const handler = createBatchHandler(repository, "process");
