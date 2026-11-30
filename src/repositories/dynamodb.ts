import { DynamoDBClient, TransactionCanceledException } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, ScanCommand, TransactGetCommand, TransactWriteCommand,
} from "@aws-sdk/lib-dynamodb";
import {
  historyKey, type Asset, type AssetFilter, type Diagnostic, type EventState,
  type HistoryEntry, type Mutation, type Page, type Repository,
} from "../domain";

type Key = { pk: string; sk: string };
const assetKey = (id: string, sk = "META"): Key => ({ pk: `ASSET#${id}`, sk });

function scanKey(after: string): Key {
  const [pk, sk] = after.split("|");
  return { pk, sk };
}

export class DynamoRepository implements Repository {
  constructor(
    private readonly table: string,
    private readonly client = DynamoDBDocumentClient.from(new DynamoDBClient({})),
  ) {}

  async snapshot(assetId: string, eventId: string) {
    // Both reads must see the same revision for the subsequent compare-and-swap.
    const { Responses } = await this.client.send(new TransactGetCommand({
      TransactItems: [
        { Get: { TableName: this.table, Key: assetKey(assetId) } },
        { Get: { TableName: this.table, Key: assetKey(assetId, `EVENT#${eventId}`) } },
      ],
    }));
    return {
      asset: Responses?.[0]?.Item?.value as Asset | undefined,
      event: Responses?.[1]?.Item?.value as EventState | undefined,
    };
  }

  async commit({ expectedRevision, asset, event, history }: Mutation) {
    const guard = expectedRevision === 0
      ? { ConditionExpression: "attribute_not_exists(pk)" }
      : { ConditionExpression: "revision = :expected", ExpressionAttributeValues: { ":expected": expectedRevision } };
    try {
      await this.client.send(new TransactWriteCommand({
        TransactItems: [
          { Put: { TableName: this.table, Item: {
            ...assetKey(asset.id), value: asset, revision: asset.revision,
            mediaType: asset.mediaType, status: asset.status,
          }, ...guard } },
          { Put: { TableName: this.table, Item: { ...assetKey(asset.id, `EVENT#${event.eventId}`), value: event } } },
          ...history.map((entry, index) => ({ Put: { TableName: this.table, Item: {
            ...assetKey(asset.id, historyKey(asset.revision, index)), value: entry,
          } } })),
        ],
      }));
      return true;
    } catch (error) {
      if (error instanceof TransactionCanceledException && error.CancellationReasons?.some(
        (reason) => reason.Code === "ConditionalCheckFailed" || reason.Code === "TransactionConflict",
      )) {
        return false;
      }
      throw error;
    }
  }

  async diagnose(diagnostic: Diagnostic) {
    try {
      await this.client.send(new PutCommand({
        TableName: this.table,
        Item: { pk: `FAILURE#${diagnostic.id}`, sk: "DIAGNOSTIC", value: diagnostic },
        ConditionExpression: "attribute_not_exists(pk)",
      }));
    } catch (error) {
      if (!(error instanceof Error) || error.name !== "ConditionalCheckFailedException") {
        throw error;
      }
    }
  }

  async getAsset(assetId: string): Promise<Asset | undefined> {
    const { Item } = await this.client.send(new GetCommand({
      TableName: this.table, Key: assetKey(assetId), ConsistentRead: true,
    }));
    return Item?.value as Asset | undefined;
  }

  async listAssets(filter: AssetFilter, limit: number, after?: string): Promise<Page<Asset>> {
    const items: Asset[] = [];
    const parts = ["sk = :meta"];
    const values: Record<string, string> = { ":meta": "META" };
    const names: Record<string, string> = {};
    if (filter.mediaType) {
      parts.push("mediaType = :type");
      values[":type"] = filter.mediaType;
    }
    if (filter.status) {
      parts.push("#status = :status");
      values[":status"] = filter.status;
      names["#status"] = "status";
    }

    let key = after ? scanKey(after) : undefined;
    for (let scan = 0; scan < 8 && items.length < limit; scan += 1) {
      const output = await this.client.send(new ScanCommand({
        TableName: this.table, ExclusiveStartKey: key,
        FilterExpression: parts.join(" AND "), ExpressionAttributeValues: values,
        ...(filter.status && { ExpressionAttributeNames: names }),
        Limit: limit - items.length,
      }));
      items.push(...(output.Items ?? []).map((item) => item.value as Asset));
      if (!output.LastEvaluatedKey || Object.keys(output.LastEvaluatedKey).length === 0) {
        return { items };
      }
      key = output.LastEvaluatedKey as Key;
    }
    return { items, ...(key && { after: `${key.pk}|${key.sk}` }) };
  }

  async history(assetId: string, limit: number, after?: string): Promise<Page<HistoryEntry>> {
    const result = await this.client.send(new QueryCommand({
      TableName: this.table, KeyConditionExpression: "pk = :asset AND begins_with(sk, :history)",
      ExpressionAttributeValues: { ":asset": assetKey(assetId).pk, ":history": "HISTORY#" },
      Limit: limit, ConsistentRead: true,
      ...(after && { ExclusiveStartKey: assetKey(assetId, after) }),
    }));
    const next = result.LastEvaluatedKey?.sk;
    return {
      items: (result.Items ?? []).map((item) => item.value as HistoryEntry),
      ...(typeof next === "string" && { after: next }),
    };
  }
}
