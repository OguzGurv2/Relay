import { DynamoRepository } from "./dynamodb";
import { MemoryRepository } from "./memory";

export const repository = process.env.TABLE_NAME
  ? new DynamoRepository(process.env.TABLE_NAME)
  : new MemoryRepository();
