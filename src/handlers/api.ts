import type { APIGatewayProxyEventV2, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { logJson, type AssetFilter, type AssetStatus, type Log, type MediaType, type Repository } from "../domain";
import { repository } from "../repositories/runtime";

const mediaTypes = new Set<MediaType>(["image", "audio", "video"]);
const statuses = new Set<AssetStatus>(["ready", "retrying", "failed"]);
const assetIdPattern = /^[a-f0-9]{64}$/;
const historyKeyPattern = /^HISTORY#[0-9]{16}#[01]$/;
const scanKeyPattern = /^(?:ASSET#[a-f0-9]{64}\|(?:META|EVENT#[a-f0-9]{64}|HISTORY#[0-9]{16}#[01])|FAILURE#[a-f0-9]{64}\|DIAGNOSTIC)$/;

class BadRequest extends Error {}

function cursor(scope: string, after: string | undefined) {
  return after ? Buffer.from(JSON.stringify([scope, after])).toString("base64url") : null;
}

function parseCursor(token: string | undefined, scope: string, valid: (after: string) => boolean) {
  if (token === undefined) {
    return undefined;
  }
  try {
    if (token.length <= 512 && /^[a-zA-Z0-9_-]+$/.test(token)) {
      const value: unknown = JSON.parse(Buffer.from(token, "base64url").toString("utf8"));
      if (Array.isArray(value) && value.length === 2 && value[0] === scope &&
          typeof value[1] === "string" && valid(value[1])) {
        return value[1];
      }
    }
  } catch {
    throw new BadRequest("Invalid pagination cursor");
  }
  throw new BadRequest("Invalid pagination cursor");
}

function limitOrDefault(value: string | undefined) {
  if (value === undefined) {
    return 20;
  }
  if (!/^[1-9][0-9]{0,2}$/.test(value) || Number(value) > 100) {
    throw new BadRequest("limit must be an integer between 1 and 100");
  }
  return Number(value);
}

export function createApiHandler(store: Repository, log: Log = logJson) {
  return async (event: APIGatewayProxyEventV2): Promise<APIGatewayProxyStructuredResultV2> => {
    const requestId = event.requestContext.requestId;
    const reply = (statusCode: number, value: unknown) => ({
      statusCode,
      headers: { "content-type": "application/json; charset=utf-8", "x-request-id": requestId },
      body: JSON.stringify(value),
    });
    const error = (status: number, code: string, message: string) => reply(status, {
      error: { code, message }, requestId,
    });
    const query = event.queryStringParameters ?? {};

    try {
      if (event.routeKey === "GET /assets") {
        const mediaType = query.mediaType as MediaType | undefined;
        const status = query.status as AssetStatus | undefined;
        if (mediaType !== undefined && !mediaTypes.has(mediaType)) {
          throw new BadRequest("mediaType must be image, audio, or video");
        }
        if (status !== undefined && !statuses.has(status)) {
          throw new BadRequest("status must be ready, retrying, or failed");
        }
        const filter: AssetFilter = { mediaType, status };
        const scope = ["assets", mediaType ?? "", status ?? ""].join(":");
        const after = parseCursor(query.cursor, scope, (key) => scanKeyPattern.test(key));
        const page = await store.listAssets(filter, limitOrDefault(query.limit), after);
        return reply(200, { items: page.items, nextCursor: cursor(scope, page.after) });
      }

      if (event.routeKey === "GET /assets/{assetId}" || event.routeKey === "GET /assets/{assetId}/history") {
        const id = event.pathParameters?.assetId;
        if (!id || !assetIdPattern.test(id)) {
          throw new BadRequest("Invalid asset identifier");
        }
        const asset = await store.getAsset(id);
        if (!asset) {
          return error(404, "ASSET_NOT_FOUND", "Asset does not exist");
        }
        if (event.routeKey === "GET /assets/{assetId}") {
          return reply(200, { asset });
        }
        const scope = "history:" + id;
        const after = parseCursor(query.cursor, scope, (key) => historyKeyPattern.test(key));
        const page = await store.history(id, limitOrDefault(query.limit), after);
        return reply(200, { items: page.items, nextCursor: cursor(scope, page.after) });
      }
      return error(404, "ROUTE_NOT_FOUND", "Route does not exist");
    } catch (cause) {
      if (cause instanceof BadRequest) {
        return error(400, "INVALID_REQUEST", cause.message);
      }
      log({ correlationId: requestId, route: event.routeKey, result: "read_failed",
        error: cause instanceof Error ? cause.name : "UnknownError" });
      return error(500, "INTERNAL_ERROR", "Asset data is temporarily unavailable");
    }
  };
}

export const handler = createApiHandler(repository);
