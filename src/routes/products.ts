import { Router, type ErrorRequestHandler } from "express";
import { Unit } from "../../generated/prisma/client.js";
import type { Clock } from "../auth.js";
import {
  changeProduct,
  createProduct,
  getProduct,
  listProducts,
  SkuTakenError,
  toStoredSku,
  type ProductChange,
} from "../products.js";

const MAX_NAME_CHARACTERS = 200;
const MAX_SKU_CHARACTERS = 64;

const BODY_RULE = "Body must be a JSON object";
const NAME_RULE = `name must be a string of 1 to ${MAX_NAME_CHARACTERS} characters`;
const SKU_RULE = `sku must be a string of 1 to ${MAX_SKU_CHARACTERS} characters`;
const UNIT_RULE = `unit must be one of: ${Object.values(Unit).join(", ")}`;

// Returns null when the body is not a JSON object.
function readObject(body: unknown): Record<string, unknown> | null {
  return typeof body === "object" && body !== null && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : null;
}

// Returns the text without spaces at both ends, or null when it is not valid.
function readText(value: unknown, maxCharacters: number): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const text = value.trim();
  // Count Unicode code points, not UTF-16 units, so an emoji is one character.
  const length = [...text].length;
  return length >= 1 && length <= maxCharacters ? text : null;
}

// Uppercase can be longer ("ß" becomes "SS"), so the limit applies to the stored form.
function readSku(value: unknown): string | null {
  return typeof value === "string"
    ? readText(toStoredSku(value), MAX_SKU_CHARACTERS)
    : null;
}

function isUnit(value: unknown): value is Unit {
  return Object.values(Unit).some((unit) => unit === value);
}

// Prisma throws on an id larger than its 32-bit Int.
const MAX_ID = 2 ** 31 - 1;

// Returns null when the path parameter cannot be the id of a record.
function readId(param: string): number | null {
  const id = /^[1-9]\d*$/.test(param) ? Number(param) : NaN;
  return id <= MAX_ID ? id : null;
}

// Mount after requireAuth: every Product route needs a Session.
export function productsRouter(now: Clock): Router {
  const router = Router();

  router.post("/products", async (req, res) => {
    const body = readObject(req.body);
    if (!body) {
      res.status(400).json({ error: BODY_RULE });
      return;
    }
    const name = readText(body.name, MAX_NAME_CHARACTERS);
    if (name === null) {
      res.status(400).json({ error: NAME_RULE });
      return;
    }
    const sku = readSku(body.sku);
    if (sku === null) {
      res.status(400).json({ error: SKU_RULE });
      return;
    }
    if (!isUnit(body.unit)) {
      res.status(400).json({ error: UNIT_RULE });
      return;
    }

    const product = await createProduct({ name, sku, unit: body.unit }, now());
    res.status(201).json(product);
  });

  router.get("/products", async (_req, res) => {
    res.status(200).json(await listProducts());
  });

  router.get("/products/:id", async (req, res) => {
    const id = readId(req.params.id);
    const product = id === null ? null : await getProduct(id);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  router.patch("/products/:id", async (req, res) => {
    const body = readObject(req.body);
    if (!body) {
      res.status(400).json({ error: BODY_RULE });
      return;
    }
    if ("unit" in body) {
      res.status(400).json({ error: "unit cannot be changed" });
      return;
    }
    const change: ProductChange = {};
    if ("name" in body) {
      const name = readText(body.name, MAX_NAME_CHARACTERS);
      if (name === null) {
        res.status(400).json({ error: NAME_RULE });
        return;
      }
      change.name = name;
    }
    if ("sku" in body) {
      const sku = readSku(body.sku);
      if (sku === null) {
        res.status(400).json({ error: SKU_RULE });
        return;
      }
      change.sku = sku;
    }
    if (Object.keys(change).length === 0) {
      res.status(400).json({ error: "Body must have name or sku to change" });
      return;
    }

    const id = readId(req.params.id);
    const product = id === null ? null : await changeProduct(id, change);
    if (!product) {
      res.status(404).json({ error: "Product not found" });
      return;
    }
    res.status(200).json(product);
  });

  const skuTakenHandler: ErrorRequestHandler = (err, _req, res, next) => {
    if (err instanceof SkuTakenError) {
      res.status(409).json({ error: err.message });
      return;
    }
    next(err);
  };
  router.use(skuTakenHandler);

  return router;
}
